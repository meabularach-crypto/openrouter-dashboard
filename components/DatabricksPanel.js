'use client';

import { useState } from 'react';
import {
  ComposedChart, Line, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, BarChart,
} from 'recharts';

// Databricks AI Index charts. Data comes from /api/databricks (latest committed snapshot).
// State (provider filter, lookback, open-weight metric) lives in Dashboard so Download CSV
// can export exactly what is plotted; this file is presentational plus view helpers.

export const DBX_TABS = [
  { key: 'dbx-token', label: 'Token Share by Model' },
  { key: 'dbx-wallet', label: 'Wallet Share by Model' },
  { key: 'dbx-split', label: 'Proprietary vs Open-Weight Split' },
  { key: 'dbx-oss', label: 'Open-Weight Share by Model' },
];

export function isDbxTab(tab) {
  return typeof tab === 'string' && tab.startsWith('dbx-');
}

export const DBX_LOOKBACKS = [
  { value: 12, label: '12 weeks' },
  { value: 26, label: '26 weeks' },
  { value: 52, label: '52 weeks' },
  { value: 'all', label: 'All' },
];

const GROUP_PALETTES = {
  Anthropic: ['#9b59b6', '#d2b4de', '#7d3c98', '#c39bd3', '#b07cc6', '#e8daef', '#8e44ad'],
  OpenAI: ['#3498db', '#aed6f1', '#2471a3', '#85c1e9', '#5dade2', '#d6eaf8', '#2e86c1'],
  'Other proprietary': ['#f39c12'],
  DeepSeek: ['#e74c3c', '#f1948a'],
  Moonshot: ['#f39c12', '#f8c471', '#d68910'],
  Zhipu: ['#1abc9c', '#76d7c4', '#16a085', '#a3e4d7'],
  'Other open-weight': ['#95a5a6'],
};
const GROUP_ORDER = ['Anthropic', 'OpenAI', 'Other proprietary', 'DeepSeek', 'Moonshot', 'Zhipu', 'Other open-weight'];
const TYPE_COLORS = { Proprietary: '#9b59b6', 'Open-weight': '#2ecc71' };

const axisTick = { fill: '#cbd5e1', fontSize: 12 };
const gridStroke = '#334155';
const legendText = value => <span style={{ color: '#cbd5e1' }}>{value}</span>;
const tipStyle = { background: '#0f172a', border: '1px solid #475569', color: '#e2e8f0' };

function sliceWeeks(weeks, lookback) {
  const n = Number(lookback);
  if (lookback === 'all' || !Number.isFinite(n) || n <= 0 || n >= weeks.length) return 0;
  return weeks.length - n; // start index; measured back from the latest week in the data
}

// Returns { rows: [{date, [key]: value}], series: [{key, label, group, color}], weeks, shown }
export function dbxBuildView(data, tab, { provider = 'all', lookback = 12, ossMetric = 'token' } = {}) {
  if (!data || !Array.isArray(data.weeks)) return { rows: [], series: [], weeks: 0, shown: 0 };
  let list;
  if (tab === 'dbx-token') list = data.tokenShareProprietary;
  else if (tab === 'dbx-wallet') list = data.walletShareProprietary;
  else if (tab === 'dbx-split') list = data.modelTypeSplit;
  else list = ossMetric === 'wallet' ? data.walletShareOpenWeight : data.tokenShareOpenWeight;
  list = list || [];

  if ((tab === 'dbx-token' || tab === 'dbx-wallet') && provider !== 'all') {
    const want = provider === 'anthropic' ? 'Anthropic' : 'OpenAI';
    list = list.filter(s => s.group === want);
  }

  const start = sliceWeeks(data.weeks, lookback);
  const last = data.weeks.length - 1;
  // Order: provider group, then latest-week value (largest first) so the stack and legend read sensibly.
  const ordered = [...list].sort((a, b) => {
    const ga = GROUP_ORDER.indexOf(a.group); const gb = GROUP_ORDER.indexOf(b.group);
    if (ga !== gb) return ga - gb;
    return (Number(b.values[last]) || 0) - (Number(a.values[last]) || 0);
  });
  const used = {};
  const series = ordered.map(s => {
    let color;
    if (tab === 'dbx-split') {
      color = TYPE_COLORS[s.label] || '#94a3b8';
    } else {
      const pal = GROUP_PALETTES[s.group] || ['#95a5a6'];
      const i = used[s.group] || 0;
      used[s.group] = i + 1;
      color = pal[i % pal.length];
    }
    const label = tab === 'dbx-split' ? s.label : `${s.group} · ${s.label}`;
    return { key: s.key, label, group: s.group, color };
  });
  const byKey = Object.fromEntries(ordered.map(s => [s.key, s.values]));
  const rows = data.weeks.slice(start).map((date, i) => {
    const row = { date };
    for (const s of series) row[s.key] = byKey[s.key][start + i];
    return row;
  });
  return { rows, series, weeks: data.weeks.length, shown: rows.length };
}

export function dbxCsvRows(view) {
  return view.rows.map(r => {
    const out = { week_start: r.date };
    for (const s of view.series) out[s.label] = r[s.key];
    return out;
  });
}

const TAB_TITLES = {
  'dbx-token': 'Token share by model — proprietary models (% of proprietary token volume)',
  'dbx-wallet': 'Wallet share by model — proprietary models (% of list-price spend)',
  'dbx-split': 'Proprietary vs open-weight split (% of token volume, Databricks-hosted models)',
};

export default function DatabricksPanel({ data, tab, provider, lookback, ossMetric }) {
  // Legend click-to-toggle; keys are namespaced by sub-tab (and metric on the open-weight
  // tab) so a series key reused across sub-tabs does not hide the wrong chart's series.
  const [hidden, setHidden] = useState({});
  if (!data) return <div style={{ padding: 20 }}>No Databricks data</div>;
  const view = dbxBuildView(data, tab, { provider, lookback, ossMetric });
  if (!view.rows.length || !view.series.length) return <div style={{ padding: 20 }}>No Databricks data for this selection</div>;

  const title = tab === 'dbx-oss'
    ? `Open-weight share by model (% of open-weight ${ossMetric === 'wallet' ? 'list-price spend' : 'token volume'})`
    : TAB_TITLES[tab];
  const labelOf = Object.fromEntries(view.series.map(s => [s.key, s.label]));
  const isSplit = tab === 'dbx-split';
  const filtered = (tab === 'dbx-token' || tab === 'dbx-wallet') && provider !== 'all';
  const yDomain = isSplit || !filtered ? [0, 100] : ['auto', 'auto'];
  const pct = v => `${(Number(v) || 0).toFixed(0)}%`;
  const ns = tab === 'dbx-oss' ? `${tab}:${ossMetric}` : tab;
  const isHidden = k => !!hidden[`${ns}::${k}`];
  const onLegendClick = e => {
    const k = e?.dataKey;
    if (k != null) setHidden(prev => ({ ...prev, [`${ns}::${k}`]: !prev[`${ns}::${k}`] }));
  };
  const legendFmt = (value, entry) => (isHidden(entry?.dataKey)
    ? <span style={{ color: '#aaa', opacity: 0.55 }}>{value}</span>
    : legendText(value));
  const legendPayload = view.series.map(s => ({ value: s.label, dataKey: s.key, color: s.color, type: isSplit ? 'line' : 'rect', inactive: isHidden(s.key) }));
  const margin = { top: 10, right: 30, left: 10, bottom: 60 };
  const tooltip = (
    <Tooltip
      contentStyle={tipStyle}
      labelStyle={{ color: '#e2e8f0' }}
      itemStyle={{ color: '#e2e8f0' }}
      cursor={{ fill: 'rgba(148,163,184,0.12)' }}
      itemSorter={item => -(Number(item.value) || 0)}
      labelFormatter={l => `Week of ${l}`}
      formatter={(value, name) => [value != null ? `${Number(value).toFixed(1)}%` : '—', labelOf[name] || name]}
    />
  );
  const xAxis = <XAxis dataKey="date" minTickGap={20} angle={-35} textAnchor="end" height={60} tick={axisTick} stroke="#94a3b8" />;
  const yAxis = <YAxis tickFormatter={pct} domain={yDomain} ticks={yDomain[0] === 0 && yDomain[1] === 100 ? [0, 25, 50, 75, 100] : undefined} tick={axisTick} stroke="#94a3b8" />;

  return (
    <div>
      <h3 style={{ margin: '0 0 8px 0' }}>Databricks AI Index — {title}</h3>
      <ResponsiveContainer width="100%" height={isSplit ? 480 : 560}>
        {isSplit ? (
          <ComposedChart data={view.rows} margin={margin}>
            <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
            {xAxis}{yAxis}{tooltip}
            <Legend payload={legendPayload} formatter={legendFmt} onClick={onLegendClick} wrapperStyle={{ cursor: 'pointer' }} />
            {view.series.map(s => (
              <Line key={s.key} type="monotone" dataKey={s.key} name={s.key} stroke={s.color} strokeWidth={2.5} dot={{ r: 3 }} connectNulls isAnimationActive={false} hide={isHidden(s.key)} />
            ))}
          </ComposedChart>
        ) : (
          <BarChart data={view.rows} margin={margin}>
            <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
            {xAxis}{yAxis}{tooltip}
            <Legend payload={legendPayload} formatter={legendFmt} onClick={onLegendClick} wrapperStyle={{ fontSize: 12, cursor: 'pointer' }} />
            {view.series.map(s => (
              <Bar key={s.key} dataKey={s.key} name={s.key} stackId="a" fill={s.color} stroke="#0f172a" strokeWidth={0.5} isAnimationActive={false} hide={isHidden(s.key)} />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
      <p style={{ fontSize: 13, color: '#94a3b8', marginTop: 8 }}>
        {data.note} Source: <a href={data.meta?.source} style={{ color: '#93c5fd' }}>{data.meta?.source}</a>. Snapshot {data.snapshot}; data through {data.dataThrough}.
        {' '}Showing {view.shown} of {view.weeks} available weeks; the lookback is measured back from the latest week ({data.weeks[data.weeks.length - 1]}), and options longer than the available history show all of it.
        {tab !== 'dbx-split' && ' Shares are rounded to 0.1 by Databricks, so stacks can total slightly under or over 100%.'}
        {(tab === 'dbx-token' || tab === 'dbx-wallet') && provider !== 'all' && ' With a provider selected, bars show that provider\'s models only, at their share of all proprietary usage (not re-normalized to 100%).'}
        {' '}Not independently verified.
      </p>
    </div>
  );
}
