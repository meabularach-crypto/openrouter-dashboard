import { NextResponse } from 'next/server';

// OpenRouter "Provider Spend" tab: a LIST-PRICE CEILING ESTIMATE of daily dollar spend on
// OpenRouter models. It uses OpenRouter data only. No Ramp prices are used anywhere here.
//
// Sources (all OpenRouter)
// - Token volumes: rankings-daily dataset, https://openrouter.ai/api/v1/datasets/rankings-daily,
//   one row per model per day with ONLY total_tokens (no prompt/completion split).
// - Slug mapping and fallback prices: Models API, https://openrouter.ai/api/v1/models.
//   rankings-daily `model_permaslug` equals the Models API `canonical_slug`
//   (for example anthropic/claude-opus-5.5-20260921 -> anthropic/claude-opus-5.5).
// - Per-model list prices: per-model endpoints API,
//   https://openrouter.ai/api/v1/models/{id}/endpoints, which lists every infrastructure
//   provider that serves the model with pricing.prompt / pricing.completion (USD per token).
//
// Price aggregation (per model)
//   prompt $/M     = MEDIAN of pricing.prompt across the model's infrastructure endpoints
//   completion $/M = MEDIAN of pricing.completion across the model's infrastructure endpoints
//   (computed separately). Opt-in service tiers (priority, ultrafast, flex) are excluded unless
//   a model has only tiered endpoints. If a model has no priced endpoints, the Models API
//   pricing for that model is used instead (price_source = 'models_api').
//
// Token split assumption
//   rankings-daily has no prompt vs completion split, so every model's tokens are split
//   PROMPT_SHARE (75%) prompt / 25% completion, the same 75/25 blend the dashboard uses for
//   Estimated Spend. Real traffic, especially agentic and cached workloads, is usually even
//   more prompt-heavy, which makes this blend lean high.
//
// Spend formula
//   blended $/M = 0.75 * median prompt $/M + 0.25 * median completion $/M
//   daily spend(model) = tokens(model, day) / 1e6 * blended $/M
//   Why "ceiling": list prices ignore cache-read discounts, batch/flex discounts, free
//   (:free) variants (their tokens are collapsed into the base model and priced at the paid
//   rate), provider promotions and negotiated rates, and the 75/25 split leans high. Actual
//   spend is expected to be lower.
//
// Prices are CURRENT ONLY. Neither the Models API nor the endpoints API has price history,
// so today's prices are applied to every day in the window: day-to-day moves come only from
// token volume, and older days are priced at today's rates.
//
// Model selection
// - Every model in rankings-daily over the requested window (variant suffixes such as ":free"
//   collapsed into the base slug; the aggregate "other" row skipped).
// - provider=all (default): all those models. provider=anthropic | openai: filtered to slugs
//   starting with anthropic/ or openai/.
// - Unpriced models (no Models API match and no endpoint/Models API price) are excluded from
//   the dollar series — they are not assigned $0 — and listed in meta.coverage.excluded.
//   This matters most for Stealth: cloaked/unnamed models often have no public list price,
//   so the Stealth line is $0 when every Stealth model in the window is unpriced.
//
// Series
// - daily_by_maker (default chart): fixed model-maker categories DeepSeek, Tencent, ZAI,
//   OpenAI, Anthropic, Xiaomi, Nvidia, Google, Stealth, Minimax, Other, plus Total.
// - daily_by_model: top models plus "All other models", plus Total.

const RANKINGS = 'https://openrouter.ai/api/v1/datasets/rankings-daily';
const MODELS = 'https://openrouter.ai/api/v1/models';
const ENDPOINTS = id => `https://openrouter.ai/api/v1/models/${id}/endpoints`;
const TOP_N = 50;
const PROMPT_SHARE = 0.75;
const TOP_MODEL_SERIES = 8;
// Fixed maker buckets, in display order. Colors on the chart follow this order.
const MAKERS = ['DeepSeek', 'Tencent', 'ZAI', 'OpenAI', 'Anthropic', 'Xiaomi', 'Nvidia', 'Google', 'Stealth', 'Minimax', 'Other'];
const MAKER_BY_PREFIX = {
  deepseek: 'DeepSeek',
  tencent: 'Tencent',
  'z-ai': 'ZAI',
  zai: 'ZAI',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  xiaomi: 'Xiaomi',
  nvidia: 'Nvidia',
  google: 'Google',
  minimax: 'Minimax',
  stealth: 'Stealth',
};

// Map a rankings slug (and optional Models API name) to one of the 11 maker categories.
function makerOf(slug, name) {
  const s = String(slug || '').toLowerCase();
  const prefix = s.split('/')[0];
  const blob = `${s} ${name || ''}`.toLowerCase();
  // Stealth: stealth/* and openrouter/* (OpenRouter's own/cloaked models), plus any
  // slug or display name that contains "stealth" or "cloaked". Unnamed previews under
  // other maker prefixes (for example baidu/*-preview) stay with that maker or Other.
  if (prefix === 'stealth' || prefix === 'openrouter' || /\bstealth\b/.test(blob) || /\bcloaked\b/.test(blob)) {
    return 'Stealth';
  }
  return MAKER_BY_PREFIX[prefix] || 'Other';
}

function perM(x) {
  if (x == null || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) && n >= 0 ? n * 1e6 : null;
}

function round(n, d = 2) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Median prompt and completion list price ($ per 1M tokens) across a model's endpoints.
function medianPrices(endpoints) {
  const priced = endpoints
    .map(ep => ({
      prompt: perM(ep.pricing?.prompt),
      completion: perM(ep.pricing?.completion),
      tiered: !!ep.service_tier,
    }))
    .filter(e => e.prompt != null && e.completion != null);
  const standard = priced.filter(e => !e.tiered);
  const used = standard.length ? standard : priced;
  if (!used.length) return null;
  return {
    prompt_per_m: median(used.map(e => e.prompt)),
    completion_per_m: median(used.map(e => e.completion)),
    endpoints_used: used.length,
  };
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
    const allRanked = ranked.map(([slug, tokens], i) => ({ rank: i + 1, slug, tokens }));
    const top50 = allRanked.slice(0, TOP_N);
    const selected = prefix ? allRanked.filter(m => m.slug.startsWith(prefix)) : allRanked;

    // 2. Models API: slug mapping plus fallback list prices.
    const slugToModel = {};
    const modelsRes = await fetch(MODELS, { next: { revalidate: 3600 } });
    if (modelsRes.ok) {
      const mj = await modelsRes.json();
      for (const m of mj.data || []) {
        if (!m.id || m.id.includes(':')) continue;
        const canon = String(m.canonical_slug || '').toLowerCase();
        if (canon && !slugToModel[canon]) slugToModel[canon] = m;
        if (!slugToModel[m.id.toLowerCase()]) slugToModel[m.id.toLowerCase()] = m;
      }
    } else {
      console.warn(`OpenRouter models ${modelsRes.status}`);
    }

    // 3. Per-model endpoints (public, no key): median list price across infrastructure providers.
    const pricesFetchedAt = new Date().toISOString();
    const priceModel = async m => {
      const meta = slugToModel[m.slug];
      const id = meta?.id || null;
      let med = null;
      let reason = null;
      if (id) {
        try {
          const res = await fetch(ENDPOINTS(id), { next: { revalidate: 3600 } });
          if (res.ok) {
            const ej = await res.json();
            med = medianPrices(ej?.data?.endpoints || []);
          } else {
            console.warn(`OpenRouter endpoints ${res.status} for ${id}`);
          }
        } catch (e) {
          console.warn(`OpenRouter endpoints fetch failed for ${id}: ${e.message}`);
        }
      }
      let source = 'endpoints_median';
      if (!med && meta) {
        const p = perM(meta.pricing?.prompt);
        const c = perM(meta.pricing?.completion);
        if (p != null && c != null) {
          med = { prompt_per_m: p, completion_per_m: c, endpoints_used: 0 };
          source = 'models_api';
        }
      }
      if (!med) reason = id ? 'no priced endpoints and no Models API price' : 'no Models API match for this rankings slug';
      const displayName = meta?.name || m.slug;
      return {
        ...m,
        id,
        name: displayName,
        maker: makerOf(m.slug, displayName),
        price_source: med ? source : null,
        prompt_per_m: med ? med.prompt_per_m : null,
        completion_per_m: med ? med.completion_per_m : null,
        endpoints_used: med ? med.endpoints_used : 0,
        blended_per_m: med ? PROMPT_SHARE * med.prompt_per_m + (1 - PROMPT_SHARE) * med.completion_per_m : null,
        reason,
      };
    };
    // Batches of 10 keep the all-models view (up to 50 calls) polite.
    const priced = [];
    for (let i = 0; i < selected.length; i += 10) {
      priced.push(...await Promise.all(selected.slice(i, i + 10).map(priceModel)));
    }
    const covered = priced.filter(m => m.blended_per_m != null);
    const excluded = priced.filter(m => m.blended_per_m == null);

    // 4. Daily spend per model and per (fixed) maker category.
    const modelName = m => m.name || slugToModel[m.slug]?.name || m.id || m.slug;
    const byDateModel = {};
    const modelUsdTotals = {};
    for (const date of dates) byDateModel[date] = {};
    for (const m of covered) {
      for (const [date, tokens] of Object.entries(tokensByModelDate[m.slug] || {})) {
        const usd = (tokens / 1e6) * m.blended_per_m;
        byDateModel[date][m.slug] = (byDateModel[date][m.slug] || 0) + usd;
        modelUsdTotals[m.slug] = (modelUsdTotals[m.slug] || 0) + usd;
      }
    }
    const topModels = Object.entries(modelUsdTotals).sort((a, b) => b[1] - a[1]).map(([sl]) => sl);
    const shownModels = topModels.slice(0, TOP_MODEL_SERIES);
    const OTHER_MODELS = 'All other models';
    const bySlug = Object.fromEntries(covered.map(m => [m.slug, m]));
    const labelModel = sl => (bySlug[sl] ? modelName(bySlug[sl]) : sl);
    // Model display names can collide; fall back to the slug when they do.
    const nameCounts = {};
    for (const sl of shownModels) nameCounts[labelModel(sl)] = (nameCounts[labelModel(sl)] || 0) + 1;
    const modelLabel = sl => (nameCounts[labelModel(sl)] > 1 ? sl : labelModel(sl));

    const dailyByModel = dates.map(date => {
      const row = { date };
      let rest = 0;
      let total = 0;
      for (const [slug, usd] of Object.entries(byDateModel[date])) {
        total += usd;
        if (shownModels.includes(slug)) row[modelLabel(slug)] = round(usd);
        else rest += usd;
      }
      for (const sl of shownModels) if (row[modelLabel(sl)] == null) row[modelLabel(sl)] = 0;
      if (topModels.length > shownModels.length) row[OTHER_MODELS] = round(rest);
      row.Total = round(total);
      return row;
    });
    const dailyByMaker = dates.map(date => {
      const row = { date };
      for (const mk of MAKERS) row[mk] = 0;
      let total = 0;
      for (const [slug, usd] of Object.entries(byDateModel[date])) {
        const mk = bySlug[slug]?.maker || makerOf(slug);
        row[mk] = (row[mk] || 0) + usd;
        total += usd;
      }
      for (const mk of MAKERS) row[mk] = round(row[mk]);
      row.Total = round(total);
      return row;
    });

    // 5. Most recent 7 days in the data (latest date minus 6 through latest date).
    let latestWeek = null;
    if (dates.length) {
      const wEnd = dates[dates.length - 1];
      const wStart = addDays(wEnd, -6);
      const inWeek = dates.filter(d => d >= wStart && d <= wEnd);
      const spend = {};
      const tok = {};
      let total = 0;
      for (const d of inWeek) {
        for (const [slug, usd] of Object.entries(byDateModel[d])) {
          spend[slug] = (spend[slug] || 0) + usd;
          tok[slug] = (tok[slug] || 0) + (tokensByModelDate[slug]?.[d] || 0);
          total += usd;
        }
      }
      const makerSpend = Object.fromEntries(MAKERS.map(mk => [mk, 0]));
      const makerTok = Object.fromEntries(MAKERS.map(mk => [mk, 0]));
      for (const [slug, usd] of Object.entries(spend)) {
        const mk = bySlug[slug]?.maker || makerOf(slug);
        makerSpend[mk] += usd;
        makerTok[mk] += tok[slug] || 0;
      }
      latestWeek = {
        start: wStart,
        end: wEnd,
        days_with_data: inWeek.length,
        total_usd: round(total),
        makers: MAKERS.map(mk => ({
          maker: mk,
          tokens: makerTok[mk],
          usd: round(makerSpend[mk]),
          share: total > 0 ? round(makerSpend[mk] / total, 4) : 0,
        })),
        models: Object.entries(spend).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([slug, usd]) => ({
          slug,
          name: labelModel(slug),
          maker: bySlug[slug]?.maker || makerOf(slug),
          tokens: tok[slug],
          prompt_per_m: round(bySlug[slug].prompt_per_m, 4),
          completion_per_m: round(bySlug[slug].completion_per_m, 4),
          blended_per_m: round(bySlug[slug].blended_per_m, 4),
          usd: round(usd),
          share: total > 0 ? round(usd / total, 4) : 0,
        })),
      };
    }

    const selectedTokens = selected.reduce((a, m) => a + m.tokens, 0);
    const coveredTokens = covered.reduce((a, m) => a + m.tokens, 0);
    const unpricedByMaker = {};
    for (const m of excluded) {
      const mk = m.maker || makerOf(m.slug, m.name);
      if (!unpricedByMaker[mk]) unpricedByMaker[mk] = { models: 0, tokens: 0, slugs: [] };
      unpricedByMaker[mk].models += 1;
      unpricedByMaker[mk].tokens += m.tokens;
      unpricedByMaker[mk].slugs.push(m.slug);
    }
    const stealthUnpriced = unpricedByMaker.Stealth || { models: 0, tokens: 0, slugs: [] };

    return NextResponse.json({
      provider,
      daily: dailyByMaker,
      daily_by_maker: dailyByMaker,
      daily_by_model: dailyByModel,
      makers: [...MAKERS, 'Total'],
      models: [...shownModels.map(modelLabel), ...(topModels.length > shownModels.length ? [OTHER_MODELS] : []), 'Total'],
      latest_week: latestWeek,
      model_prices: covered.map(m => ({
        rank: m.rank, slug: m.slug, id: m.id, maker: m.maker, tokens: m.tokens,
        prompt_per_m: round(m.prompt_per_m, 4), completion_per_m: round(m.completion_per_m, 4),
        blended_per_m: round(m.blended_per_m, 4), price_source: m.price_source, endpoints_used: m.endpoints_used,
      })),
      meta: {
        label: 'list-price ceiling estimate',
        maker_categories: MAKERS,
        models_in_window: allRanked.length,
        top50_models_total: top50.length,
        coverage: {
          filter: provider,
          selected_models: selected.length,
          priced_models: covered.length,
          selected_tokens: selectedTokens,
          priced_tokens: coveredTokens,
          excluded: excluded.map(m => ({ rankings_slug: m.slug, id: m.id, maker: m.maker || makerOf(m.slug, m.name), reason: m.reason, tokens: m.tokens })),
          unpriced_by_maker: unpricedByMaker,
          stealth_unpriced: stealthUnpriced,
          stealth_handling: 'Unpriced Stealth models (no public list price) are excluded from the dollar estimate; they are not assigned a $0 price. The Stealth series is zero when every Stealth model in the window is unpriced.',
          models_api_fallback: covered.filter(m => m.price_source === 'models_api').map(m => m.slug),
        },
        price_aggregation: 'Median across a model\'s infrastructure endpoints (endpoints API), prompt and completion medians computed separately; service-tier variants excluded; Models API price used only when a model has no priced endpoints.',
        token_split: `rankings-daily has no prompt/completion split; assumed ${PROMPT_SHARE * 100}% prompt / ${(1 - PROMPT_SHARE) * 100}% completion for every model and day.`,
        spend_formula: 'tokens / 1e6 * (0.75 * median prompt $/M + 0.25 * median completion $/M)',
        prices: 'Current list prices applied to every day in the window; OpenRouter has no price history API.',
        sources: {
          volumes: RANKINGS,
          models: MODELS,
          endpoints: 'https://openrouter.ai/api/v1/models/{id}/endpoints',
        },
        prices_fetched_at: pricesFetchedAt,
        fetchedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.warn(`provider-spend failed: ${err.message}`);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
