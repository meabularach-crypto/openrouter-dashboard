import { NextResponse } from 'next/server';

// Estimated daily DOLLAR spend on OpenRouter by infrastructure (serving) provider:
// Together, Groq, Fireworks, Novita and Other. These are the companies that host the
// API calls, as listed by the per-model endpoints API, not the model makers.
//
// Sources
// - Token volumes: OpenRouter rankings-daily dataset (same feed as /api/data),
//   https://openrouter.ai/api/v1/datasets/rankings-daily, one row per model per day.
//   It does NOT say which infrastructure provider served the tokens.
// - Slug mapping: OpenRouter public Models API, https://openrouter.ai/api/v1/models.
//   rankings-daily `model_permaslug` equals the Models API `canonical_slug`
//   (for example anthropic/claude-opus-5.5-20260921 -> id anthropic/claude-opus-5.5).
// - Provider prices: OpenRouter public per-model endpoints API,
//   https://openrouter.ai/api/v1/models/{id}/endpoints. Each endpoint lists provider_name,
//   tag, quantization, pricing.prompt / pricing.completion (USD per token), status,
//   service_tier and uptime_last_5m / uptime_last_30m / uptime_last_1d (percent).
//
// Prices are CURRENT ONLY. The endpoints API returns today's list prices and has no
// price history, so the same current per-endpoint prices are applied to every day in
// the window. Day-to-day changes in estimated spend come only from token volume, never
// from provider price changes. Older days are therefore priced at today's rates.
//
// Model selection
// - Top 50 models by total tokens over the requested window, across all makers, from
//   rankings-daily (variant suffixes like ":free" collapsed into the base slug; the
//   aggregate "other" row is skipped).
// - provider=all (default): every top-50 model's tokens feed the provider allocation,
//   so hosts like Together, Groq, Fireworks and Novita show up wherever they serve an
//   open-weight model in the top 50.
// - provider=anthropic or provider=openai: the same top-50 set, filtered to models whose
//   slug starts with anthropic/ or openai/. The ranking is NOT recomputed per maker; the
//   filter only decides which of the top-50 models' tokens are included. The openai/
//   filter keeps OpenAI's open-weight gpt-oss models when they are in the top 50.
// - A selected model that has no Models API match or no endpoints is excluded from spend
//   and listed in meta.coverage.excluded.
//
// Weighting assumption (read this before using the numbers)
// - The endpoints payload has NO traffic share, request count or token share per
//   provider, and rankings-daily has no provider split. There is no observed share
//   signal in either public API, so the only per-provider signal available is uptime.
// - Each model's daily tokens are split across its endpoints in proportion to
//   uptime_last_1d (falling back to uptime_last_30m, then to 100 if both are missing),
//   renormalized so the weights sum to 1 across that model's endpoints. Uptime is a
//   reliability metric, not a volume share. Most endpoints report uptime near 100, so in
//   practice this is close to an equal split across endpoints, which is a strong
//   simplification: OpenRouter's documented default routing favors providers on
//   effective price, throughput, latency and rate limits
//   (https://openrouter.ai/docs/features/provider-routing), so cheap or fast hosts
//   likely get more traffic than an equal split gives them.
// - Endpoints with a non-null service_tier (for example "priority" fast lanes,
//   "ultrafast", "flex") are opt-in variants of a standard endpoint and are excluded
//   from the weights, unless a model has only tiered endpoints.
// - Several endpoints from the same provider (regions, quantizations) each get their own
//   weight and are then summed under provider_name.
//
// Spend formula
//   blended $/M (per endpoint) = 0.75 * prompt $/M + 0.25 * completion $/M
//   (the same 75/25 input/output blend the dashboard uses for Estimated Spend)
//   daily spend(provider) = sum over models of tokens(model, day) / 1e6
//                           * sum over that provider's endpoints of weight * blended $/M
//   Cache read/write prices, long-context price overrides, web search and discounts in
//   the endpoint pricing are ignored.
//
// Buckets: Together, Groq, Fireworks, Novita (matched on endpoint tag / provider name),
// everything else in Other. Makers are never reclassified into the named buckets; the
// full provider list is returned in `providers` and `daily_by_provider`.

const RANKINGS = 'https://openrouter.ai/api/v1/datasets/rankings-daily';
const MODELS = 'https://openrouter.ai/api/v1/models';
const ENDPOINTS = id => `https://openrouter.ai/api/v1/models/${id}/endpoints`;
const TOP_N = 50;
const BUCKETS = ['Together', 'Groq', 'Fireworks', 'Novita', 'Other'];
const TOP_PROVIDER_SERIES = 8;

function bucketFor(ep) {
  const s = `${ep.tag || ''} ${ep.provider_name || ''}`.toLowerCase();
  if (/\btogether/.test(s)) return 'Together';
  if (/\bgroq\b/.test(s)) return 'Groq';
  if (/\bfireworks/.test(s)) return 'Fireworks';
  if (/\bnovita/.test(s)) return 'Novita';
  return 'Other';
}

function perM(x) {
  const n = Number(x);
  return Number.isFinite(n) ? n * 1e6 : null;
}

function round(n, d = 2) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Turns one model's endpoints payload into weighted, priced endpoint rows.
function weightEndpoints(endpoints) {
  const priced = endpoints
    .map(ep => ({
      provider: ep.provider_name || ep.tag || 'unknown',
      tag: ep.tag || null,
      bucket: bucketFor(ep),
      quantization: ep.quantization || null,
      service_tier: ep.service_tier || null,
      status: ep.status ?? null,
      prompt_per_m: perM(ep.pricing?.prompt),
      completion_per_m: perM(ep.pricing?.completion),
      uptime_last_1d: ep.uptime_last_1d ?? null,
      uptime_last_30m: ep.uptime_last_30m ?? null,
    }))
    .filter(e => e.prompt_per_m != null && e.completion_per_m != null && e.prompt_per_m >= 0 && e.completion_per_m >= 0);
  const standard = priced.filter(e => !e.service_tier);
  const used = standard.length ? standard : priced;
  const raw = used.map(e => {
    const u = e.uptime_last_1d ?? e.uptime_last_30m ?? 100;
    return Math.max(0, Number(u) || 0);
  });
  const total = raw.reduce((a, b) => a + b, 0);
  return priced.map(e => {
    const i = used.indexOf(e);
    const weight = i === -1 ? 0 : (total > 0 ? raw[i] / total : 1 / used.length);
    const blended = 0.75 * e.prompt_per_m + 0.25 * e.completion_per_m;
    return { ...e, blended_per_m: blended, weight, included: i !== -1 };
  });
}

export async function GET(req) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    return NextResponse.json({ error: 'OPENROUTER_API_KEY not set in environment variables' }, { status: 500 });
  }

  const url = new URL(req.url);
  const daysParam = url.searchParams.get('days') || '84';
  const isSince2025 = daysParam === 'since2025';
  const providerParam = (url.searchParams.get('provider') || 'all').toLowerCase();
  const provider = providerParam === 'openai' || providerParam === 'anthropic' ? providerParam : 'all';
  const prefix = provider === 'all' ? null : `${provider}/`;

  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const endStr = end.toISOString().slice(0, 10);

  const windows = [];
  if (isSince2025) {
    windows.push({ start: '2025-01-01', end: '2025-12-31' });
    windows.push({ start: '2026-01-01', end: endStr });
  } else {
    const days = Math.min(365, Math.max(7, parseInt(daysParam, 10) || 84));
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - days + 1);
    windows.push({ start: start.toISOString().slice(0, 10), end: endStr });
  }

  try {
    // 1. Token volumes from rankings-daily.
    const allRows = [];
    for (const win of windows) {
      const res = await fetch(`${RANKINGS}?start_date=${win.start}&end_date=${win.end}`, {
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        next: { revalidate: 3600 },
      });
      if (!res.ok) {
        const text = await res.text();
        console.warn(`OpenRouter rankings-daily ${res.status} for ${win.start}-${win.end}: ${text.slice(0, 200)}`);
        continue;
      }
      const raw = await res.json();
      allRows.push(...(Array.isArray(raw) ? raw : raw.data || raw.rows || []));
    }

    const tokensByModelDate = {};
    const modelTotals = {};
    const allDates = new Set();
    for (const row of allRows) {
      const slug = String(row.model_permaslug || row.model || '').toLowerCase().replace(/:[^/]+$/, '');
      const date = String(row.date || '').slice(0, 10);
      const tokens = Number(row.total_tokens || row.tokens || 0);
      if (!slug || slug === 'other' || !slug.includes('/') || !date || !tokens) continue;
      allDates.add(date);
      modelTotals[slug] = (modelTotals[slug] || 0) + tokens;
      if (!tokensByModelDate[slug]) tokensByModelDate[slug] = {};
      tokensByModelDate[slug][date] = (tokensByModelDate[slug][date] || 0) + tokens;
    }
    const dates = [...allDates].sort();

    const ranked = Object.entries(modelTotals).sort((a, b) => b[1] - a[1]);
    const top50 = ranked.slice(0, TOP_N).map(([slug, tokens], i) => ({ rank: i + 1, slug, tokens }));
    // Models whose tokens feed the allocation: all top 50, or the maker-filtered subset.
    const makerTop = prefix ? top50.filter(m => m.slug.startsWith(prefix)) : top50;

    // 2. Map rankings permaslugs to Models API ids via canonical_slug.
    const slugToId = {};
    const modelsRes = await fetch(MODELS, { next: { revalidate: 3600 } });
    if (modelsRes.ok) {
      const mj = await modelsRes.json();
      for (const m of mj.data || []) {
        if (!m.id || m.id.includes(':')) continue;
        const canon = String(m.canonical_slug || '').toLowerCase();
        if (canon && !slugToId[canon]) slugToId[canon] = m.id;
        if (!slugToId[m.id.toLowerCase()]) slugToId[m.id.toLowerCase()] = m.id;
      }
    } else {
      console.warn(`OpenRouter models ${modelsRes.status}`);
    }

    // 3. Endpoints per model (public, no key needed).
    const endpointsFetchedAt = new Date().toISOString();
    // Fetched in batches of 10 so the all-models view (up to 50 calls) stays polite.
    const fetchModel = async m => {
      const id = slugToId[m.slug];
      if (!id) return { ...m, id: null, endpoints: [], reason: 'no Models API match for this rankings slug' };
      try {
        const res = await fetch(ENDPOINTS(id), { next: { revalidate: 3600 } });
        if (!res.ok) {
          console.warn(`OpenRouter endpoints ${res.status} for ${id}`);
          return { ...m, id, endpoints: [], reason: `endpoints API returned ${res.status}` };
        }
        const ej = await res.json();
        const eps = weightEndpoints(ej?.data?.endpoints || []);
        return { ...m, id, endpoints: eps, reason: eps.length ? null : 'no priced endpoints' };
      } catch (e) {
        console.warn(`OpenRouter endpoints fetch failed for ${id}: ${e.message}`);
        return { ...m, id, endpoints: [], reason: 'endpoints fetch failed' };
      }
    };
    const priced = [];
    for (let i = 0; i < makerTop.length; i += 10) {
      priced.push(...await Promise.all(makerTop.slice(i, i + 10).map(fetchModel)));
    }
    const covered = priced.filter(m => m.endpoints.some(e => e.included));
    const excluded = priced.filter(m => !m.endpoints.some(e => e.included));

    // 4. Daily spend by provider and bucket.
    const providerTotals = {};
    const providerBucket = {};
    const byDateProvider = {};
    for (const date of dates) byDateProvider[date] = {};
    for (const m of covered) {
      const series = tokensByModelDate[m.slug] || {};
      for (const e of m.endpoints) {
        if (!e.included || e.weight <= 0) continue;
        providerBucket[e.provider] = e.bucket;
        for (const [date, tokens] of Object.entries(series)) {
          const usd = (tokens / 1e6) * e.weight * e.blended_per_m;
          byDateProvider[date][e.provider] = (byDateProvider[date][e.provider] || 0) + usd;
          providerTotals[e.provider] = (providerTotals[e.provider] || 0) + usd;
        }
      }
    }
    const providersRanked = Object.entries(providerTotals).sort((a, b) => b[1] - a[1]).map(([p]) => p);
    const topProviders = providersRanked.slice(0, TOP_PROVIDER_SERIES);

    const daily = dates.map(date => {
      const row = { date };
      for (const b of BUCKETS) row[b] = 0;
      let total = 0;
      for (const [p, usd] of Object.entries(byDateProvider[date])) {
        row[providerBucket[p] || 'Other'] += usd;
        total += usd;
      }
      for (const b of BUCKETS) row[b] = round(row[b]);
      row.total = round(total);
      return row;
    });
    const dailyByProvider = dates.map(date => {
      const row = { date };
      let rest = 0;
      for (const [p, usd] of Object.entries(byDateProvider[date])) {
        if (topProviders.includes(p)) row[p] = round(usd);
        else rest += usd;
      }
      for (const p of topProviders) if (row[p] == null) row[p] = 0;
      if (providersRanked.length > topProviders.length) row['All other providers'] = round(rest);
      return row;
    });

    // 5. Most recent 7 days in the data (latest date minus 6 through latest date).
    let latestWeek = null;
    if (dates.length) {
      const wEnd = dates[dates.length - 1];
      const wStart = addDays(wEnd, -6);
      const inWeek = dates.filter(d => d >= wStart && d <= wEnd);
      const sum = {};
      let total = 0;
      for (const d of inWeek) {
        for (const [p, usd] of Object.entries(byDateProvider[d])) {
          sum[p] = (sum[p] || 0) + usd;
          total += usd;
        }
      }
      const bucketSum = Object.fromEntries(BUCKETS.map(b => [b, 0]));
      for (const [p, usd] of Object.entries(sum)) bucketSum[providerBucket[p] || 'Other'] += usd;
      latestWeek = {
        start: wStart,
        end: wEnd,
        days_with_data: inWeek.length,
        total_usd: round(total),
        buckets: BUCKETS.map(b => ({ bucket: b, usd: round(bucketSum[b]), share: total > 0 ? round(bucketSum[b] / total, 4) : 0 })),
        providers: Object.entries(sum).sort((a, b) => b[1] - a[1]).map(([p, usd]) => ({
          provider: p, bucket: providerBucket[p] || 'Other', usd: round(usd), share: total > 0 ? round(usd / total, 4) : 0,
        })),
      };
    }

    const makerTokens = makerTop.reduce((a, m) => a + m.tokens, 0);
    const coveredTokens = covered.reduce((a, m) => a + m.tokens, 0);

    return NextResponse.json({
      provider,
      days: isSince2025 ? 'since2025' : daysParam,
      start_date: windows[0].start,
      end_date: endStr,
      buckets: BUCKETS,
      providers: topProviders.concat(providersRanked.length > topProviders.length ? ['All other providers'] : []),
      daily,
      daily_by_provider: dailyByProvider,
      latest_week: latestWeek,
      models: priced.map(m => ({
        rank: m.rank,
        rankings_slug: m.slug,
        id: m.id,
        window_tokens: m.tokens,
        excluded_reason: m.endpoints.some(e => e.included) ? null : m.reason || 'no standard endpoints',
        endpoints: m.endpoints.map(e => ({
          provider: e.provider, tag: e.tag, bucket: e.bucket, quantization: e.quantization,
          service_tier: e.service_tier, status: e.status,
          prompt_per_m: e.prompt_per_m, completion_per_m: e.completion_per_m, blended_per_m: round(e.blended_per_m, 6),
          uptime_last_1d: e.uptime_last_1d, uptime_last_30m: e.uptime_last_30m,
          weight: round(e.weight, 6), included: e.included,
        })),
      })),
      meta: {
        top_n: TOP_N,
        top50_models_total: top50.length,
        coverage: {
          filter: provider,
          // Names kept for compatibility: with provider=all, "maker" means all top-50 models.
          maker_models_in_top50: makerTop.length,
          maker_models_with_endpoints: covered.length,
          maker_tokens_in_top50: makerTokens,
          covered_tokens: coveredTokens,
          excluded: excluded.map(m => ({ rankings_slug: m.slug, id: m.id, reason: m.reason })),
        },
        weighting: 'uptime_last_1d (fallback uptime_last_30m, then 100) renormalized to sum to 1 across each model\'s standard endpoints; service-tier variants excluded. Uptime is a proxy, not an observed traffic share; neither public API publishes a per-provider share.',
        spend_formula: 'tokens / 1e6 * sum(weight * (0.75 * prompt $/M + 0.25 * completion $/M))',
        prices: 'Current endpoint list prices applied to every day in the window. The endpoints API has no price history.',
        sources: {
          volumes: RANKINGS,
          models: MODELS,
          endpoints: 'https://openrouter.ai/api/v1/models/{id}/endpoints',
          routing_docs: 'https://openrouter.ai/docs/features/provider-routing',
        },
        endpoints_fetched_at: endpointsFetchedAt,
        fetchedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.warn(`provider-spend failed: ${err.message}`);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
