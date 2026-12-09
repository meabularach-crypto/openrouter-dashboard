import { NextResponse } from 'next/server';
import { PROMPT_SHARE, loadModelsIndex, priceModels } from '../../../lib/openrouterListPrice';

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1/datasets/rankings-daily';

// Providers treated as open-weight for this chart (matching the OpenRouter spend chart legend)
const OPEN_PROVIDERS = [
  'deepseek',
  'z-ai',
  'moonshotai',
  'qwen',
  'x-ai',
  'minimax',
];

const OPEN_SET = new Set(OPEN_PROVIDERS);

// Closed-weight labs for the estimated spend share view.
const CLOSED_PROVIDERS = ['anthropic', 'openai', 'google'];
const CLOSED_SET = new Set(CLOSED_PROVIDERS);

// Buckets for the open-weight vs closed comparison (token share and est. spend share):
//   Open-weight = the existing open-weight provider list above (deepseek, z-ai, moonshotai,
//                 qwen, x-ai, minimax), unchanged.
//   Closed      = anthropic, openai, google (by slug prefix, so OpenAI's open-weight gpt-oss
//                 and Google's open Gemma models count as Closed, per Mario's grouping).
//   Other       = every other maker (tencent, nvidia, xiaomi, meta, stealth, ...) and the
//                 aggregate "other" rankings row. Shown as its own series, never dropped.
const GROUPS = ['Open-weight', 'Closed', 'Other'];

function groupOf(prefix) {
  if (OPEN_SET.has(prefix)) return 'Open-weight';
  if (CLOSED_SET.has(prefix)) return 'Closed';
  return 'Other';
}

function getWeekKey(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  // ISO week starting Monday
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - day + 1);
  return d.toISOString().slice(0, 10);
}

export async function GET(req) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    return NextResponse.json({ error: 'OPENROUTER_API_KEY not set' }, { status: 500 });
  }

  const url = new URL(req.url);
  const daysParam = url.searchParams.get('days') || '90';
  const isSince2025 = daysParam === 'since2025';

  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const endStr = end.toISOString().slice(0, 10);

  const windows = [];
  if (isSince2025) {
    windows.push({ start: '2025-01-01', end: '2025-12-31' });
    windows.push({ start: '2026-01-01', end: endStr });
  } else {
    const days = Math.min(365, Math.max(28, parseInt(daysParam, 10) || 90));
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - days + 1);
    windows.push({ start: start.toISOString().slice(0, 10), end: endStr });
  }

  try {
    const allRows = [];
    for (const win of windows) {
      const res = await fetch(
        `${OPENROUTER_BASE}?start_date=${win.start}&end_date=${win.end}`,
        {
          headers: { Authorization: `Bearer ${key}` },
          next: { revalidate: 3600 },
        }
      );
      if (!res.ok) continue;
      const json = await res.json();
      allRows.push(...(json.data || []));
    }

    // Aggregate to weekly totals
    const byWeek = {};
    for (const row of allRows) {
      const date = (row.date || '').slice(0, 10);
      if (!date) continue;
      const slug = (row.model_permaslug || '').toLowerCase();
      const provider = slug === 'other' || !slug.includes('/') ? 'other' : slug.split('/')[0];
      const tokens = Number(row.total_tokens) || 0;
      if (!tokens) continue;

      const week = getWeekKey(date);
      if (!byWeek[week]) byWeek[week] = { week, total: 0, open: {} };
      byWeek[week].total += tokens;
      if (OPEN_SET.has(provider)) {
        byWeek[week].open[provider] = (byWeek[week].open[provider] || 0) + tokens;
      }
    }

    const weekly = Object.values(byWeek)
      .sort((a, b) => a.week.localeCompare(b.week))
      .map(w => {
        const out = { week: w.week, total: w.total };
        for (const p of OPEN_PROVIDERS) {
          const tokens = w.open[p] || 0;
          out[p] = w.total > 0 ? (tokens / w.total) * 100 : 0;
          out[`${p}_tokens`] = tokens;
        }
        // Also compute total open share
        const openTokens = OPEN_PROVIDERS.reduce((s, p) => s + (w.open[p] || 0), 0);
        out.open_share = w.total > 0 ? (openTokens / w.total) * 100 : 0;
        return out;
      });

    // ---- Estimated spend share (list-price ceiling), OpenRouter pricing only ----
    // Same methodology as /api/provider-spend (shared lib/openrouterListPrice.js): each
    // model's daily tokens x its median prompt/completion list price across hosting
    // providers, 75/25 prompt/completion split, today's prices applied to every day.
    const tokensByModelDate = {};
    const modelTotals = {};
    for (const row of allRows) {
      const raw = String(row.model_permaslug || '').toLowerCase();
      const date = (row.date || '').slice(0, 10);
      const tokens = Number(row.total_tokens) || 0;
      if (!date || !tokens) continue;
      // Variant suffixes such as ":free" are folded into the base model (priced at the paid rate).
      const slug = raw.replace(/:[^/]+$/, '') || 'other';
      modelTotals[slug] = (modelTotals[slug] || 0) + tokens;
      if (!tokensByModelDate[slug]) tokensByModelDate[slug] = {};
      tokensByModelDate[slug][date] = (tokensByModelDate[slug][date] || 0) + tokens;
    }
    const pricesFetchedAt = new Date().toISOString();
    const slugToModel = await loadModelsIndex();
    const priced = await priceModels(
      Object.entries(modelTotals).map(([slug, tokens]) => ({ slug, tokens })),
      slugToModel,
    );
    const prefixOf = slug => (slug === 'other' || !slug.includes('/') ? 'other' : slug.split('/')[0]);
    for (const m of priced) {
      m.prefix = prefixOf(m.slug);
      m.group = groupOf(m.prefix);
    }
    const priceBySlug = Object.fromEntries(priced.map(m => [m.slug, m]));

    const byWeekGroup = {};
    const ensure = week => {
      if (!byWeekGroup[week]) {
        byWeekGroup[week] = Object.fromEntries(GROUPS.map(g => [g, { tokens: 0, usd: 0, unpriced_tokens: 0 }]));
      }
      return byWeekGroup[week];
    };
    for (const [slug, byDate] of Object.entries(tokensByModelDate)) {
      const m = priceBySlug[slug];
      for (const [date, tokens] of Object.entries(byDate)) {
        const cell = ensure(getWeekKey(date))[m.group];
        cell.tokens += tokens;
        if (m.blended_per_m != null) cell.usd += (tokens / 1e6) * m.blended_per_m;
        else cell.unpriced_tokens += tokens;
      }
    }
    const pct = (a, b) => (b > 0 ? (a / b) * 100 : 0);
    const splitWeekly = Object.keys(byWeekGroup).sort().map(week => {
      const g = byWeekGroup[week];
      const tokTotal = GROUPS.reduce((s, k) => s + g[k].tokens, 0);
      const usdTotal = GROUPS.reduce((s, k) => s + g[k].usd, 0);
      const row = { week };
      for (const k of GROUPS) {
        row[`token_${k}`] = pct(g[k].tokens, tokTotal);
        row[`spend_${k}`] = pct(g[k].usd, usdTotal);
      }
      return row;
    });

    const summarize = models => {
      const out = Object.fromEntries(GROUPS.map(g => [g, { tokens: 0, usd: 0, unpriced_tokens: 0, models: 0, unpriced_models: 0 }]));
      for (const m of models) {
        const o = out[m.group];
        o.models += 1;
        o.tokens += m.tokens;
        if (m.blended_per_m != null) o.usd += (m.tokens / 1e6) * m.blended_per_m;
        else { o.unpriced_tokens += m.tokens; o.unpriced_models += 1; }
      }
      const tokTotal = GROUPS.reduce((s, k) => s + out[k].tokens, 0);
      const usdTotal = GROUPS.reduce((s, k) => s + out[k].usd, 0);
      return GROUPS.map(k => ({
        group: k,
        models: out[k].models,
        tokens: out[k].tokens,
        token_share: pct(out[k].tokens, tokTotal),
        est_spend_usd: Math.round(out[k].usd * 100) / 100,
        spend_share: pct(out[k].usd, usdTotal),
        unpriced_models: out[k].unpriced_models,
        unpriced_tokens: out[k].unpriced_tokens,
        unpriced_share_of_group_tokens: pct(out[k].unpriced_tokens, out[k].tokens),
      }));
    };
    const windowSummary = summarize(priced);

    return NextResponse.json({
      weekly,
      providers: OPEN_PROVIDERS,
      split_weekly: splitWeekly,
      split_groups: GROUPS,
      window_summary: windowSummary,
      unpriced_models: priced.filter(m => m.blended_per_m == null).map(m => ({
        slug: m.slug, group: m.group, tokens: m.tokens, reason: m.reason,
      })),
      meta: {
        start: windows[0].start,
        end: endStr,
        days: isSince2025 ? 'since2025' : daysParam,
        note: 'Open-weight share of total token volume (proxy for spend). Providers: deepseek, z-ai, moonshotai, qwen, x-ai, minimax.',
        spend_label: 'estimated list-price ceiling',
        spend_groups: 'Open-weight = deepseek, z-ai, moonshotai, qwen, x-ai, minimax. Closed = anthropic, openai, google. Other = all remaining makers plus the aggregate "other" rankings row.',
        spend_formula: `tokens / 1e6 * (${PROMPT_SHARE} * median prompt $/M + ${1 - PROMPT_SHARE} * median completion $/M), median across a model's hosting providers (endpoints API)`,
        prices_fetched_at: pricesFetchedAt,
        fetchedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
