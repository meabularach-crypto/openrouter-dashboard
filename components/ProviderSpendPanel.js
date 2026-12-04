'use client';

import { useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';

// OpenRouter "Provider Spend" sub-tab. Data comes from /api/provider-spend.
// State (maker, lookback, grouping) lives in Dashboard so Download CSV exports what is plotted.

// Scoped to this tab only; the shared OpenRouter/Ramp `days` dropdown is unchanged.
export const PS_LOOKBACKS = [
  { value: '84', label: '12 weeks' },
  { value: '182', label: '26 weeks' },
  { value: '364', label: '52 weeks' },
  { value: 'since2025', label: 'Since Jan 1 2025' },
];

const BUCKET_COLORS = {
  Together: '#2ecc71',
  Groq: '#f39c12',
  Fireworks: '#e74c3c',
  Novita: '#1abc9c',
  Other: '#95a5a6',
};
const SERIES_COLORS = [
  '#9b59b6', '#3498db', '#f39c12', '#2ecc71', '#e74c3c',
  '#1abc9c', '#e84393', '#d35400', '#95a5a6',
];

const axisTick = { fill: '#cbd5e1', fontSize: 12 };
const gridStroke = '#334155';
const legendText = value => <span style={{ color: '#cbd5e1' }}>{value}</span>;
const tipStyle = { background: '#0f172a', border: '1px solid #475569', color: '#e2e8f0' };

function usd(v) {
  if (v == null || Number.isNaN(Number(v))) return '-';
  const n = Number(v);
  if (Math.abs(n) >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (Math.abs(n) >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}

export function psBuildView(data, group) {
  if (!data) return { rows: [], keys: [] };
  if (group === 'providers') return { rows: data.daily_by_provider || [], keys: data.providers || [] };
  return { rows: data.daily || [], keys: data.buckets || [] };
}

export function psCsvRows(data, group) {
  return psBuildView(data, group).rows;
}

export default function ProviderSpendPanel({ data, group }) {
  // Legend click-to-toggle. Keys are namespaced by grouping so the bucket "Other" and an
  // actual provider of the same name never share a hidden flag.
  const [hidden, setHidden] = useState({});
  if (!data) return <div style={{ padding: 20 }}>No provider spend data</div>;
  const view = psBuildView(data, group);
  if (!view.rows.length) return <div style={{ padding: 20 }}>No provider spend data for this selection</div>;
  const hkey = k => `${group}::${k}`;
  const isHidden = k => !!hidden[hkey(k)];
  const onLegendClick = e => {
    const k = e?.dataKey ?? e?.value;
    if (k != null) setHidden(prev => ({ ...prev, [hkey(k)]: !prev[hkey(k)] }));
  };
  const legendFmt = (value, entry) => (isHidden(entry?.dataKey ?? value)
    ? <span style={{ color: '#aaa', opacity: 0.55 }}>{value}</span>
    : legendText(value));
  const isAll = data.provider !== 'openai' && data.provider !== 'anthropic';
  const maker = data.provider === 'openai' ? 'OpenAI' : data.provider === 'anthropic' ? 'Anthropic' : 'all top-50';
  const makerModels = isAll ? 'models' : `${maker} models`;
  const cov = data.meta?.coverage || {};
  const lw = data.latest_week;
  const colorFor = (k, i) => (group === 'providers' ? SERIES_COLORS[i % SERIES_COLORS.length] : BUCKET_COLORS[k] || '#95a5a6');
  const zeroBuckets = (lw?.buckets || []).filter(b => b.bucket !== 'Other' && !b.usd).map(b => b.bucket);
  const covPct = cov.maker_tokens_in_top50 ? (100 * cov.covered_tokens / cov.maker_tokens_in_top50).toFixed(1) : null;
  const cell = { padding: '4px 10px', borderBottom: '1px solid #334155', textAlign: 'left' };
  const num = { ...cell, textAlign: 'right' };

  return (
    <div>
      <h3 style={{ margin: '0 0 8px 0' }}>
        Estimated daily OpenRouter dollar spend on {maker} models by infrastructure provider ({group === 'providers' ? 'actual providers' : 'Together / Groq / Fireworks / Novita / Other'})
      </h3>
      <ResponsiveContainer width="100%" height={480}>
        <LineChart data={view.rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
          <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
          <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} tick={axisTick} stroke="#94a3b8" />
          <YAxis tickFormatter={usd} tick={axisTick} stroke="#94a3b8" width={80} />
          <Tooltip
            contentStyle={tipStyle}
            labelStyle={{ color: '#e2e8f0' }}
            itemStyle={{ color: '#e2e8f0' }}
            itemSorter={item => -(Number(item.value) || 0)}
            formatter={(value, name) => [usd(value), name]}
          />
          <Legend formatter={legendFmt} onClick={onLegendClick} wrapperStyle={{ cursor: 'pointer' }} />
          {view.keys.map((k, i) => (
            <Line key={k} type="monotone" dataKey={k} name={k} stroke={colorFor(k, i)} strokeWidth={2} dot={false} isAnimationActive={false} hide={isHidden(k)} />
          ))}
        </LineChart>
      </ResponsiveContainer>

      {lw && (
        <div style={{ marginTop: 12 }}>
          <h4 style={{ margin: '0 0 6px 0' }}>Most recent 7 days in the data: {lw.start} to {lw.end} ({lw.days_with_data} days), total {usd(lw.total_usd)}</h4>
          <table style={{ borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0' }}>
            <thead>
              <tr><th style={cell}>Provider</th><th style={cell}>Bucket</th><th style={num}>Est. spend</th><th style={num}>Share</th></tr>
            </thead>
            <tbody>
              {lw.providers.map(p => (
                <tr key={p.provider}>
                  <td style={cell}>{p.provider}</td>
                  <td style={cell}>{p.bucket}</td>
                  <td style={num}>{usd(p.usd)}</td>
                  <td style={num}>{(p.share * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p style={{ fontSize: 13, color: '#94a3b8', marginTop: 12 }}>
        Estimate, not observed spend. Tokens come from OpenRouter rankings-daily; provider prices, quantization and uptime come from the public endpoints API
        (openrouter.ai/api/v1/models/&#123;id&#125;/endpoints), fetched {data.meta?.endpoints_fetched_at} and cached up to 1 hour.
        {' '}<b>Prices are current only:</b> the endpoints API has no price history, so today&apos;s endpoint prices are applied to every day, and the lines move only with token volume.
        {' '}<b>Weighting:</b> neither API reports which provider served the tokens, so each model&apos;s daily tokens are split across its standard endpoints by uptime_last_1d,
        renormalized to sum to 1 per model. Uptime is a reliability proxy, not a traffic share; with most endpoints near 100% this is close to an equal split. Opt-in service tiers (priority, ultrafast, flex) are excluded.
        {' '}Spend = tokens / 1M x (0.75 x prompt $/M + 0.25 x completion $/M), the same 75/25 blend as Estimated Spend; cache, long-context and web-search pricing are ignored.
        {' '}Coverage: {isAll
          ? `all ${cov.maker_models_in_top50 ?? 0} of the top ${data.meta?.top_n} models by tokens in this window are included, ${cov.maker_models_with_endpoints ?? 0} had endpoint data`
          : `${cov.maker_models_in_top50 ?? 0} of the top ${data.meta?.top_n} models by tokens in this window are ${maker} models, ${cov.maker_models_with_endpoints ?? 0} had endpoint data`}
        {covPct != null ? ` (${covPct}% of those models' tokens)` : ''}. The Anthropic and OpenAI options filter the same top-50 set by slug prefix; they do not re-rank.
        {(cov.excluded || []).length > 0 && ` Excluded: ${cov.excluded.map(x => x.rankings_slug).join(', ')}.`}
        {zeroBuckets.length > 0 && ` In the most recent 7 days, ${zeroBuckets.join(', ')} have zero estimated spend: the endpoints API lists them for none of the covered ${makerModels} with tokens in that week.`}
        {' '}The top-50 set is picked over the whole lookback window, so early days on long lookbacks can be near zero when the models used then are no longer in the top 50.
        {' '}Lines for providers that serve the same models at the same price overlap. Click a legend item to hide or show that line.</p>

    </div>
  );
}
