'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';

// OpenRouter "Open vs Closed Pricing" tab: weekly blended price per 1M paid tokens for
// open-weight vs closed-weight models, from OpenRouter's State of AI 2026, Fig. V.1
// ("Open / Closed" view). Data is a committed snapshot (data/openrouter-state-of-ai/).

export const OCP_LOOKBACKS = [
  { value: 'since2025', label: 'Since Jan 1 2025' },
  { value: '90', label: '90 days' },
  { value: '180', label: '180 days' },
  { value: '365', label: '365 days' },
];

const SERIES = [
  { key: 'open', name: 'Open-weight', color: '#34d399' },
  { key: 'closed', name: 'Closed-weight', color: '#f472b6' },
  { key: 'overall', name: 'Overall blended price', color: '#fbbf24' },
];

const axisTick = { fill: '#cbd5e1', fontSize: 12 };
const fmtPrice = (v) => (v == null ? '—' : `$${Number(v).toFixed(3)}`);
const fmtPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(0)}%`);

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Weeks shown for a lookback. N days counts back from the end of the last reported week
// (week start + 6 days); a week is kept if any of its days fall in that window.
export function ocpFilterWeeks(weeks, lookback) {
  if (!weeks || !weeks.length) return [];
  if (lookback === 'since2025') return weeks.filter(w => w.week >= '2025-01-01');
  const n = parseInt(lookback, 10) || 365;
  const lastEnd = addDays(weeks[weeks.length - 1].week, 6);
  const cutoff = addDays(lastEnd, -(n - 1));
  return weeks.filter(w => addDays(w.week, 6) >= cutoff);
}

export function ocpCsvRows(data, lookback) {
  return ocpFilterWeeks(data?.weeks || [], lookback).map(w => ({
    week_start: w.week,
    open_weight_usd_per_1m_paid_tokens: w.open,
    closed_weight_usd_per_1m_paid_tokens: w.closed,
    overall_usd_per_1m_paid_tokens: w.overall,
  }));
}

function OcpTooltip({ active, payload, label, hidden }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div style={{ background: '#0f172a', border: '1px solid #475569', color: '#e2e8f0', padding: '6px 10px', fontSize: 12 }}>
      <div style={{ marginBottom: 3 }}>Week of {label}</div>
      {SERIES.filter(s => !hidden[s.key]).map(s => (
        <div key={s.key} style={{ color: s.color }}>
          {s.name}: {fmtPrice(row[s.key])} / 1M paid tokens
        </div>
      ))}
    </div>
  );
}

export default function OpenClosedPricingPanel({ data, lookback, onLookbackChange, onVisibleChange }) {
  const [hidden, setHidden] = useState({});
  const [logScale, setLogScale] = useState(false);

  const weeks = data?.weeks || [];
  const rows = useMemo(() => ocpFilterWeeks(weeks, lookback), [weeks, lookback]);
  useEffect(() => { if (onVisibleChange) onVisibleChange(lookback); }, [lookback]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <div style={{ padding: 20 }}>Loading…</div>;
  if (data.error) return <div style={{ padding: 20 }}>Error: {data.error}</div>;

  const src = data.source || {};
  const first = rows[0];
  const last = rows[rows.length - 1];
  const dataFirst = weeks[0]?.week;
  const dataLast = weeks[weeks.length - 1]?.week;
  const lookbackLabel = (OCP_LOOKBACKS.find(l => l.value === String(lookback)) || {}).label || lookback;
  const c = { padding: '4px 10px', borderBottom: '1px solid #334155' };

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
        Blended price per 1M paid tokens: open-weight vs closed-weight models (weekly)
      </h3>
      <p style={{ fontSize: 13, color: '#fbbf24', margin: '0 0 8px 0' }}>
        Blended price = weekly spend / 1M paid tokens (USD per 1M paid tokens), as published by OpenRouter.
        Effective blended rates, not list prices. No Ramp prices.
      </p>

      {rows.length === 0 ? (
        <div style={{ padding: 20 }}>No report data in this lookback.</div>
      ) : (
        <ResponsiveContainer width="100%" height={500}>
          <LineChart data={rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
            <CartesianGrid stroke="#334155" strokeDasharray="3 3" />
            <XAxis dataKey="week" minTickGap={30} angle={-35} textAnchor="end" height={60} tick={axisTick} stroke="#94a3b8" />
            <YAxis
              scale={logScale ? 'log' : 'linear'}
              domain={logScale ? ['auto', 'auto'] : [0, 'auto']}
              allowDataOverflow={false}
              tickFormatter={(v) => `$${Number(v).toFixed(2)}`}
              tick={axisTick} stroke="#94a3b8" width={70}
              label={{ value: 'USD per 1M paid tokens', angle: -90, position: 'insideLeft', fill: '#cbd5e1', style: { textAnchor: 'middle' } }}
            />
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
                dot={{ r: 2, strokeWidth: 0, fill: s.color }} isAnimationActive={false} hide={!!hidden[s.key]} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}

      {first && last && (
        <table style={{ borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0', marginTop: 12 }}>
          <thead>
            <tr>
              {['Series', `Week of ${first.week}`, `Week of ${last.week}`, 'Change'].map((h, i) => (
                <th key={h} style={{ padding: '4px 10px', borderBottom: '1px solid #334155', textAlign: i === 0 ? 'left' : 'right' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SERIES.map(s => (
              <tr key={s.key}>
                <td style={{ ...c, color: s.color }}>{s.name}</td>
                <td style={{ ...c, textAlign: 'right' }}>{fmtPrice(first[s.key])}</td>
                <td style={{ ...c, textAlign: 'right' }}>{fmtPrice(last[s.key])}</td>
                <td style={{ ...c, textAlign: 'right' }}>{fmtPct(first[s.key] ? last[s.key] / first[s.key] - 1 : null)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 10, lineHeight: 1.5 }}>
        Source: {src.publisher} {src.report} ({src.author}), {src.figure}: &quot;{src.figure_title}&quot;, &quot;{src.view}&quot; view.{' '}
        <a href={src.figure_url} target="_blank" rel="noreferrer" style={{ color: '#7dd3fc' }}>{src.figure_url}</a>.
        {' '}Chart data: <a href={src.json_url} target="_blank" rel="noreferrer" style={{ color: '#7dd3fc' }}>{src.json_url}</a>.
        {' '}Report data through {src.data_through}. Weekly points are labeled by the Monday that starts the week.
        {' '}<br />
        Coverage: the report publishes this series only for the weeks of {dataFirst} through {dataLast}, so there is no 2025 history here.
        {' '}&quot;Since Jan 1 2025&quot; therefore starts at the week of {dataFirst}. Lookback &quot;{lookbackLabel}&quot; shows {rows.length} week{rows.length === 1 ? '' : 's'}
        {first && last ? ` (week of ${first.week} to week of ${last.week})` : ''}.
        {' '}This is a fixed snapshot of the published report stored in the dashboard repo, not a live feed.
        {' '}The overall line is the platform-wide blended price from the same figure; it falls faster than either group because traffic shifted toward cheaper open-weight models (Fig. V.4).
        {' '}Click a legend item to hide or show that line.
      </p>
    </div>
  );
}
