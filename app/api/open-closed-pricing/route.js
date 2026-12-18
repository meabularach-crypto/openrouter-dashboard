import { NextResponse } from 'next/server';
import snapshot from '../../../data/openrouter-state-of-ai/blended-price-open-closed.json';
import mixSnapshot from '../../../data/openrouter-state-of-ai/token-mix-weekly.json';
import {
  RANKINGS, ENDPOINTS, PROMPT_SHARE, loadModelsIndex, isStealth, medianPrices, perM, median,
} from '../../../lib/openrouterListPrice';
import { makerOpenStats, classifyOpenWeight } from '../../../lib/openWeight';

// Open vs Closed Pricing tab.
//
// 1. Report baseline (static): OpenRouter State of AI 2026 Fig. V.1, "Open / Closed" view,
//    weekly blended price = weekly spend / 1M paid tokens (effective), committed in
//    data/openrouter-state-of-ai/blended-price-open-closed.json.
//
// 2. Calculated series (live, 1-hour cache), from 2025-01-01 through yesterday:
//    - rankings-daily token volumes per model, half-year windows (4 requests per refresh).
//    - List prices per model as in lib/openrouterListPrice.js: median prompt, completion and
//      cached-input price across standard endpoints, Models API fallback.
//    - Classification and exclusions as on Open-Weight Share (lib/openWeight.js).
//    - Raw list-price series (calc_*): 75% prompt / 25% completion, token-weighted.
//    - Adjusted series (adj_*): each model's price uses the report's weekly traffic mix
//      (data/openrouter-state-of-ai/token-mix-weekly.json):
//        price = (1 - o) * ((1 - c) * prompt + c * cached_input) + o * completion
//      where c = cached share of prompt tokens and o = output share of tokens for that week.
//      Before the mix data starts (Dec 2025) the first week's mix is used; after its end
//      (week of Nov 23, 2026) the last week's mix is carried forward.
//    - Calibrated series (cal_*): the adjusted series times one constant per series, the
//      geometric mean of report / adjusted over the overlapping report weeks. Labeled as
//      calibrated on the tab; it is not an independent estimate.
export const revalidate = 3600;

const START = '2025-01-01';
const CACHE_FALLBACK_RATIO = 8; // report: uncached input costs "nearly 8x" cached input

function mondayOf(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return d.toISOString().slice(0, 10);
}
const r6 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1e6) / 1e6);
const pct1 = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

// Median cached-input list price across the same endpoints medianPrices() uses.
function medianCachePrice(endpoints) {
  const priced = endpoints
    .map(ep => ({ prompt: perM(ep.pricing?.prompt), completion: perM(ep.pricing?.completion), cache: perM(ep.pricing?.input_cache_read), tiered: !!ep.service_tier }))
    .filter(e => e.prompt != null && e.completion != null);
  const standard = priced.filter(e => !e.tiered);
  const used = standard.length ? standard : priced;
  const cr = used.map(e => e.cache).filter(v => v != null);
  return cr.length ? median(cr) : null;
}

// Price models once, returning prompt, completion and cached-input list prices.
async function priceWithCache(models, slugToModel) {
  const one = async m => {
    const meta = slugToModel[m.slug];
    const id = meta?.id || null;
    let med = null;
    let cache = null;
    if (id) {
      try {
        const res = await fetch(ENDPOINTS(id), { next: { revalidate: 3600 } });
        if (res.ok) {
          const eps = (await res.json())?.data?.endpoints || [];
          med = medianPrices(eps);
          if (med) cache = medianCachePrice(eps);
        }
      } catch (e) {
        console.warn(`OpenRouter endpoints fetch failed for ${id}: ${e.message}`);
      }
    }
    if (!med && meta) {
      const p = perM(meta.pricing?.prompt);
      const c = perM(meta.pricing?.completion);
      if (p != null && c != null) med = { prompt_per_m: p, completion_per_m: c };
    }
    if (med && cache == null) cache = perM(meta?.pricing?.input_cache_read);
    return {
      ...m,
      prompt_per_m: med ? med.prompt_per_m : null,
      completion_per_m: med ? med.completion_per_m : null,
      cache_per_m: med ? cache : null,
      blended_per_m: med ? PROMPT_SHARE * med.prompt_per_m + (1 - PROMPT_SHARE) * med.completion_per_m : null,
    };
  };
  const out = [];
  for (let i = 0; i < models.length; i += 10) out.push(...await Promise.all(models.slice(i, i + 10).map(one)));
  return out;
}

// Weekly mix lookup with carry-backward / carry-forward.
const MIX = mixSnapshot.weeks;
const MIX_FIRST = MIX[0].week;
const MIX_LAST = MIX[MIX.length - 1].week;
const IO_WEEKS = MIX.filter(w => w.input_per_output_all != null);
function mixFor(week) {
  const cw = week < MIX_FIRST ? MIX_FIRST : week > MIX_LAST ? MIX_LAST : week;
  const cRow = MIX.find(w => w.week === cw) || MIX[0];
  const iw = week < IO_WEEKS[0].week ? IO_WEEKS[0].week : week > IO_WEEKS[IO_WEEKS.length - 1].week ? IO_WEEKS[IO_WEEKS.length - 1].week : week;
  const iRow = IO_WEEKS.find(w => w.week === iw) || IO_WEEKS[0];
  const mode = week < MIX_FIRST ? 'carried_backward' : week > MIX_LAST ? 'carried_forward' : 'report';
  return { cache_share: cRow.cache_share, output_share: 1 / (1 + iRow.input_per_output_all), mode };
}

async function calculate(key) {
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const endStr = end.toISOString().slice(0, 10);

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
  for (const row of allRows) {
    const raw = String(row.model_permaslug || '').toLowerCase();
    const date = (row.date || '').slice(0, 10);
    const tokens = Number(row.total_tokens) || 0;
    if (!date || date < START || date > endStr) continue;
    datesSeen.add(date);
    if (!tokens) continue;
    const slug = raw.replace(/:[^/]+$/, '');
    if (!slug || slug === 'other' || !slug.includes('/')) continue;
    modelTotals[slug] = (modelTotals[slug] || 0) + tokens;
    (tokensByModelDate[slug] ||= {});
    tokensByModelDate[slug][date] = (tokensByModelDate[slug][date] || 0) + tokens;
  }

  const slugToModel = await loadModelsIndex();
  const stats = makerOpenStats(slugToModel);
  const classified = [];
  for (const [slug, tokens] of Object.entries(modelTotals)) {
    const meta = slugToModel[slug];
    if (isStealth(slug, meta?.name)) continue;
    const c = classifyOpenWeight(slug, meta, stats);
    if (c.cls === 'unclassified') continue;
    classified.push({ slug, tokens, cls: c.cls });
  }
  const priced = await priceWithCache(classified, slugToModel);

  const weeks = {};
  const weekOf = (wk) => {
    if (!weeks[wk]) {
      weeks[wk] = {
        dates: new Set(),
        open: { priced: 0, all: 0, raw: 0, adj: 0 },
        closed: { priced: 0, all: 0, raw: 0, adj: 0 },
      };
    }
    return weeks[wk];
  };
  for (const d of datesSeen) weekOf(mondayOf(d)).dates.add(d);
  const mixCache = {};
  for (const m of priced) {
    const side = m.cls === 'open' ? 'open' : 'closed';
    for (const [date, tokens] of Object.entries(tokensByModelDate[m.slug] || {})) {
      const wk = mondayOf(date);
      const g = weekOf(wk)[side];
      g.all += tokens;
      if (m.blended_per_m == null) continue;
      const mx = (mixCache[wk] ||= mixFor(wk));
      const cacheP = m.cache_per_m != null ? m.cache_per_m : m.prompt_per_m / CACHE_FALLBACK_RATIO;
      const adj = (1 - mx.output_share) * ((1 - mx.cache_share) * m.prompt_per_m + mx.cache_share * cacheP) + mx.output_share * m.completion_per_m;
      g.priced += tokens;
      g.raw += (tokens / 1e6) * m.blended_per_m;
      g.adj += (tokens / 1e6) * adj;
    }
  }
  const per = (usd, t) => (t > 0 ? usd / (t / 1e6) : null);
  let calcWeeks = Object.keys(weeks).sort().map(wk => {
    const w = weeks[wk];
    const pt = w.open.priced + w.closed.priced;
    const all = w.open.all + w.closed.all;
    const mx = mixFor(wk);
    return {
      week: wk,
      days: w.dates.size,
      complete: w.dates.size === 7,
      calc_open: r6(per(w.open.raw, w.open.priced)),
      calc_closed: r6(per(w.closed.raw, w.closed.priced)),
      calc_overall: r6(per(w.open.raw + w.closed.raw, pt)),
      adj_open: r6(per(w.open.adj, w.open.priced)),
      adj_closed: r6(per(w.closed.adj, w.closed.priced)),
      adj_overall: r6(per(w.open.adj + w.closed.adj, pt)),
      priced_share_open: pct1(w.open.priced, w.open.all),
      priced_share_closed: pct1(w.closed.priced, w.closed.all),
      priced_share_all: pct1(pt, all),
      cache_share: r6(mx.cache_share),
      output_share: r6(mx.output_share),
      mix_mode: mx.mode,
    };
  });

  // Calibration: one constant per series = geometric mean of report / adjusted over overlap.
  const reportByWeek = Object.fromEntries(snapshot.weeks.map(w => [w.week, w]));
  const calibration = { method: 'constant per series = geometric mean of (report / adjusted) over overlapping report weeks' };
  for (const k of ['open', 'closed', 'overall']) {
    const logs = calcWeeks
      .filter(w => reportByWeek[w.week] && w[`adj_${k}`] > 0 && reportByWeek[w.week][k] > 0)
      .map(w => Math.log(reportByWeek[w.week][k] / w[`adj_${k}`]));
    calibration[k] = logs.length ? r6(Math.exp(logs.reduce((a, b) => a + b, 0) / logs.length)) : 1;
    calibration[`${k}_weeks`] = logs.length;
  }
  calcWeeks = calcWeeks.map(w => ({
    ...w,
    cal_open: r6(w.adj_open == null ? null : w.adj_open * calibration.open),
    cal_closed: r6(w.adj_closed == null ? null : w.adj_closed * calibration.closed),
    cal_overall: r6(w.adj_overall == null ? null : w.adj_overall * calibration.overall),
  }));

  const sumTok = (arr) => arr.reduce((a, m) => a + m.tokens, 0);
  const groupCov = (g) => {
    const ms = priced.filter(m => m.cls === g);
    const t = sumTok(ms);
    const pt = sumTok(ms.filter(m => m.blended_per_m != null));
    return { models: ms.length, priced_share: pct1(pt, t) };
  };
  const included = sumTok(priced);
  const pricedTok = sumTok(priced.filter(m => m.blended_per_m != null));

  return {
    start: START,
    end: endStr,
    first_date: [...datesSeen].sort()[0] || null,
    last_date: [...datesSeen].sort().at(-1) || null,
    weeks: calcWeeks,
    calibration,
    mix: { first_week: MIX_FIRST, last_week: MIX_LAST, source: mixSnapshot.source },
    coverage: {
      open: groupCov('open'),
      closed: groupCov('closed'),
      priced_share_of_included: pct1(pricedTok, included),
    },
    failed_windows: failed,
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
