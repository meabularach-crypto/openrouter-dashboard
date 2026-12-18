import { NextResponse } from 'next/server';
import snapshot from '../../../data/openrouter-state-of-ai/blended-price-open-closed.json';
import {
  RANKINGS, PROMPT_SHARE, loadModelsIndex, priceModels, isStealth,
} from '../../../lib/openrouterListPrice';
import { makerOpenStats, classifyOpenWeight } from '../../../lib/openWeight';

// Open vs Closed Pricing tab.
//
// 1. Report baseline (static): OpenRouter State of AI 2026 Fig. V.1, "Open / Closed" view,
//    weekly blended price = weekly spend / 1M paid tokens (effective), committed in
//    data/openrouter-state-of-ai/blended-price-open-closed.json. Update that file if
//    OpenRouter publishes a new report.
//
// 2. Calculated series (live, 1-hour cache): our approximation that extends past the report.
//    - rankings-daily token volumes per model, from 2025-01-01 through yesterday, fetched in
//      half-year windows (4 requests per refresh; rankings-daily allows 30/min, 500/day).
//    - Price per model = Provider Spend list-price method (lib/openrouterListPrice.js):
//      median endpoint prompt/completion list price, Models API fallback, blended
//      75% prompt / 25% completion. Current prices are applied to every week.
//    - Classification and exclusions as on Open-Weight Share (lib/openWeight.js): stealth /
//      cloaked models, the aggregate "other" row and unclassifiable models are excluded;
//      unpriced models are excluded from the price (not priced at $0).
//    - Monday-start weeks, matching the report. Group price for a week =
//      sum(tokens x blended $/M) / sum(tokens) over priced models in the group.
export const revalidate = 3600;

const START = '2025-01-01';

function mondayOf(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return d.toISOString().slice(0, 10);
}
function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const r6 = (v) => (v == null ? null : Math.round(v * 1e6) / 1e6);
const pct1 = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

async function calculate(key) {
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const endStr = end.toISOString().slice(0, 10);

  // Half-year windows keep each rankings-daily request modest.
  const windows = [];
  for (let y = 2025; ; y += 1) {
    for (const [a, b] of [[`${y}-01-01`, `${y}-06-30`], [`${y}-07-01`, `${y}-12-31`]]) {
      if (a > endStr) break;
      windows.push({ start: a < START ? START : a, end: b > endStr ? endStr : b });
    }
    if (`${y}-07-01` > endStr) break;
  }

  const allRows = [];
  const failed = [];
  for (const win of windows) {
    const res = await fetch(`${RANKINGS}?start_date=${win.start}&end_date=${win.end}`, {
      headers: { Authorization: `Bearer ${key}` },
      next: { revalidate: 3600 },
    });
    if (!res.ok) { failed.push({ ...win, status: res.status }); continue; }
    const json = await res.json();
    allRows.push(...(Array.isArray(json) ? json : json.data || []));
  }
  if (!allRows.length) throw new Error('rankings-daily returned no rows');

  const tokensByModelDate = {};
  const modelTotals = {};
  const datesSeen = new Set();
  let aggregateOtherTokens = 0;
  for (const row of allRows) {
    const raw = String(row.model_permaslug || '').toLowerCase();
    const date = (row.date || '').slice(0, 10);
    const tokens = Number(row.total_tokens) || 0;
    if (!date || date < START || date > endStr) continue;
    datesSeen.add(date);
    if (!tokens) continue;
    const slug = raw.replace(/:[^/]+$/, '');
    if (!slug || slug === 'other' || !slug.includes('/')) { aggregateOtherTokens += tokens; continue; }
    modelTotals[slug] = (modelTotals[slug] || 0) + tokens;
    (tokensByModelDate[slug] ||= {});
    tokensByModelDate[slug][date] = (tokensByModelDate[slug][date] || 0) + tokens;
  }

  const slugToModel = await loadModelsIndex();
  const stats = makerOpenStats(slugToModel);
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

  const weeks = {};
  const weekOf = (wk) => {
    if (!weeks[wk]) {
      weeks[wk] = {
        dates: new Set(),
        open: { priced: 0, usd: 0, all: 0 },
        closed: { priced: 0, usd: 0, all: 0 },
      };
    }
    return weeks[wk];
  };
  for (const d of datesSeen) weekOf(mondayOf(d)).dates.add(d);
  for (const m of priced) {
    const side = m.cls === 'open' ? 'open' : 'closed';
    for (const [date, tokens] of Object.entries(tokensByModelDate[m.slug] || {})) {
      const g = weekOf(mondayOf(date))[side];
      g.all += tokens;
      if (m.blended_per_m == null) continue;
      g.priced += tokens;
      g.usd += (tokens / 1e6) * m.blended_per_m;
    }
  }
  const price = (g) => (g.priced > 0 ? g.usd / (g.priced / 1e6) : null);
  const calcWeeks = Object.keys(weeks).sort().map(wk => {
    const w = weeks[wk];
    const pt = w.open.priced + w.closed.priced;
    const all = w.open.all + w.closed.all;
    const days = w.dates.size;
    return {
      week: wk,
      days,
      complete: days === 7,
      calc_open: r6(price(w.open)),
      calc_closed: r6(price(w.closed)),
      calc_overall: pt > 0 ? r6((w.open.usd + w.closed.usd) / (pt / 1e6)) : null,
      priced_share_open: pct1(w.open.priced, w.open.all),
      priced_share_closed: pct1(w.closed.priced, w.closed.all),
      priced_share_all: pct1(pt, all),
    };
  });

  // Coverage over the whole calculated window.
  const sumTok = (arr) => arr.reduce((a, m) => a + m.tokens, 0);
  const includedTokens = sumTok(classified);
  const unpriced = priced.filter(m => m.blended_per_m == null);
  const groupCov = (g) => {
    const ms = priced.filter(m => m.cls === g);
    const t = sumTok(ms);
    const pt = sumTok(ms.filter(m => m.blended_per_m != null));
    return { models: ms.length, tokens: t, priced_tokens: pt, priced_share: pct1(pt, t), unpriced_models: ms.filter(m => m.blended_per_m == null).length };
  };
  const stealthTokens = sumTok(stealth);
  const unclassifiedTokens = sumTok(unclassified);

  return {
    start: START,
    end: endStr,
    first_date: [...datesSeen].sort()[0] || null,
    last_date: [...datesSeen].sort().at(-1) || null,
    weeks: calcWeeks,
    coverage: {
      open: groupCov('open'),
      closed: groupCov('closed'),
      included_tokens: includedTokens,
      priced_share_of_included: pct1(includedTokens - sumTok(unpriced), includedTokens),
      unpriced_models: unpriced.length,
      stealth_tokens: stealthTokens,
      unclassified_tokens: unclassifiedTokens,
      aggregate_other_tokens: aggregateOtherTokens,
      maker_majority_models: classified.filter(m => m.via === 'maker_majority').length,
    },
    failed_windows: failed,
    method: `Calculated: rankings-daily tokens x current OpenRouter list prices (median across endpoints, Models API fallback, ${PROMPT_SHARE} prompt / ${1 - PROMPT_SHARE} completion), token-weighted within open-weight and closed-weight groups per Monday week. List-price ceiling; not effective spend.`,
  };
}

export async function GET() {
  const key = process.env.OPENROUTER_API_KEY;
  let calculated = null;
  let calculatedError = null;
  if (!key) calculatedError = 'OPENROUTER_API_KEY not set';
  else {
    try { calculated = await calculate(key); } catch (e) { calculatedError = e.message; }
  }
  return NextResponse.json({
    source: snapshot.source,
    weeks: snapshot.weeks,
    calculated,
    calculated_error: calculatedError,
  });
}
