'use client';

import { useMemo, useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine,
} from 'recharts';

// OpenRouter "Open vs Closed Pricing" tab.
// - Report baseline (solid lines): OpenRouter State of AI 2026, Fig. V.1 "Open / Closed" view,
//   weekly blended price = weekly spend / 1M paid tokens (effective). Committed snapshot.
// - Calculated series (dashed lines, matching colors): rankings-daily tokens x current
//   OpenRouter list prices (75/25 prompt/completion), token-weighted per Monday week,
//   from Jan 2025 onward and refreshed with the 1-hour cache. See /api/open-closed-pricing.

export const OCP_LOOKBACKS = [
  { value: 'since2025', label: 'Since Jan 1 2025' },
  { value: '90', label: '90 days' },
  { value: '180', label: '180 days' },
  { value: '365', label: '365 days' },
];

const SERIES = [
  { key: 'open', name: 'Open-weight (report)', color: '#34d399', dashed: false, unit: '1M paid tokens' },
  { key: 'calc_open', name: 'Open-weight (calculated, list price)', color: '#34d399', dashed: true, unit: '1M tokens' },
  { key: 'closed', name: 'Closed-weight (report)', color: '#f472b6', dashed: false, unit: '1M paid tokens' },
  { key: 'calc_closed', name: 'Closed-weight (calculated, list price)', color: '#f472b6', dashed: true, unit: '1M tokens' },
  { key: 'overall', name: 'Overall (report)', color: '#fbbf24', dashed: false, unit: '1M paid tokens' },
  { key: 'calc_overall', name: 'Overall (calculated, list price)', color: '#fbbf24', dashed: true, unit: '1M tokens' },
];

const axisTick = { fill: '#cbd5e1', fontSize: 12 };
const fmtPrice = (v) => (v == null ? '—' : `$${Number(v).toFixed(3)}`);
const fmtPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(0)}%`);
const fmtShare = (v) => (v == null ? '—' : `${Number(v).toFixed(1)}%`);

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Merge report and calculated weeks into one Monday-week timeline.
export function ocpMergeWeeks(data) {
  const map = new Map();
  for (const w of data?.weeks || []) {
    map.set(w.week, { week: w.week, open: w.open, closed: w.closed, overall: w.overall });
  }
  for (const w of data?.calculated?.weeks || []) {
    const row = map.get(w.week) || { week: w.week, open: null, closed: null, overall: null };
    Object.assign(row, {
      calc_open: w.calc_open, calc_closed: w.calc_closed, calc_overall: w.calc_overall,
      days: w.days, complete: w.complete,
      priced_share_open: w.priced_share_open, priced_share_closed: w.priced_share_closed,
    });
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
  return ocpFilterWeeks(merged, lookback, data?.calculated?.last_date).map(w => ({
    week_start: w.week,
    report_open_weight_usd_per_1m_paid_tokens: w.open ?? '',
    report_closed_weight_usd_per_1m_paid_tokens: w.closed ?? '',
    report_overall_usd_per_1m_paid_tokens: w.overall ?? '',
    calc_open_weight_list_usd_per_1m_tokens: w.calc_open ?? '',
    calc_closed_weight_list_usd_per_1m_tokens: w.calc_closed ?? '',
    calc_overall_list_usd_per_1m_tokens: w.calc_overall ?? '',
    calc_days_in_week: w.days ?? '',
    calc_priced_share_open_pct: w.priced_share_open ?? '',
    calc_priced_share_closed_pct: w.priced_share_closed ?? '',
  }));
}

// Overlap comparison: weeks where both the report and the calculated value exist.
function overlapStats(merged, repKey, calcKey) {
  const rows = merged.filter(w => w[repKey] != null && w[calcKey] != null && w[repKey] > 0);
  if (!rows.length) return null;
  const abs = rows.map(w => Math.abs(w[calcKey] / w[repKey] - 1));
  const signed = rows.map(w => w[calcKey] / w[repKey] - 1);
  const ratio = rows.map(w => w[calcKey] / w[repKey]);
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return {
    weeks: rows.length,
    first: rows[0].week,
    last: rows[rows.length - 1].week,
    mape: mean(abs),
    bias: mean(signed),
    mean_ratio: mean(ratio),
  };
}

function OcpTooltip({ active, payload, label, hidden }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div style={{ background: '#0f172a', border: '1px solid #475569', color: '#e2e8f0', padding: '6px 10px', fontSize: 12 }}>
      <div style={{ marginBottom: 3 }}>
        Week of {label}{row.days != null && row.days < 7 ? ` (${row.days} of 7 days)` : ''}
      </div>
      {SERIES.filter(s => !hidden[s.key] && row[s.key] != null).map(s => (
        <div key={s.key} style={{ color: s.color }}>
          {s.dashed ? '┄ ' : '— '}{s.name}: {fmtPrice(row[s.key])} / {s.unit}
        </div>
      ))}
      {row.priced_share_open != null && (
        <div style={{ color: '#94a3b8', marginTop: 3 }}>
          Priced tokens: open {fmtShare(row.priced_share_open)}, closed {fmtShare(row.priced_share_closed)}
        </div>
      )}
    </div>
  );
}

export default function OpenClosedPricingPanel({ data, lookback, onLookbackChange }) {
  const [hidden, setHidden] = useState({});
  const [logScale, setLogScale] = useState(false);

  const merged = useMemo(() => ocpMergeWeeks(data), [data]);
  const calc = data?.calculated || null;
  const rows = useMemo(() => ocpFilterWeeks(merged, lookback, calc?.last_date), [merged, lookback, calc]);
  const stats = useMemo(() => ({
    open: overlapStats(merged, 'open', 'calc_open'),
    closed: overlapStats(merged, 'closed', 'calc_closed'),
    overall: overlapStats(merged, 'overall', 'calc_overall'),
  }), [merged]);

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

  return (
    <div data-testid="ocp-panel">
      <div style={{ display: 'flex', gap: 18, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <label>Lookback:&nbsp;
          <select value={lookback} onChange={e => onLookbackChange(e.target.value)} data-testid="ocp-lookback">
            {OCP_LOOKBACKS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={logScale} onChange={e => setLogScale(e.target.checked)} />
          Log scale
        </label>
      </div>

      <h3 style={{ margin: '0 0 4px 0' }}>
        Price per 1M tokens: open-weight vs closed-weight models (weekly). Report blended price vs calculated list-price estimate
      </h3>
      <p style={{ fontSize: 13, color: '#fbbf24', margin: '0 0 8px 0' }}>
        Solid lines: OpenRouter State of AI 2026 blended price = weekly spend / 1M paid tokens (effective blended rates).
        {' '}Dashed lines: our calculated token-weighted list price (rankings-daily tokens x current OpenRouter list prices, 75/25 prompt/completion), a list-price ceiling. No Ramp prices.
      </p>
      {!calc && (
        <p style={{ fontSize: 13, color: '#fb7185' }}>
          Calculated series unavailable{data.calculated_error ? `: ${data.calculated_error}` : ''}. Showing the report series only.
        </p>
      )}

      {rows.length === 0 ? (
        <div style={{ padding: 20 }}>No data in this lookback.</div>
      ) : (
        <ResponsiveContainer width="100%" height={520}>
          <LineChart data={rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
            <CartesianGrid stroke="#334155" strokeDasharray="3 3" />
            <XAxis dataKey="week" minTickGap={30} angle={-35} textAnchor="end" height={60} tick={axisTick} stroke="#94a3b8" />
            <YAxis
              scale={logScale ? 'log' : 'linear'}
              domain={logScale ? ['auto', 'auto'] : [0, 'auto']}
              tickFormatter={(v) => `$${Number(v).toFixed(2)}`}
              tick={axisTick} stroke="#94a3b8" width={70}
              label={{ value: 'USD per 1M tokens', angle: -90, position: 'insideLeft', fill: '#cbd5e1', style: { textAnchor: 'middle' } }}
            />
            {repLast && rows.some(w => w.week === repLast.week) && (
              <ReferenceLine x={repLast.week} stroke="#94a3b8" strokeDasharray="2 4"
                label={{ value: 'report ends', position: 'insideTopRight', fill: '#94a3b8', fontSize: 11 }} />
            )}
            <Tooltip content={<OcpTooltip hidden={hidden} />} />
            <Legend
              onClick={(e) => { const k = e?.dataKey; if (k != null) setHidden(h => ({ ...h, [k]: !h[k] })); }}
              formatter={(value, entry) => {
                const k = entry?.dataKey;
                return hidden[k] ? <span style={{ color: '#aaa', opacity: 0.55 }}>{value}</span> : <span style={{ color: '#cbd5e1' }}>{value}</span>;
              }}
              wrapperStyle={{ cursor: 'pointer' }}
            />
            {SERIES.map(s => (
              <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2.5}
                strokeDasharray={s.dashed ? '7 5' : undefined}
                dot={s.dashed ? false : { r: 2, strokeWidth: 0, fill: s.color }}
                connectNulls={false} isAnimationActive={false} hide={!!hidden[s.key]} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}

      <table data-testid="ocp-table" style={{ borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0', marginTop: 12 }}>
        <thead>
          <tr>
            {['Series',
              repFirst ? `Report, week of ${repFirst.week}` : 'Report start',
              repLast ? `Report, week of ${repLast.week}` : 'Report end',
              'Report change',
              calcLastComplete ? `Calculated, week of ${calcLastComplete.week}` : 'Calculated latest',
              'Avg |calc / report − 1| (overlap)',
              'Avg calc / report (overlap)'].map((h, i) => (
                <th key={h} style={{ padding: '4px 10px', borderBottom: '1px solid #334155', textAlign: i === 0 ? 'left' : 'right', whiteSpace: 'nowrap' }}>{h}</th>
              ))}
          </tr>
        </thead>
        <tbody>
          {[['open', 'Open-weight', '#34d399'], ['closed', 'Closed-weight', '#f472b6'], ['overall', 'Overall', '#fbbf24']].map(([k, name, color]) => {
            const st = stats[k];
            return (
              <tr key={k}>
                <td style={{ ...c, color }}>{name}</td>
                <td style={{ ...c, textAlign: 'right' }}>{fmtPrice(repFirst?.[k])}</td>
                <td style={{ ...c, textAlign: 'right' }}>{fmtPrice(repLast?.[k])}</td>
                <td style={{ ...c, textAlign: 'right' }}>{fmtPct(repFirst?.[k] ? repLast[k] / repFirst[k] - 1 : null)}</td>
                <td style={{ ...c, textAlign: 'right' }}>{fmtPrice(calcLastComplete?.[`calc_${k}`])}</td>
                <td style={{ ...c, textAlign: 'right' }}>{st ? `${(st.mape * 100).toFixed(0)}%` : '—'}</td>
                <td style={{ ...c, textAlign: 'right' }}>{st ? `${st.mean_ratio.toFixed(1)}×` : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {stats.open && (
        <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 6 }}>
          Overlap: {stats.open.weeks} weeks, week of {stats.open.first} to week of {stats.open.last}.
          {' '}&quot;Avg |calc / report − 1|&quot; is the average absolute percentage difference between the calculated and report values.
        </p>
      )}

      <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 10, lineHeight: 1.5 }}>
        Report source: {src.publisher} {src.report} ({src.author}), {src.figure}: &quot;{src.figure_title}&quot;, &quot;{src.view}&quot; view.{' '}
        <a href={src.figure_url} target="_blank" rel="noreferrer" style={{ color: '#7dd3fc' }}>{src.figure_url}</a>.
        {' '}Chart data: <a href={src.json_url} target="_blank" rel="noreferrer" style={{ color: '#7dd3fc' }}>{src.json_url}</a>.
        {' '}Fixed snapshot stored in the dashboard repo (data/openrouter-state-of-ai/); report weeks of {repFirst?.week} to {repLast?.week}, data through {src.data_through}. If OpenRouter publishes a new report, that snapshot can be updated.
        {' '}<br />
        Calculated series: {calc ? `weeks of ${calcFirst?.week} to ${calcWeeks[calcWeeks.length - 1]?.week} (rankings-daily ${calc.first_date} to ${calc.last_date})` : 'unavailable'}, refreshed on page load from OpenRouter with a 1-hour cache.
        {' '}Each model&apos;s tokens are priced at today&apos;s list price (median across its hosting endpoints, falling back to the Models API; 75% prompt / 25% completion), so past weeks use current prices, not the prices in effect then.
        {' '}The report measures effective spend, which reflects prompt-cache discounts, free usage and provider discounts, so the calculated list-price lines sit well above the report lines; compare their shapes (log scale helps) rather than their levels.
        {' '}rankings-daily lists only the top 50 named models per day, covers all tokens rather than paid tokens only, and models that have since been retired drop out of the Models API and are often unpriced.
        {cov && (
          <>
            {' '}Priced share of classified tokens over the calculated window: open-weight {fmtShare(cov.open.priced_share)}, closed-weight {fmtShare(cov.closed.priced_share)}, overall {fmtShare(cov.priced_share_of_included)}.
            {' '}Excluded, as on Open-Weight Share: stealth/cloaked models, the aggregate &quot;other&quot; row, and models that cannot be classified; unpriced models are left out of the price rather than counted at $0.
          </>
        )}
        {calcPartial && (
          <>
            {' '}The latest calculated week (week of {calcPartial.week}) is incomplete ({calcPartial.days} of 7 days, through {calc.last_date}); it is plotted but the table uses the latest complete week.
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
