'use client';

import { useMemo, useState } from 'react';
import {
  ComposedChart, Line, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine,
} from 'recharts';

// AI Sentiment Index (sentimentindex.ai) section.
// Data: /api/sentiment, which serves the latest committed snapshot in
// data/sentiment/snapshots (complete days only, collected by
// /workspace/sentiment-collector/collect.py).

export const SENTIMENT_LOOKBACKS = [
  { key: '1m', label: '1 Month', days: 30, trailing: '7-day', daily: 7, weekly: 1, monthly: 1 },
  { key: '3m', label: '3 Months', days: 90, trailing: '7-day', daily: 7, weekly: 1, monthly: 1 },
  { key: '6m', label: '6 Months', days: 180, trailing: '4-week', daily: 28, weekly: 4, monthly: 1 },
  { key: '1y', label: '1 Year', days: 365, trailing: '4-week', daily: 28, weekly: 4, monthly: 1 },
  { key: 'all', label: 'All', days: null, trailing: '3-month', daily: 90, weekly: 13, monthly: 3 },
];

export const SENTIMENT_GRANULARITIES = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
];

const LINE_STROKE_WIDTH = 2.5;
const POS_COLOR = '#34d399';   // green
const NEG_COLOR = '#fb7185';   // rose
const INDEX_COLOR = '#f59e0b'; // amber
const TRAIL_COLOR = '#60a5fa'; // blue
const axisTick = { fill: '#cbd5e1', fontSize: 12 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
// Monday of the ISO week containing iso (same week buckets as sentimentindex.ai).
const mondayOf = (iso) => {
  const dow = new Date(iso + 'T12:00:00Z').getUTCDay();
  return addDays(iso, dow === 0 ? -6 : 1 - dow);
};
const fmtDay = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const fmtMonth = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const fmtScore = (v) => (v == null || !Number.isFinite(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(3));

function bucketize(daily, granularity) {
  if (granularity === 'daily') {
    return daily.map(r => ({ key: r.date, start: r.date, end: r.date, pos: r.pos, neg: r.neg, neu: r.neu, count: r.count, index: r.mean, days: 1 }));
  }
  const map = new Map();
  for (const r of daily) {
    const key = granularity === 'weekly' ? mondayOf(r.date) : r.date.slice(0, 7) + '-01';
    let b = map.get(key);
    if (!b) { b = { key, start: r.date, end: r.date, pos: 0, neg: 0, neu: 0, count: 0, weighted: 0, days: 0 }; map.set(key, b); }
    b.start = r.date < b.start ? r.date : b.start;
    b.end = r.date > b.end ? r.date : b.end;
    b.pos += r.pos; b.neg += r.neg; b.neu += r.neu; b.count += r.count;
    b.weighted += r.mean * r.count;
    b.days += 1;
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key)).map(b => ({
    ...b,
    index: b.count > 0 ? b.weighted / b.count : null,
  }));
}

// Trailing average of the bucket index over the last n buckets (fewer at the start
// of the series), computed on the full history before the lookback is applied.
function withTrailing(buckets, n) {
  return buckets.map((b, i) => {
    const win = buckets.slice(Math.max(0, i - n + 1), i + 1).map(x => x.index).filter(v => v != null && Number.isFinite(v));
    return { ...b, trailing: win.length ? win.reduce((s, v) => s + v, 0) / win.length : null, trailingBuckets: win.length };
  });
}

export function sentimentBuildView(daily, lookbackKey, granularity) {
  const lb = SENTIMENT_LOOKBACKS.find(l => l.key === lookbackKey) || SENTIMENT_LOOKBACKS[0];
  const rows = (daily || []).filter(r => r && typeof r.date === 'string').slice().sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) return { rows: [], lb, start: null, end: null, window: 0 };
  const end = rows[rows.length - 1].date;
  const start = lb.days == null ? rows[0].date : addDays(end, -(lb.days - 1));
  const window = lb[granularity] || 1;
  const all = withTrailing(bucketize(rows, granularity), window);
  // Keep buckets that overlap the lookback window.
  const view = all.filter(b => b.end >= start && b.start <= end).map(b => ({
    ...b,
    label: granularity === 'monthly' ? fmtMonth(b.key) : (end.slice(0, 4) !== (start < rows[0].date ? rows[0].date : start).slice(0, 4) ? fmtDay(b.key) : fmtDay(b.key).replace(/, \d{4}$/, '')),
    partial: b.start < start || (granularity !== 'daily' && b.end === end && (
      granularity === 'weekly' ? end < addDays(b.key, 6) : end < addDays(addDays(b.key.slice(0, 8) + '01', 32).slice(0, 8) + '01', -1))),
  }));
  return { rows: view, lb, start: start < rows[0].date ? rows[0].date : start, end, window, firstDate: rows[0].date };
}

function SentimentTooltip({ active, payload, granularity }) {
  if (!active || !payload || !payload.length) return null;
  const r = payload[0].payload;
  const period = granularity === 'daily' ? fmtDay(r.key)
    : granularity === 'weekly' ? `Week of ${fmtDay(r.key)}`
      : fmtMonth(r.key);
  return (
    <div style={{ background: '#fff', color: '#111', border: '1px solid #ccc', padding: '6px 10px', fontSize: 12 }}>
      <div style={{ fontWeight: 600 }}>{period}{r.partial ? ' (partial)' : ''}</div>
      {granularity !== 'daily' && <div style={{ color: '#555' }}>{fmtDay(r.start)} – {fmtDay(r.end)} · {r.days} days</div>}
      <div>Sentiment index: <b>{fmtScore(r.index)}</b></div>
      {r.trailing !== undefined && <div>Trailing average: <b>{fmtScore(r.trailing)}</b></div>}
      <div style={{ color: POS_COLOR === '#34d399' ? '#047857' : POS_COLOR }}>Positive headlines: {r.pos.toLocaleString()}</div>
      <div style={{ color: '#be123c' }}>Negative headlines: {r.neg.toLocaleString()}</div>
      <div style={{ color: '#555' }}>Neutral: {r.neu.toLocaleString()} · Total: {r.count.toLocaleString()}</div>
    </div>
  );
}

const segBtn = (active) => ({
  padding: '6px 12px', border: 'none', cursor: 'pointer',
  background: active ? '#111' : '#fff', color: active ? '#fff' : '#111',
});

export default function SentimentPanel({ data }) {
  const [lookback, setLookback] = useState('3m');
  const [granularity, setGranularity] = useState('daily');
  const [hidden, setHidden] = useState({});
  const daily = data && data.daily;
  const view = useMemo(() => sentimentBuildView(daily, lookback, granularity), [daily, lookback, granularity]);

  const toggle = (chart) => (e) => {
    const k = e?.dataKey ?? e?.value;
    if (k == null) return;
    setHidden(prev => ({ ...prev, [`${chart}::${k}`]: !prev[`${chart}::${k}`] }));
  };
  const isHidden = (chart, k) => !!hidden[`${chart}::${k}`];
  const legendProps = (chart) => ({
    onClick: toggle(chart),
    formatter: (value, entry) => {
      const k = entry?.dataKey ?? value;
      return isHidden(chart, k) ? <span style={{ color: '#94a3b8', opacity: 0.55 }}>{value}</span> : <span style={{ color: '#e2e8f0' }}>{value}</span>;
    },
    wrapperStyle: { cursor: 'pointer' },
  });

  if (!data || data.status !== 'ok' || !daily || !daily.length) {
    return <div style={{ padding: 20 }}>{data && data.note ? data.note : 'No sentiment data'}</div>;
  }

  const granLabel = granularity === 'daily' ? 'day' : granularity === 'weekly' ? 'week' : 'month';
  const unit = view.window === 1 ? granLabel : `${granLabel}s`;
  const bucketWord = granularity === 'daily' ? 'day' : granularity === 'weekly' ? 'week' : 'month';
  const trailingName = view.window === 1 && granularity !== 'daily'
    ? `${granularity === 'weekly' ? 'Weekly' : 'Monthly'} index (no smoothing; ${view.lb.trailing} window)`
    : `${view.lb.trailing} trailing average (${view.window} ${bucketWord}${view.window > 1 ? 's' : ''})`;
  const last = view.rows[view.rows.length - 1];
  const xInterval = Math.max(0, Math.ceil(view.rows.length / 12) - 1);

  return (
    <div data-testid="sentiment-panel">
      <div style={{ display: 'flex', gap: 18, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span>Lookback:</span>
          <div style={{ display: 'inline-flex', border: '1px solid #ccc', borderRadius: 6, overflow: 'hidden' }}>
            {SENTIMENT_LOOKBACKS.map(l => (
              <button key={l.key} type="button" onClick={() => setLookback(l.key)} style={segBtn(lookback === l.key)}>{l.label}</button>
            ))}
          </div>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <span>Granularity:</span>
          <div style={{ display: 'inline-flex', border: '1px solid #ccc', borderRadius: 6, overflow: 'hidden' }}>
            {SENTIMENT_GRANULARITIES.map(g => (
              <button key={g.key} type="button" onClick={() => setGranularity(g.key)} style={segBtn(granularity === g.key)}>{g.label}</button>
            ))}
          </div>
        </div>
      </div>

      <h3 style={{ margin: '4px 0 4px', fontSize: 16 }}>
        AI Sentiment Index: positive vs negative headlines and sentiment index
      </h3>
      <p style={{ fontSize: 13, color: '#94a3b8', margin: '0 0 8px' }}>
        {view.lb.label} · {SENTIMENT_GRANULARITIES.find(g => g.key === granularity).label.toLowerCase()} · {fmtDay(view.start)} – {fmtDay(view.end)} · {view.rows.length} {granLabel}{view.rows.length === 1 ? '' : 's'}
        {last ? ` · latest index ${fmtScore(last.index)}, ${view.lb.trailing} trailing average ${fmtScore(last.trailing)}` : ''}
      </p>
      <ResponsiveContainer width="100%" height={440}>
        <ComposedChart data={view.rows} margin={{ top: 10, right: 20, left: 10, bottom: 20 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
          <XAxis dataKey="label" tick={axisTick} stroke="#94a3b8" interval={xInterval} />
          <YAxis yAxisId="count" tick={axisTick} stroke="#94a3b8" allowDecimals={false}
            label={{ value: 'Headlines', angle: -90, position: 'insideLeft', fill: '#cbd5e1', fontSize: 12 }} />
          <YAxis yAxisId="index" orientation="right" domain={[-1, 1]} ticks={[-1, -0.5, 0, 0.5, 1]} tick={axisTick} stroke="#94a3b8"
            tickFormatter={v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1)}
            label={{ value: 'Sentiment index (−1 to +1)', angle: 90, position: 'insideRight', fill: '#cbd5e1', fontSize: 12 }} />
          <Tooltip content={<SentimentTooltip granularity={granularity} />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
          <Legend {...legendProps('sent-main')} />
          <ReferenceLine yAxisId="index" y={0} stroke="#94a3b8" strokeDasharray="3 3" />
          <Bar yAxisId="count" dataKey="pos" name="Positive headlines" stackId="headlines" fill={POS_COLOR} isAnimationActive={false} hide={isHidden('sent-main', 'pos')} />
          <Bar yAxisId="count" dataKey="neg" name="Negative headlines" stackId="headlines" fill={NEG_COLOR} isAnimationActive={false} hide={isHidden('sent-main', 'neg')} />
          <Line yAxisId="index" type="monotone" dataKey="index" name="Sentiment index" stroke={INDEX_COLOR} strokeWidth={LINE_STROKE_WIDTH}
            dot={granularity === 'daily' && view.rows.length <= 120 ? { r: 2 } : false} isAnimationActive={false} hide={isHidden('sent-main', 'index')} />
        </ComposedChart>
      </ResponsiveContainer>

      <h3 style={{ margin: '18px 0 4px', fontSize: 16 }}>
        Trailing average: {view.lb.trailing} ({view.lb.label} view)
      </h3>
      <ResponsiveContainer width="100%" height={280}>
        <ComposedChart data={view.rows} margin={{ top: 10, right: 20, left: 10, bottom: 20 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
          <XAxis dataKey="label" tick={axisTick} stroke="#94a3b8" interval={xInterval} />
          <YAxis domain={[-1, 1]} ticks={[-1, -0.5, 0, 0.5, 1]} tick={axisTick} stroke="#94a3b8"
            tickFormatter={v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1)}
            label={{ value: 'Sentiment index (−1 to +1)', angle: -90, position: 'insideLeft', fill: '#cbd5e1', fontSize: 12 }} />
          <Tooltip content={<SentimentTooltip granularity={granularity} />} />
          <Legend {...legendProps('sent-trail')} />
          <ReferenceLine y={0} stroke="#94a3b8" strokeDasharray="3 3" />
          <Line type="monotone" dataKey="index" name={`${granularity === 'daily' ? 'Daily' : granularity === 'weekly' ? 'Weekly' : 'Monthly'} sentiment index`}
            stroke={INDEX_COLOR} strokeWidth={LINE_STROKE_WIDTH} strokeOpacity={0.45} dot={false} isAnimationActive={false} hide={isHidden('sent-trail', 'index')} />
          <Line type="monotone" dataKey="trailing" name={trailingName} stroke={TRAIL_COLOR} strokeWidth={LINE_STROKE_WIDTH} dot={false}
            isAnimationActive={false} hide={isHidden('sent-trail', 'trailing')} />
        </ComposedChart>
      </ResponsiveContainer>

      <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 10, lineHeight: 1.5 }}>
        <div>
          Source: <a href="https://sentimentindex.ai" target="_blank" rel="noreferrer" style={{ color: '#93c5fd' }}>AI Sentiment Index (sentimentindex.ai)</a>, daily mean stance toward AI in news headlines from 13 outlets, −1 (anti-AI) to +1 (pro-AI). Positive = score above +0.05, negative = below −0.05, neutral = within ±0.05 (neutral headlines are not drawn). Data through {fmtDay(data.data_through)}; complete days only.
          {data.missing_dates && data.missing_dates.length ? ` Missing days (left blank): ${data.missing_dates.join(', ')}.` : ''}
        </div>
        <div>
          Weekly buckets are Monday–Sunday weeks; monthly buckets are calendar months. Counts are summed within a bucket; the bucket index is the headline-weighted mean (Σ daily mean × headlines ÷ Σ headlines), as on sentimentindex.ai. The trailing average is the simple average of the bucket index values over the trailing window for the selected lookback: 7-day for 1 and 3 Months, 4-week for 6 Months and 1 Year, 3-month for All. At weekly granularity those windows are 1, 4 and 13 weeks; at monthly granularity 1, 1 and 3 months. It is computed on the full history, so the first visible point already has its window. The last bucket can be partial.
        </div>
      </div>
    </div>
  );
}
