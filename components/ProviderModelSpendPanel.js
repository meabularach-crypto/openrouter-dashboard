'use client';

import { filterDailyRange, filterWeeklyRange } from '../lib/customRange';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';

// OpenRouter "Provider Model Spend" tab. Data: /api/provider-model-spend (Provider Spend
// list-price method, one series per model). Cascading filters: makers -> models of those
// makers -> lookback. Each selected model is its own line on one chart.

export const PMS_LOOKBACKS = [
  { value: '84', label: '12 weeks' },
  { value: '182', label: '26 weeks' },
  { value: '364', label: '52 weeks' },
  { value: 'since2025', label: 'Since Jan 1 2025' },
];

const DEFAULT_MAKERS = ['OpenAI', 'Anthropic'];
const DEFAULT_TOP_PER_MAKER = 3;

// Distinct, dark-safe palette (no black / near-black). Astra series keep their fixed colors.
const PALETTE = [
  '#f97316', '#38bdf8', '#a78bfa', '#34d399', '#f472b6', '#facc15', '#60a5fa', '#fb7185',
  '#2dd4bf', '#c084fc', '#a3e635', '#fbbf24', '#818cf8', '#4ade80', '#e879f9', '#94a3b8',
];

const axisTick = { fill: '#cbd5e1', fontSize: 12 };

function usd(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (Math.abs(n) >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

// Monday of the ISO week containing iso.
function mondayOf(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return d.toISOString().slice(0, 10);
}

// Checkbox dropdown used for the maker and model multi-selects.
function MultiSelect({ id, title, options, selected, onChange, groups, placeholder, disabled }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const sel = new Set(selected);
  const toggle = (v) => onChange(sel.has(v) ? selected.filter(x => x !== v) : [...selected, v]);
  const summary = selected.length === 0 ? placeholder
    : selected.length <= 2 ? selected.map(v => (options.find(o => o.value === v)?.label) || v).join(', ')
      : `${selected.length} selected`;
  const renderOption = (o) => (
    <label key={o.value} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 8px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
      <input type="checkbox" checked={sel.has(o.value)} onChange={() => toggle(o.value)} />
      {o.color && <span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: o.color }} />}
      <span>{o.label}</span>
      {o.note && <span style={{ color: '#94a3b8', fontSize: 11 }}>{o.note}</span>}
    </label>
  );
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 8 }} data-testid={id}>
      <span>{title}:</span>
      <button type="button" disabled={disabled} onClick={() => setOpen(o => !o)}
        style={{ padding: '6px 10px', border: '1px solid #ccc', borderRadius: 6, background: '#fff', color: '#111', cursor: disabled ? 'default' : 'pointer', minWidth: 160, textAlign: 'left' }}>
        {summary} ▾
      </button>
      {open && !disabled && (
        <div style={{ position: 'absolute', top: '100%', left: 0, zIndex: 20, marginTop: 4, background: '#fff', color: '#111', border: '1px solid #cbd5e1', borderRadius: 6, boxShadow: '0 6px 18px rgba(0,0,0,0.35)', maxHeight: 380, overflowY: 'auto', minWidth: 260, fontSize: 13 }}>
          <div style={{ display: 'flex', gap: 8, padding: '6px 8px', borderBottom: '1px solid #e5e7eb' }}>
            <button type="button" onClick={() => onChange(options.map(o => o.value))} style={{ cursor: 'pointer' }}>Select all</button>
            <button type="button" onClick={() => onChange([])} style={{ cursor: 'pointer' }}>Clear</button>
          </div>
          {groups ? groups.map(g => (
            <div key={g.label}>
              <div style={{ padding: '5px 8px 2px', fontWeight: 600, color: '#334155', background: '#f1f5f9' }}>{g.label}</div>
              {g.options.map(renderOption)}
            </div>
          )) : options.map(renderOption)}
          {options.length === 0 && <div style={{ padding: 8, color: '#64748b' }}>Nothing to choose</div>}
        </div>
      )}
    </div>
  );
}

function PmsTooltip({ active, payload, label, modelsBySlug, weekly, selected, hidden, colorFor }) {
  if (!active || !payload || !payload.length) return null;
  // Recharts drops null points from payload, so build the list from every
  // selected (and legend-visible) model to always show each one's spend or gap.
  const point = payload[0] && payload[0].payload ? payload[0].payload : {};
  const rows = (selected || []).filter(s => !(hidden && hidden[s]))
    .map(s => ({ dataKey: s, value: point[s] == null ? null : point[s], color: (colorFor && colorFor[s]) || '#e2e8f0' }))
    .sort((a, b) => (b.value == null ? -1 : b.value) - (a.value == null ? -1 : a.value));
  return (
    <div style={{ background: '#0f172a', border: '1px solid #475569', color: '#e2e8f0', padding: '6px 10px', fontSize: 12 }}>
      <div style={{ marginBottom: 3 }}>{weekly ? `Week of ${label}` : label}</div>
      {rows.map(p => {
        const m = modelsBySlug[p.dataKey];
        return (
          <div key={p.dataKey} style={{ color: p.color }}>
            {m ? `${m.maker} · ${m.label}` : p.dataKey}: {p.value == null ? 'no top-50 row' : usd(p.value)}
          </div>
        );
      })}
    </div>
  );
}

export function pmsCsvRows(data, selected, grain) {
  if (!data) return [];
  return buildRows(data, selected, grain).map(r => {
    const out = { date: r.date };
    for (const s of selected) out[s] = r[s];
    return out;
  });
}

function buildRows(data, selected, grain) {
  const dates = data.dates || [];
  const bySlug = Object.fromEntries((data.models || []).map(m => [m.slug, m]));
  const daily = dates.map((date, i) => {
    const row = { date };
    for (const s of selected) row[s] = bySlug[s] ? bySlug[s].daily[i] : null;
    return row;
  });
  if (grain !== 'weekly') return daily;
  // Weekly sums (Monday weeks). A week is a gap only if every day in it is a gap.
  const weeks = new Map();
  for (const r of daily) {
    const wk = mondayOf(r.date);
    if (!weeks.has(wk)) weeks.set(wk, { date: wk });
    const w = weeks.get(wk);
    for (const s of selected) {
      if (r[s] == null) { if (!(s in w)) w[s] = null; }
      else w[s] = (w[s] || 0) + r[s];
    }
  }
  return [...weeks.values()].map(w => {
    for (const s of selected) if (typeof w[s] === 'number') w[s] = Math.round(w[s] * 100) / 100;
    return w;
  });
}

export default function ProviderModelSpendPanel({ data, lookback, onLookbackChange, onSelectionChange, customRangeControl = null, customRange = null }) {
  const [makers, setMakers] = useState(null);      // null until defaults applied
  const [models, setModels] = useState(null);
  const [grain, setGrain] = useState('daily');
  const [hidden, setHidden] = useState({});
  const defaultsFor = useRef(null);

  const allModels = data && data.models ? data.models : [];
  const modelsBySlug = useMemo(() => Object.fromEntries(allModels.map(m => [m.slug, m])), [allModels]);

  // Default: OpenAI + Anthropic, top 3 priced models of each by spend in the lookback.
  useEffect(() => {
    if (!data || !data.models) return;
    // Defaults are applied once; later lookback changes keep the user's selection
    // (models absent from the new window are pruned below).
    if (defaultsFor.current !== null) return;
    const avail = DEFAULT_MAKERS.filter(mk => data.makers.includes(mk));
    const pick = [];
    for (const mk of avail) {
      const top = data.models.filter(m => m.maker === mk && m.priced)
        .sort((a, b) => (b.spend || 0) - (a.spend || 0)).slice(0, DEFAULT_TOP_PER_MAKER);
      pick.push(...top.map(m => m.slug));
    }
    if (makers === null) setMakers(avail);
    if (models === null) setModels(pick);
    defaultsFor.current = lookback;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, lookback]);

  const makerSel = makers || [];
  // Models available for the selected makers (every model seen in the window, no top-N cap).
  const available = useMemo(() => allModels.filter(m => makerSel.includes(m.maker)), [allModels, makerSel]);
  const availableSet = useMemo(() => new Set(available.map(m => m.slug)), [available]);

  // When makers change, drop selected models that no longer belong to a selected maker.
  // Models still loading for a new lookback are kept only if present in that data.
  useEffect(() => {
    if (models === null || !data) return;
    const pruned = models.filter(s => availableSet.has(s));
    if (pruned.length !== models.length) setModels(pruned);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableSet, data, models]);

  const selected = (models || []).filter(s => availableSet.has(s));
  useEffect(() => { if (onSelectionChange) onSelectionChange({ selected, grain }); }, [selected.join('|'), grain]); // eslint-disable-line react-hooks/exhaustive-deps

  const colorFor = useMemo(() => {
    const map = {};
    const used = new Set();
    // Astra releases keep their fixed colors first; other series take the next
    // palette color that is not already used by a selected series.
    for (const s of selected) {
      const m = modelsBySlug[s];
      if (m && m.color) { map[s] = m.color; used.add(m.color.toLowerCase()); }
    }
    let i = 0;
    for (const s of selected) {
      if (map[s]) continue;
      let c = PALETTE[i % PALETTE.length];
      let guard = 0;
      while (used.has(c.toLowerCase()) && guard < PALETTE.length) { i += 1; guard += 1; c = PALETTE[i % PALETTE.length]; }
      i += 1;
      map[s] = c;
      used.add(c.toLowerCase());
    }
    return map;
  }, [selected.join('|'), modelsBySlug]); // eslint-disable-line react-hooks/exhaustive-deps

  const allRows = useMemo(() => (data ? buildRows(data, selected, grain) : []), [data, selected.join('|'), grain]); // eslint-disable-line react-hooks/exhaustive-deps
  // Custom range: weekly sums are built from the full fetched history first, then weeks are
  // kept when their Monday start is within the range. Daily grain uses exact dates.
  const rows = useMemo(() => {
    if (!customRange) return allRows;
    return grain === 'weekly' ? filterWeeklyRange(allRows, customRange, 'date') : filterDailyRange(allRows, customRange, 'date');
  }, [allRows, customRange, grain]);

  if (!data) return <div style={{ padding: 20 }}>Loading…</div>;
  if (data.error) return <div style={{ padding: 20 }}>Error: {data.error}</div>;

  const makerOptions = (data.makers || []).map(mk => ({ value: mk, label: mk }));
  const modelGroups = makerSel.map(mk => ({
    label: mk,
    options: available.filter(m => m.maker === mk)
      .sort((a, b) => (b.spend || 0) - (a.spend || 0) || b.tokens - a.tokens)
      .map(m => ({ value: m.slug, label: m.label, color: m.priced ? colorFor[m.slug] : undefined, note: m.priced ? usd(m.spend) : 'unpriced' })),
  }));
  const modelOptions = modelGroups.flatMap(g => g.options);
  const unpricedSelected = selected.filter(s => modelsBySlug[s] && !modelsBySlug[s].priced);
  const lookbackLabel = (PMS_LOOKBACKS.find(l => l.value === String(lookback)) || {}).label || lookback;
  const seg = (active) => ({ padding: '6px 12px', border: 'none', cursor: 'pointer', background: active ? '#111' : '#fff', color: active ? '#fff' : '#111' });

  return (
    <div data-testid="pms-panel">
      <div style={{ display: 'flex', gap: 18, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <MultiSelect id="pms-makers" title="Provider" options={makerOptions} selected={makerSel} placeholder="Choose providers"
          onChange={(next) => setMakers(next)} />
        <MultiSelect id="pms-models" title="Models" options={modelOptions} groups={modelGroups} selected={selected}
          placeholder={makerSel.length ? 'Choose models' : 'Choose a provider first'} disabled={!makerSel.length}
          onChange={(next) => setModels(next)} />
        <label>Lookback:&nbsp;
          <select value={lookback} onChange={e => onLookbackChange(e.target.value)}>
            {PMS_LOOKBACKS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            <option value="custom">Custom range</option>
          </select>
        </label>
        {customRangeControl}
        <div style={{ display: 'inline-flex', border: '1px solid #ccc', borderRadius: 6, overflow: 'hidden' }}>
          <button type="button" onClick={() => setGrain('daily')} style={seg(grain === 'daily')}>Daily</button>
          <button type="button" onClick={() => setGrain('weekly')} style={seg(grain === 'weekly')}>Weekly sum</button>
        </div>
      </div>

      {data.data_notice && (
        <p data-testid="pms-data-notice" style={{ fontSize: 13, color: '#fde68a', background: '#422006', border: '1px solid #b45309', borderRadius: 6, padding: '6px 10px', margin: '0 0 10px 0' }}>
          {data.data_notice}
        </p>
      )}
      <h3 style={{ margin: '0 0 4px 0' }}>
        Estimated {grain === 'weekly' ? 'weekly' : 'daily'} OpenRouter dollar spend by model: list-price ceiling estimate
      </h3>
      <p style={{ fontSize: 13, color: '#fbbf24', margin: '0 0 8px 0' }}>
        List-price ceiling estimate, OpenRouter data only (rankings-daily token volumes x Models API / endpoints list prices, 75/25 prompt/completion split). Not Ramp pricing, and not observed spend.
      </p>

      {selected.length === 0 ? (
        <div style={{ padding: 20 }}>Select at least one model to plot.</div>
      ) : (
        <ResponsiveContainer width="100%" height={500}>
          <LineChart data={rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
            <CartesianGrid stroke="#334155" strokeDasharray="3 3" />
            <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} tick={axisTick} stroke="#94a3b8" />
            <YAxis tickFormatter={usd} tick={axisTick} stroke="#94a3b8" width={80} />
            <Tooltip content={<PmsTooltip modelsBySlug={modelsBySlug} weekly={grain === 'weekly'} selected={selected} hidden={hidden} colorFor={colorFor} />} />
            <Legend
              onClick={(e) => { const k = e?.dataKey; if (k != null) setHidden(h => ({ ...h, [k]: !h[k] })); }}
              formatter={(value, entry) => {
                const k = entry?.dataKey;
                return hidden[k] ? <span style={{ color: '#aaa', opacity: 0.55 }}>{value}</span> : <span style={{ color: '#cbd5e1' }}>{value}</span>;
              }}
              wrapperStyle={{ cursor: 'pointer' }}
            />
            {selected.map(s => {
              const m = modelsBySlug[s];
              return (
                <Line key={s} type="monotone" dataKey={s} name={m ? `${m.maker}: ${m.label}` : s} stroke={colorFor[s]} strokeWidth={2.5}
                  dot={false} connectNulls={false} isAnimationActive={false} hide={!!hidden[s]} />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      )}

      {selected.length > 0 && (
        <table style={{ borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0', marginTop: 12 }}>
          <thead>
            <tr>
              {['Provider', 'Model', 'Tokens in lookback', 'Blended list $/M', `Est. spend, ${lookbackLabel}`, 'Days with top-50 rows'].map((h, i) => (
                <th key={h} style={{ padding: '4px 10px', borderBottom: '1px solid #334155', textAlign: i < 2 ? 'left' : 'right' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {selected.map(s => {
              const m = modelsBySlug[s];
              if (!m) return null;
              const c = { padding: '4px 10px', borderBottom: '1px solid #334155' };
              return (
                <tr key={s}>
                  <td style={c}>{m.maker}</td>
                  <td style={{ ...c, color: colorFor[s] }}>{m.label}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{Number(m.tokens).toLocaleString()}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{m.blended_per_m == null ? '—' : `$${m.blended_per_m}`}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{m.priced ? usd(m.spend) : 'unpriced'}</td>
                  <td style={{ ...c, textAlign: 'right' }}>{m.days_with_rows} / {(data.dates || []).length}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {unpricedSelected.length > 0 && (
        <p style={{ fontSize: 12, color: '#94a3b8' }}>Unpriced (no public list price), so no spend line: {unpricedSelected.map(s => modelsBySlug[s].label).join(', ')}.</p>
      )}

      <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 10, lineHeight: 1.5 }}>
        Coverage: OpenRouter&apos;s rankings-daily lists only the top 50 named models per day. On days when a selected model is not in the top 50 (or had no recorded usage), its line shows a gap rather than $0, so a gap means &quot;not reported that day&quot;, not zero spend. The model list includes every model that appears in the selected lookback ({data.start} to {data.end}), not just a top 8.
        {' '}Spend = tokens / 1M x (0.75 x median prompt $/M + 0.25 x median completion $/M). Prices are current list prices applied to every day. Providers use the same model-maker groups as the Provider Spend tab.
        {' '}Click a legend item to hide or show that line.
      </p>
    </div>
  );
}
