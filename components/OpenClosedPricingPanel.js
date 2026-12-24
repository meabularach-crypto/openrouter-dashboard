'use client';

import { filterWeeklyRange } from '../lib/customRange';
import CustomRangeInputs from './CustomRangeInputs';
import { useMemo, useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine,
  ComposedChart, Bar,
} from 'recharts';

// OpenRouter "Open vs Closed Pricing" tab.
// - Report baseline (solid lines): OpenRouter State of AI 2026, Fig. V.1 "Open / Closed" view,
//   weekly blended price = weekly spend / 1M paid tokens (effective). Committed snapshot.
// - Calculated series (dashed lines, matching colors), from Jan 2025 onward, refreshed hourly:
//   raw list price (75/25) -> adjusted for the report's weekly cache share and input/output mix
//   -> calibrated by one constant per series to the report's level on the overlapping weeks.
//   The chart shows the calibrated series by default; the raw and adjusted stages can be shown.
// - Absolute ($ per 1M tokens) / Indexed view. In the Indexed view the report's open-weight
//   value in the base week (week of 2026-01-05, first report week) = 100, and every other
//   series keeps its level relative to that reference, so relative price levels are preserved.

export const OCP_LOOKBACKS = [
  { value: 'since2025', label: 'Since Jan 1 2025' },
  { value: '90', label: '90 days' },
  { value: '180', label: '180 days' },
  { value: '365', label: '365 days' },
];

const INDEX_BASE_WEEK = '2026-01-05';

const REPORT_SERIES = [
  { key: 'open', name: 'Open-weight (report)', color: '#34d399', dashed: false },
  { key: 'closed', name: 'Closed-weight (report)', color: '#f472b6', dashed: false },
  { key: 'overall', name: 'Overall (report)', color: '#fbbf24', dashed: false },
];
const STAGE_LABEL = { cal: 'calculated, adjusted + calibrated', adj: 'calculated, adjusted for cache/mix', calc: 'calculated, raw list price' };

const axisTick = { fill: '#cbd5e1', fontSize: 12 };
const fmtPrice = (v) => (v == null ? '—' : `$${Number(v).toFixed(3)}`);
const fmtIdx = (v) => (v == null ? '—' : Number(v).toFixed(0));
const fmtPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(0)}%`);
const fmtShare = (v) => (v == null ? '—' : `${Number(v).toFixed(1)}%`);

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const CALC_FIELDS = ['days', 'complete', 'priced_share_open', 'priced_share_closed', 'cache_share', 'output_share', 'mix_mode'];
const STAGE_FIELDS = ['open', 'closed', 'overall'].flatMap(k => ['calc', 'adj', 'cal'].map(p => `${p}_${k}`));

// Merge report and calculated weeks into one Monday-week timeline.
export function ocpMergeWeeks(data) {
  const map = new Map();
  for (const w of data?.weeks || []) {
    map.set(w.week, { week: w.week, open: w.open, closed: w.closed, overall: w.overall });
  }
  for (const w of data?.calculated?.weeks || []) {
    const row = map.get(w.week) || { week: w.week, open: null, closed: null, overall: null };
    for (const f of [...CALC_FIELDS, ...STAGE_FIELDS]) row[f] = w[f];
    map.set(w.week, row);
  }
  return [...map.values()].sort((a, b) => (a.week < b.week ? -1 : 1));
}

// Weeks shown for a lookback. N days counts back from the end of the latest week that has
// data (week start + 6 days, capped at the last calculated date); a week is kept if any of
// its days fall in that window. "Since Jan 1 2025" keeps any week that reaches into 2025.
export function ocpFilterWeeks(weeks, lookback, lastDate) {
  if (!weeks || !weeks.length) return [];
  if (lookback === 'since2025') return weeks.filter(w => addDays(w.week, 6) >= '2025-01-01');
  const n = parseInt(lookback, 10) || 365;
  const last = weeks[weeks.length - 1];
  let lastEnd = addDays(last.week, 6);
  if (lastDate && lastDate < lastEnd) lastEnd = lastDate;
  const cutoff = addDays(lastEnd, -(n - 1));
  return weeks.filter(w => addDays(w.week, 6) >= cutoff);
}

export function ocpCsvRows(data, lookback) {
  const merged = ocpMergeWeeks(data);
  return ocpFilterWeeks(merged, lookback, data?.calculated?.last_date).map(w => {
    const out = {
      week_start: w.week,
      report_open_weight_usd_per_1m_paid_tokens: w.open ?? '',
      report_closed_weight_usd_per_1m_paid_tokens: w.closed ?? '',
      report_overall_usd_per_1m_paid_tokens: w.overall ?? '',
    };
    for (const f of STAGE_FIELDS) out[`${f}_usd_per_1m_tokens`] = w[f] ?? '';
    out.calc_days_in_week = w.days ?? '';
    out.calc_priced_share_open_pct = w.priced_share_open ?? '';
    out.calc_priced_share_closed_pct = w.priced_share_closed ?? '';
    out.report_cache_share_of_prompt = w.cache_share ?? '';
    out.report_output_share_of_tokens = w.output_share ?? '';
    return out;
  });
}

const corr = (a, b) => {
  const n = a.length;
  if (n < 2) return null;
  const ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n;
  let sab = 0, sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
  return sa > 0 && sb > 0 ? sab / Math.sqrt(sa * sb) : null;
};

// Overlap comparison between a calculated stage and the report.
function overlapStats(merged, repKey, calcKey) {
  const rows = merged.filter(w => w[repKey] != null && w[calcKey] != null && w[repKey] > 0);
  if (!rows.length) return null;
  const r = rows.map(w => w[repKey]), c = rows.map(w => w[calcKey]);
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const dr = r.slice(1).map((v, i) => Math.log(v / r[i]));
  const dc = c.slice(1).map((v, i) => (c[i] > 0 && v > 0 ? Math.log(v / c[i]) : 0));
  return {
    weeks: rows.length,
    first: rows[0].week,
    last: rows[rows.length - 1].week,
    mape: mean(r.map((v, i) => Math.abs(c[i] / v - 1))),
    mean_ratio: mean(r.map((v, i) => c[i] / v)),
    corr: corr(r, c),
    corr_change: corr(dr, dc),
  };
}

function seriesFor(stage, showRaw) {
  const list = [];
  for (const [k, label, color] of [['open', 'Open-weight', '#34d399'], ['closed', 'Closed-weight', '#f472b6'], ['overall', 'Overall', '#fbbf24']]) {
    list.push({ key: k, name: `${label} (report)`, color, dashed: false });
    list.push({ key: `${stage}_${k}`, name: `${label} (${STAGE_LABEL[stage]})`, color, dashed: true, stage });
    if (showRaw && stage !== 'calc') list.push({ key: `calc_${k}`, name: `${label} (calculated, raw list price)`, color, dashed: true, thin: true, stage: 'calc' });
  }
  return list;
}

function OcpTooltip({ active, payload, label, hidden, series, indexed, indexRef }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div style={{ background: '#0f172a', border: '1px solid #475569', color: '#e2e8f0', padding: '6px 10px', fontSize: 12 }}>
      <div style={{ marginBottom: 3 }}>
        Week of {label}{row.days != null && row.days < 7 ? ` (${row.days} of 7 days)` : ''}
      </div>
      {series.filter(s => !hidden[s.key] && row[s.key] != null).map(s => (
        <div key={s.key} style={{ color: s.color }}>
          {s.dashed ? '┄ ' : '— '}{s.name}: {indexed && indexRef ? `${fmtIdx(row[s.key])} (index), ${fmtPrice(row[`usd_${s.key}`])}` : `${fmtPrice(row[s.key])} / 1M tokens`}
        </div>
      ))}
      {row.priced_share_open != null && (
        <div style={{ color: '#94a3b8', marginTop: 3 }}>
          Priced tokens: open {fmtShare(row.priced_share_open)}, closed {fmtShare(row.priced_share_closed)}
          {row.cache_share != null ? ` · report cache share ${(row.cache_share * 100).toFixed(0)}%` : ''}
        </div>
      )}
    </div>
  );
}

// Lower chart: closed minus open ($ per 1M tokens, bars, left axis) and closed / open
// (multiple, lines, right axis), for the report and the selected calculated stage.
// Always computed from the absolute dollar values in `rows`, never from indexed values.
const SPREAD_SERIES = (stage) => [
  { key: 'spread_report', name: 'Closed − open, $ / 1M (report)', color: '#38bdf8', kind: 'bar' },
  { key: 'spread_calc', name: `Closed − open, $ / 1M (${STAGE_LABEL[stage]})`, color: '#f59e0b', kind: 'bar' },
  { key: 'mult_report', name: 'Closed / open, multiple (report)', color: '#fb7185', kind: 'line', dashed: false },
  { key: 'mult_calc', name: `Closed / open, multiple (${STAGE_LABEL[stage]})`, color: '#e879f9', kind: 'line', dashed: true },
];

const spreadOf = (closed, open) => (closed == null || open == null ? null : closed - open);
const multOf = (closed, open) => (closed == null || open == null || !(open > 0) || !Number.isFinite(closed / open) ? null : closed / open);
const fmtSpread = (v) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}$${Math.abs(v).toFixed(3)} / 1M`);
const fmtMult = (v) => (v == null ? '—' : `${Number(v).toFixed(1)}×`);

export function ocpSpreadRows(rows, stage) {
  return (rows || []).map(r => ({
    week: r.week,
    days: r.days,
    spread_report: spreadOf(r.closed, r.open),
    spread_calc: spreadOf(r[`${stage}_closed`], r[`${stage}_open`]),
    mult_report: multOf(r.closed, r.open),
    mult_calc: multOf(r[`${stage}_closed`], r[`${stage}_open`]),
  }));
}

function SpreadTooltip({ active, payload, label, hidden, series }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div style={{ background: '#0f172a', border: '1px solid #475569', color: '#e2e8f0', padding: '6px 10px', fontSize: 12 }}>
      <div style={{ marginBottom: 3 }}>
        Week of {label}{row.days != null && row.days < 7 ? ` (${row.days} of 7 days, partial week)` : ''}
      </div>
      {series.filter(s => !hidden[s.key] && row[s.key] != null).map(s => (
        <div key={s.key} style={{ color: s.color }}>
          {s.kind === 'bar' ? '▮ ' : s.dashed ? '┄ ' : '— '}{s.name}: {s.kind === 'bar' ? fmtSpread(row[s.key]) : fmtMult(row[s.key])}
        </div>
      ))}
    </div>
  );
}

export default function OpenClosedPricingPanel({ data, lookback, onLookbackChange, customRange = null, onCustomRangeChange = () => {} }) {
  const [hidden, setHidden] = useState({});
  const [logScale, setLogScale] = useState(false);
  const [view, setView] = useState('absolute'); // 'absolute' | 'indexed'
  const [stage, setStage] = useState('cal');     // dashed series stage: cal | adj | calc
  const [showRaw, setShowRaw] = useState(false);
  const [spreadHidden, setSpreadHidden] = useState({});

  const merged = useMemo(() => ocpMergeWeeks(data), [data]);
  const calc = data?.calculated || null;
  const rows = useMemo(() => {
    if (lookback === 'custom') {
      // Custom range: keep weeks whose Monday start is on or after the start date and on or
      // before the end date. Weekly values are computed on the full series before this filter.
      const all = ocpFilterWeeks(merged, 'since2025', calc?.last_date);
      return filterWeeklyRange(all, customRange, 'week');
    }
    return ocpFilterWeeks(merged, lookback, calc?.last_date);
  }, [merged, lookback, calc, customRange]);
  const stats = useMemo(() => {
    const out = {};
    for (const st of ['calc', 'adj', 'cal']) for (const k of ['open', 'closed', 'overall']) out[`${st}_${k}`] = overlapStats(merged, k, `${st}_${k}`);
    return out;
  }, [merged]);

  // If the calculated series failed, fall back to raw keys gracefully.
  const effectiveStage = calc ? stage : 'calc';
  const series = useMemo(() => seriesFor(effectiveStage, showRaw), [effectiveStage, showRaw]);

  const indexed = view === 'indexed';
  const baseRow = merged.find(w => w.week === INDEX_BASE_WEEK);
  const indexRef = baseRow?.open ?? null;
  // Lower chart uses the absolute rows and the selected calculated stage only; it does not
  // depend on the upper chart's Absolute / Indexed view.
  const spreadSeries = useMemo(() => SPREAD_SERIES(effectiveStage), [effectiveStage]);
  const spreadRows = useMemo(() => ocpSpreadRows(rows, effectiveStage), [rows, effectiveStage]);

  const chartRows = useMemo(() => {
    if (!indexed || !indexRef) return rows;
    return rows.map(r => {
      const o = { ...r };
      for (const s of series) {
        o[`usd_${s.key}`] = r[s.key];
        o[s.key] = r[s.key] == null ? null : (100 * r[s.key]) / indexRef;
      }
      return o;
    });
  }, [rows, indexed, indexRef, series]);

  if (!data) return <div style={{ padding: 20 }}>Loading…</div>;
  if (data.error) return <div style={{ padding: 20 }}>Error: {data.error}</div>;

  const src = data.source || {};
  const reportWeeks = data.weeks || [];
  const repFirst = reportWeeks[0];
  const repLast = reportWeeks[reportWeeks.length - 1];
  const calcWeeks = calc?.weeks || [];
  const calcFirst = calcWeeks[0];
  const calcLastComplete = [...calcWeeks].reverse().find(w => w.complete) || null;
  const calcPartial = calcWeeks.length && !calcWeeks[calcWeeks.length - 1].complete ? calcWeeks[calcWeeks.length - 1] : null;
  const first = rows[0];
  const last = rows[rows.length - 1];
  const lookbackLabel = (OCP_LOOKBACKS.find(l => l.value === String(lookback)) || {}).label || lookback;
  const c = { padding: '4px 10px', borderBottom: '1px solid #334155' };
  const cov = calc?.coverage;
  const calib = calc?.calibration;
  const mix = calc?.mix;
  const seg = (active) => ({ padding: '6px 12px', border: 'none', cursor: 'pointer', background: active ? '#111' : '#fff', color: active ? '#fff' : '#111' });
  const fmtCorr = (v) => (v == null ? '—' : v.toFixed(2));
  const idxOf = (v) => (v == null || !indexRef ? null : (100 * v) / indexRef);
  const baseCalc = merged.find(w => w.week === INDEX_BASE_WEEK) || {};
  const calcStart = merged.find(w => w.week === calcFirst?.week) || {};

  return (
    <div data-testid="ocp-panel">
      <div style={{ display: 'flex', gap: 18, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <label>Lookback:&nbsp;
          <select value={lookback} onChange={e => onLookbackChange(e.target.value)} data-testid="ocp-lookback">
            {OCP_LOOKBACKS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            <option value="custom">Custom range</option>
          </select>
        </label>
        {lookback === 'custom' && (
          <CustomRangeInputs range={customRange || { start: '', end: '' }} onChange={onCustomRangeChange}
            min={merged.length ? merged[0].week : undefined} max={merged.length ? addDays(merged[merged.length - 1].week, 6) : undefined}
            idPrefix="custom-range-ocp" />
        )}
        <div data-testid="ocp-view" style={{ display: 'inline-flex', border: '1px solid #ccc', borderRadius: 6, overflow: 'hidden' }}>
          <button type="button" onClick={() => setView('absolute')} style={seg(view === 'absolute')}>Absolute ($ per 1M tokens)</button>
          <button type="button" onClick={() => setView('indexed')} style={seg(view === 'indexed')}>Indexed</button>
        </div>
        {calc && (
          <label>Calculated series:&nbsp;
            <select value={stage} onChange={e => setStage(e.target.value)} data-testid="ocp-stage">
              <option value="cal">Adjusted + calibrated (default)</option>
              <option value="adj">Adjusted for cache/mix, not calibrated</option>
              <option value="calc">Raw list price (75/25)</option>
            </select>
          </label>
        )}
        {calc && stage !== 'calc' && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={showRaw} onChange={e => setShowRaw(e.target.checked)} />
            Show raw list-price series
          </label>
        )}
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={logScale} onChange={e => setLogScale(e.target.checked)} />
          Log scale
        </label>
      </div>

      <h3 style={{ margin: '0 0 4px 0' }}>
        Price per 1M tokens: open-weight vs closed-weight models (weekly). Report blended price vs calculated estimate
        {indexed ? ', indexed' : ''}
      </h3>
      <p style={{ fontSize: 13, color: '#fbbf24', margin: '0 0 8px 0' }}>
        Solid lines: OpenRouter State of AI 2026 blended price = weekly spend / 1M paid tokens (effective blended rates).
        {' '}Dashed lines: our calculated series from rankings-daily tokens and current OpenRouter list prices
        {effectiveStage === 'cal' ? ', adjusted for the report\u2019s weekly cache share and input/output mix, then calibrated to the report\u2019s level' : effectiveStage === 'adj' ? ', adjusted for the report\u2019s weekly cache share and input/output mix (not calibrated)' : ' (raw 75/25 prompt/completion list price, a list-price ceiling)'}.
        {' '}No Ramp prices.
      </p>
      {indexed && indexRef && (
        <p data-testid="ocp-index-note" style={{ fontSize: 13, color: '#cbd5e1', margin: '0 0 8px 0' }}>
          Index: 100 = the report&apos;s open-weight blended price in the base week (week of {INDEX_BASE_WEEK}, the first report week), {fmtPrice(indexRef)} per 1M paid tokens.
          {' '}Every series, report and calculated, is divided by that same reference, so relative price levels are kept: in the base week the report&apos;s closed-weight price is {fmtIdx(idxOf(baseRow?.closed))} and overall is {fmtIdx(idxOf(baseRow?.overall))}.
        </p>
      )}
      {!calc && (
        <p style={{ fontSize: 13, color: '#fb7185' }}>
          Calculated series unavailable{data.calculated_error ? `: ${data.calculated_error}` : ''}. Showing the report series only.
        </p>
      )}

      {chartRows.length === 0 ? (
        <div style={{ padding: 20 }}>No data in this lookback.</div>
      ) : (
        <ResponsiveContainer width="100%" height={520}>
          <LineChart data={chartRows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
            <CartesianGrid stroke="#334155" strokeDasharray="3 3" />
            <XAxis dataKey="week" minTickGap={30} angle={-35} textAnchor="end" height={60} tick={axisTick} stroke="#94a3b8" />
            <YAxis
              scale={logScale ? 'log' : 'linear'}
              domain={logScale ? ['auto', 'auto'] : [0, 'auto']}
              tickFormatter={(v) => (indexed ? Number(v).toFixed(0) : `$${Number(v).toFixed(2)}`)}
              tick={axisTick} stroke="#94a3b8" width={70}
              label={{ value: indexed ? `Index (100 = report open-weight, week of ${INDEX_BASE_WEEK})` : 'USD per 1M tokens', angle: -90, position: 'insideLeft', fill: '#cbd5e1', style: { textAnchor: 'middle' } }}
            />
            {repLast && rows.some(w => w.week === repLast.week) && (
              <ReferenceLine x={repLast.week} stroke="#94a3b8" strokeDasharray="2 4"
                label={{ value: 'report ends', position: 'insideTopRight', fill: '#94a3b8', fontSize: 11 }} />
            )}
            <Tooltip content={<OcpTooltip hidden={hidden} series={series} indexed={indexed} indexRef={indexRef} />} />
            <Legend
              onClick={(e) => { const k = e?.dataKey; if (k != null) setHidden(h => ({ ...h, [k]: !h[k] })); }}
              formatter={(value, entry) => {
                const k = entry?.dataKey;
                return hidden[k] ? <span style={{ color: '#aaa', opacity: 0.55 }}>{value}</span> : <span style={{ color: '#cbd5e1' }}>{value}</span>;
              }}
              wrapperStyle={{ cursor: 'pointer' }}
            />
            {series.map(s => (
              <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={s.thin ? 1.5 : 2.5}
                strokeDasharray={s.dashed ? (s.thin ? '2 4' : '7 5') : undefined}
                strokeOpacity={s.thin ? 0.7 : 1}
                dot={s.dashed ? false : { r: 2, strokeWidth: 0, fill: s.color }}
                connectNulls={false} isAnimationActive={false} hide={!!hidden[s.key]} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}

      {spreadRows.length > 0 && (
        <div data-testid="ocp-spread" style={{ marginTop: 28 }}>
          <h3 style={{ margin: '0 0 4px 0' }}>
            Closed-weight vs open-weight price gap: dollar difference (bars) and multiple (lines), weekly
          </h3>
          <p style={{ fontSize: 13, color: '#fbbf24', margin: '0 0 8px 0' }}>
            Bars (left axis): closed-weight minus open-weight price per 1M tokens; positive means closed is more expensive.
            {' '}Lines (right axis): closed-weight price / open-weight price, as a multiple.
            {' '}Report = sky-blue bars and solid line; calculated ({STAGE_LABEL[effectiveStage]}) = amber bars and dashed line.
            {' '}Always shown in absolute dollars and multiples, regardless of the Absolute / Indexed toggle above.
          </p>
          <ResponsiveContainer width="100%" height={440}>
            <ComposedChart data={spreadRows} barGap={0} barCategoryGap="4%" margin={{ top: 10, right: 20, left: 10, bottom: 60 }}>
              <CartesianGrid stroke="#334155" strokeDasharray="3 3" />
              <XAxis dataKey="week" minTickGap={30} angle={-35} textAnchor="end" height={60} tick={axisTick} stroke="#94a3b8" />
              <YAxis yAxisId="usd" tickFormatter={(v) => `${v < 0 ? '−' : ''}$${Math.abs(Number(v)).toFixed(2)}`} tick={axisTick} stroke="#94a3b8" width={70}
                label={{ value: 'Closed − open (USD per 1M tokens)', angle: -90, position: 'insideLeft', fill: '#cbd5e1', style: { textAnchor: 'middle' } }} />
              <YAxis yAxisId="mult" orientation="right" tickFormatter={(v) => `${Number(v).toFixed(1)}×`} tick={axisTick} stroke="#94a3b8" width={64}
                domain={[0, 'auto']}
                label={{ value: 'Closed / open (×)', angle: 90, position: 'insideRight', fill: '#cbd5e1', style: { textAnchor: 'middle' } }} />
              <ReferenceLine yAxisId="usd" y={0} stroke="#94a3b8" strokeWidth={1} />
              {repLast && spreadRows.some(w => w.week === repLast.week) && (
                <ReferenceLine yAxisId="usd" x={repLast.week} stroke="#94a3b8" strokeDasharray="2 4"
                  label={{ value: 'report ends', position: 'insideTopRight', fill: '#94a3b8', fontSize: 11 }} />
              )}
              <Tooltip content={<SpreadTooltip hidden={spreadHidden} series={spreadSeries} />} />
              <Legend
                onClick={(e) => { const k = e?.dataKey; if (k != null) setSpreadHidden(h => ({ ...h, [k]: !h[k] })); }}
                formatter={(value, entry) => {
                  const k = entry?.dataKey;
                  return spreadHidden[k] ? <span style={{ color: '#aaa', opacity: 0.55 }}>{value}</span> : <span style={{ color: '#cbd5e1' }}>{value}</span>;
                }}
                wrapperStyle={{ cursor: 'pointer' }}
              />
              {spreadSeries.filter(s => s.kind === 'bar').map(s => (
                <Bar key={s.key} yAxisId="usd" dataKey={s.key} name={s.name}
                  fill={s.color} fillOpacity={0.85}
                  isAnimationActive={false} hide={!!spreadHidden[s.key]} />
              ))}
              {spreadSeries.filter(s => s.kind === 'line').map(s => (
                <Line key={s.key} yAxisId="mult" type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={4}
                  strokeDasharray={s.dashed ? '7 5' : undefined}
                  dot={false} activeDot={{ r: 3 }} label={false}
                  connectNulls={false} isAnimationActive={false} hide={!!spreadHidden[s.key]} />
              ))}
            </ComposedChart>
          </ResponsiveContainer>
          <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 6, lineHeight: 1.5 }}>
            Each bar or line uses the same week&apos;s closed-weight and open-weight prices from the chart above, for the report series and for the calculated series selected in &quot;Calculated series&quot;.
            {' '}Weeks where either price is missing, or the open-weight price is zero, are left blank. Follows the Lookback selector. Click a legend item to hide or show that series.
          </p>
        </div>
      )}

      {calc && (
        <>
          <table data-testid="ocp-table" style={{ borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0', marginTop: 12 }}>
            <thead>
              <tr>
                <th style={{ ...c, textAlign: 'left', whiteSpace: 'nowrap' }}>Series</th>
                {['Raw list price', 'Adjusted for cache/mix', 'Adjusted + calibrated'].map(h => (
                  <th key={h} colSpan={3} style={{ ...c, textAlign: 'center', whiteSpace: 'nowrap', borderLeft: '1px solid #334155' }}>{h}</th>
                ))}
              </tr>
              <tr>
                <th style={{ ...c, textAlign: 'left' }} />
                {['calc', 'adj', 'cal'].map(st => ['Avg |calc / report − 1|', 'Correlation (levels)', 'Correlation (week-to-week change)'].map((h, i) => (
                  <th key={`${st}-${h}`} style={{ ...c, textAlign: 'right', fontWeight: 500, borderLeft: i === 0 ? '1px solid #334155' : undefined }}>{h}</th>
                )))}
              </tr>
            </thead>
            <tbody>
              {[['open', 'Open-weight', '#34d399'], ['closed', 'Closed-weight', '#f472b6'], ['overall', 'Overall', '#fbbf24']].map(([k, name, color]) => (
                <tr key={k}>
                  <td style={{ ...c, color }}>{name}</td>
                  {['calc', 'adj', 'cal'].map(st => {
                    const s = stats[`${st}_${k}`];
                    return [
                      <td key={`${st}-m`} style={{ ...c, textAlign: 'right', borderLeft: '1px solid #334155' }}>{s ? `${(s.mape * 100).toFixed(0)}%` : '—'}</td>,
                      <td key={`${st}-c`} style={{ ...c, textAlign: 'right' }}>{s ? fmtCorr(s.corr) : '—'}</td>,
                      <td key={`${st}-d`} style={{ ...c, textAlign: 'right' }}>{s ? fmtCorr(s.corr_change) : '—'}</td>,
                    ];
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {stats.cal_open && (
            <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 6 }}>
              Overlap with the report: {stats.cal_open.weeks} weeks, week of {stats.cal_open.first} to week of {stats.cal_open.last}.
              {' '}&quot;Avg |calc / report − 1|&quot; is the average absolute percentage difference from the report.
              {calib && <> Calibration constants (adjusted × constant): open {calib.open?.toFixed(3)}, closed {calib.closed?.toFixed(3)}, overall {calib.overall?.toFixed(3)}.</>}
            </p>
          )}

          <table data-testid="ocp-values" style={{ borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0', marginTop: 12 }}>
            <thead>
              <tr>
                {['Series',
                  repFirst ? `Report, week of ${repFirst.week}` : 'Report start',
                  repLast ? `Report, week of ${repLast.week}` : 'Report end',
                  'Report change',
                  calcFirst ? `Calculated, week of ${calcFirst.week}` : 'Calculated start',
                  calcLastComplete ? `Calculated, week of ${calcLastComplete.week}` : 'Calculated latest',
                  `Index, week of ${INDEX_BASE_WEEK}: report / calculated`].map((h, i) => (
                    <th key={h} style={{ ...c, textAlign: i === 0 ? 'left' : 'right', whiteSpace: 'nowrap' }}>{h}</th>
                  ))}
              </tr>
            </thead>
            <tbody>
              {[['open', 'Open-weight', '#34d399'], ['closed', 'Closed-weight', '#f472b6'], ['overall', 'Overall', '#fbbf24']].map(([k, name, color]) => (
                <tr key={k}>
                  <td style={{ ...c, color }}>{name}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{fmtPrice(repFirst?.[k])}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{fmtPrice(repLast?.[k])}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{fmtPct(repFirst?.[k] ? repLast[k] / repFirst[k] - 1 : null)}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{fmtPrice(calcStart[`cal_${k}`])}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{fmtPrice(calcLastComplete?.[`cal_${k}`])}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{fmtIdx(idxOf(baseRow?.[k]))} / {fmtIdx(idxOf(baseCalc[`cal_${k}`]))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 10, lineHeight: 1.5 }}>
        Report source: {src.publisher} {src.report} ({src.author}), {src.figure}: &quot;{src.figure_title}&quot;, &quot;{src.view}&quot; view.{' '}
        <a href={src.figure_url} target="_blank" rel="noreferrer" style={{ color: '#7dd3fc' }}>{src.figure_url}</a>.
        {' '}Chart data: <a href={src.json_url} target="_blank" rel="noreferrer" style={{ color: '#7dd3fc' }}>{src.json_url}</a>.
        {' '}Fixed snapshot stored in the dashboard repo (data/openrouter-state-of-ai/); report weeks of {repFirst?.week} to {repLast?.week}, data through {src.data_through}. If OpenRouter publishes a new report, that snapshot can be updated.
        {' '}<br />
        Calculated series: {calc ? `weeks of ${calcFirst?.week} to ${calcWeeks[calcWeeks.length - 1]?.week} (rankings-daily ${calc.first_date} to ${calc.last_date})` : 'unavailable'}, refreshed on page load from OpenRouter with a 1-hour cache.
        {' '}Step 1, raw list price: each model&apos;s tokens priced at today&apos;s list price (median across its hosting endpoints, Models API fallback; 75% prompt / 25% completion), token-weighted within each group.
        {' '}Step 2, adjusted: each model is priced with the report&apos;s weekly traffic mix instead: price = (1 − output share) × ((1 − cache share) × prompt price + cache share × cached-input price) + output share × completion price.
        {' '}The cache share is the token-weighted average of the cached share of prompt tokens for agentic, mixed and human keys (report Figs. III.1 and III.5), and the output share comes from paid input tokens per output token (Fig. V.5).
        {mix && <> The mix data covers the weeks of {mix.first_week} to {mix.last_week}; earlier weeks use the first week&apos;s mix, and weeks after the report (from the week of {addDays(mix.last_week, 7)} on) carry the last week&apos;s mix forward unchanged.</>}
        {' '}Models without a cached-input price use prompt price / 8 (the report says uncached input costs nearly 8× cached input).
        {calib && <> Step 3, calibrated: the adjusted series × one constant per series (open {calib.open?.toFixed(3)}, closed {calib.closed?.toFixed(3)}, overall {calib.overall?.toFixed(3)}), each the geometric mean of report / adjusted over the overlapping report weeks. The calibrated series is fitted to the report&apos;s level, so it is not an independent estimate; the same constant is applied to every week, including weeks after the report ends.</>}
        {' '}<br />
        Limits: today&apos;s list prices are applied to past usage, and list prices rose or fell over time. rankings-daily lists only the top 50 named models per day and counts all tokens, while the report counts paid usage only (excluding free models, BYOK, resellers, internal and banned accounts, and stealth models). The cache share and mix are platform-wide, not per model or per open/closed group. Models that have since been retired drop out of the Models API and are often unpriced.
        {cov && (
          <>
            {' '}Priced share of classified tokens over the calculated window: open-weight {fmtShare(cov.open.priced_share)}, closed-weight {fmtShare(cov.closed.priced_share)}, overall {fmtShare(cov.priced_share_of_included)}.
            {' '}Excluded, as on Open-Weight Share: stealth/cloaked models, the aggregate &quot;other&quot; row, and models that cannot be classified; unpriced models are left out of the price rather than counted at $0.
          </>
        )}
        {calcPartial && (
          <>
            {' '}The latest calculated week (week of {calcPartial.week}) is incomplete ({calcPartial.days} of 7 days, through {calc.last_date}); it is plotted but the tables use the latest complete week.
          </>
        )}
        {' '}<br />
        Lookback &quot;{lookbackLabel}&quot; shows {rows.length} week{rows.length === 1 ? '' : 's'}
        {first && last ? ` (week of ${first.week} to week of ${last.week})` : ''}. The report series starts at the week of {repFirst?.week}; earlier weeks show the calculated series only.
        {' '}Weekly points are labeled by the Monday that starts the week. Click a legend item to hide or show that line.
      </p>
    </div>
  );
}
