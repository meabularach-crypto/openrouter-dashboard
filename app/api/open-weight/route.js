import { NextResponse } from 'next/server';
import {
  PROMPT_SHARE, loadModelsIndex, priceModels, isStealth,
} from '../../../lib/openrouterListPrice';
import {
  OPEN_LABS, makerOpenStats, classifyOpenWeight, labOf,
} from '../../../lib/openWeight';

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1/datasets/rankings-daily';

// Open-Weight Share tab, modeled on OpenRouter's State of AI 2026 Fig. IV.1: two bands,
// open-weight vs closed, as a share of total tokens and as an estimated list-price spend.
//
// - Classification: see lib/openWeight.js (Models API hugging_face_id; maker-majority fallback
//   for models the Models API no longer lists).
// - Excluded from BOTH token and spend shares, which are renormalized to 100% without them:
//   stealth/cloaked models, the aggregate "other" rankings row (not a model), and models
//   that cannot be classified (maker absent from the Models API).
// - Spend = tokens/1e6 * (0.75 * median prompt $/M + 0.25 * median completion $/M), OpenRouter
//   list prices only (lib/openrouterListPrice.js, shared with Provider Spend). Unpriced models
//   count in token shares but are excluded from spend shares (not priced at $0).

function getWeekKey(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const day = d.getUTCDay() || 7; // ISO week starting Monday
  d.setUTCDate(d.getUTCDate() - day + 1);
  return d.toISOString().slice(0, 10);
}

const pct = (a, b) => (b > 0 ? (a / b) * 100 : 0);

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
      const res = await fetch(`${OPENROUTER_BASE}?start_date=${win.start}&end_date=${win.end}`, {
        headers: { Authorization: `Bearer ${key}` },
        next: { revalidate: 3600 },
      });
      if (!res.ok) continue;
      const json = await res.json();
      allRows.push(...(Array.isArray(json) ? json : json.data || []));
    }

    // Tokens per model per day (variant suffixes such as ":free" folded into the base model).
    const tokensByModelDate = {};
    const modelTotals = {};
    let aggregateOtherTokens = 0;
    for (const row of allRows) {
      const raw = String(row.model_permaslug || '').toLowerCase();
      const date = (row.date || '').slice(0, 10);
      const tokens = Number(row.total_tokens) || 0;
      if (!date || !tokens) continue;
      const slug = raw.replace(/:[^/]+$/, '');
      if (!slug || slug === 'other' || !slug.includes('/')) { aggregateOtherTokens += tokens; continue; }
      modelTotals[slug] = (modelTotals[slug] || 0) + tokens;
      if (!tokensByModelDate[slug]) tokensByModelDate[slug] = {};
      tokensByModelDate[slug][date] = (tokensByModelDate[slug][date] || 0) + tokens;
    }

    const pricesFetchedAt = new Date().toISOString();
    const slugToModel = await loadModelsIndex();
    const stats = makerOpenStats(slugToModel);

    // Classify; drop stealth first so it is never priced or counted.
    const stealth = [];
    const kept = [];
    for (const [slug, tokens] of Object.entries(modelTotals)) {
      const meta = slugToModel[slug];
      if (isStealth(slug, meta?.name)) { stealth.push({ slug, tokens }); continue; }
      const c = classifyOpenWeight(slug, meta, stats);
      kept.push({ slug, tokens, cls: c.cls, via: c.via });
    }
    const classified = kept.filter(m => m.cls !== 'unclassified');
    const unclassified = kept.filter(m => m.cls === 'unclassified');
    const priced = await priceModels(classified, slugToModel);
    const bySlug = Object.fromEntries(priced.map(m => [m.slug, m]));

    // Weekly aggregation: cell[week][open|closed] = { tokens, usd, pricedTokens }, plus open by lab.
    const weeks = {};
    const days = {};
    for (const m of priced) {
      for (const [date, tokens] of Object.entries(tokensByModelDate[m.slug])) {
        const wk = getWeekKey(date);
        if (!weeks[wk]) {
          weeks[wk] = {
            open: { tokens: 0, usd: 0 }, closed: { tokens: 0, usd: 0 },
            labTok: Object.fromEntries(OPEN_LABS.map(l => [l, 0])),
            labUsd: Object.fromEntries(OPEN_LABS.map(l => [l, 0])),
          };
          days[wk] = new Set();
        }
        days[wk].add(date);
        const side = m.cls === 'open' ? 'open' : 'closed';
        const usd = m.blended_per_m != null ? (tokens / 1e6) * m.blended_per_m : 0;
        weeks[wk][side].tokens += tokens;
        weeks[wk][side].usd += usd;
        if (side === 'open') {
          const lab = labOf(m.slug);
          weeks[wk].labTok[lab] += tokens;
          weeks[wk].labUsd[lab] += usd;
        }
      }
    }
    const weekKeys = Object.keys(weeks).sort();
    const weekly = weekKeys.map(wk => {
      const w = weeks[wk];
      const tt = w.open.tokens + w.closed.tokens;
      const ut = w.open.usd + w.closed.usd;
      return {
        week: wk,
        days: days[wk].size,
        token_open: pct(w.open.tokens, tt),
        token_closed: pct(w.closed.tokens, tt),
        spend_open: pct(w.open.usd, ut),
        spend_closed: pct(w.closed.usd, ut),
        // Absolute weekly totals so the client can recompute the window summary for a custom range.
        token_open_abs: w.open.tokens,
        token_closed_abs: w.closed.tokens,
        spend_open_abs: w.open.usd,
        spend_closed_abs: w.closed.usd,
      };
    });
    const labsWeekly = weekKeys.map(wk => {
      const w = weeks[wk];
      const row = { week: wk };
      for (const l of OPEN_LABS) {
        row[`token_${l}`] = pct(w.labTok[l], w.open.tokens);
        row[`spend_${l}`] = pct(w.labUsd[l], w.open.usd);
      }
      return row;
    });

    // Whole-window summary.
    const sum = { open: { tokens: 0, usd: 0, models: 0, unpricedModels: 0, unpricedTokens: 0 }, closed: { tokens: 0, usd: 0, models: 0, unpricedModels: 0, unpricedTokens: 0 } };
    let fallbackTokens = 0;
    const fallbackModels = [];
    for (const m of priced) {
      const s = sum[m.cls === 'open' ? 'open' : 'closed'];
      s.tokens += m.tokens;
      s.models += 1;
      if (m.blended_per_m != null) s.usd += (m.tokens / 1e6) * m.blended_per_m;
      else { s.unpricedModels += 1; s.unpricedTokens += m.tokens; }
      if (m.via === 'maker_majority') { fallbackTokens += m.tokens; fallbackModels.push({ slug: m.slug, cls: m.cls, tokens: m.tokens }); }
    }
    const sumTok = sum.open.tokens + sum.closed.tokens;
    const sumUsd = sum.open.usd + sum.closed.usd;
    const stealthTokens = stealth.reduce((a, m) => a + m.tokens, 0);
    const unclassifiedTokens = unclassified.reduce((a, m) => a + m.tokens, 0);
    const grandTokens = sumTok + stealthTokens + unclassifiedTokens + aggregateOtherTokens;
    const windowSummary = ['open', 'closed'].map(k => ({
      group: k === 'open' ? 'Open-weight' : 'Closed',
      models: sum[k].models,
      tokens: sum[k].tokens,
      token_share: pct(sum[k].tokens, sumTok),
      est_spend_usd: Math.round(sum[k].usd * 100) / 100,
      spend_share: pct(sum[k].usd, sumUsd),
      unpriced_models: sum[k].unpricedModels,
      unpriced_tokens: sum[k].unpricedTokens,
      unpriced_share_of_group_tokens: pct(sum[k].unpricedTokens, sum[k].tokens),
    }));

    return NextResponse.json({
      weekly,
      labs: OPEN_LABS,
      labs_weekly: labsWeekly,
      window_summary: windowSummary,
      exclusions: {
        stealth_tokens: stealthTokens,
        stealth_share_of_all_tokens: pct(stealthTokens, grandTokens),
        stealth_models: stealth.map(m => m.slug),
        aggregate_other_tokens: aggregateOtherTokens,
        aggregate_other_share_of_all_tokens: pct(aggregateOtherTokens, grandTokens),
        unclassified_tokens: unclassifiedTokens,
        unclassified_share_of_all_tokens: pct(unclassifiedTokens, grandTokens),
        unclassified_models: unclassified.map(m => m.slug),
        unpriced_tokens: sum.open.unpricedTokens + sum.closed.unpricedTokens,
        unpriced_share_of_included_tokens: pct(sum.open.unpricedTokens + sum.closed.unpricedTokens, sumTok),
        unpriced_models: priced.filter(m => m.blended_per_m == null).map(m => m.slug),
        maker_majority_tokens: fallbackTokens,
        maker_majority_share_of_included_tokens: pct(fallbackTokens, sumTok),
        maker_majority_models: fallbackModels.length,
      },
      meta: {
        start: windows[0].start,
        end: endStr,
        days: isSince2025 ? 'since2025' : daysParam,
        classification: 'Open-weight = non-empty hugging_face_id in OpenRouter Models API; closed = empty. Models no longer listed fall back to their maker\'s majority; makers absent from the Models API are unclassified and excluded.',
        spend_label: 'estimated list-price ceiling',
        spend_formula: `tokens / 1e6 * (${PROMPT_SHARE} * median prompt $/M + ${1 - PROMPT_SHARE} * median completion $/M), median across a model's hosting providers (endpoints API), OpenRouter Models API prices only`,
        prices_fetched_at: pricesFetchedAt,
        fetchedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
