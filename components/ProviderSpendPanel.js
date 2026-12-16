'use client';

import { useState } from 'react';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';

// OpenRouter "Provider Spend" sub-tab. Data comes from /api/provider-spend.
// List-price ceiling estimate from OpenRouter data only. State (maker, lookback, grouping) lives in Dashboard so Download CSV exports what is plotted.

// Scoped to this tab only; the shared OpenRouter/Ramp `days` dropdown is unchanged.
export const PS_LOOKBACKS = [
  { value: '84', label: '12 weeks' },
  { value: '182', label: '26 weeks' },
  { value: '364', label: '52 weeks' },
  { value: 'since2025', label: 'Since Jan 1 2025' },
];

// Stable colors per named maker, independent of series order or which lines are hidden.
const MAKER_COLORS = {
  DeepSeek: '#4f8ff0',
  Tencent: '#22c55e',
  ZAI: '#f59e0b',
  OpenAI: '#38bdf8',
  Anthropic: '#f97316',
  Xiaomi: '#f43f5e',
  Nvidia: '#84cc16',
  Google: '#a78bfa',
  Stealth: '#94a3b8',
  Minimax: '#14b8a6',
  Other: '#64748b',
};
const SERIES_COLORS = [
  '#9b59b6', '#3498db', '#f39c12', '#2ecc71', '#e74c3c',
  '#1abc9c', '#e84393', '#d35400', '#95a5a6',
];
const TOTAL_COLOR = '#f8fafc';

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
  if (group === 'models') return { rows: data.daily_by_model || [], keys: data.models || [] };
  return { rows: data.daily_by_maker || data.daily || [], keys: data.makers || [] };
}

export function psCsvRows(data, group) {
  return psBuildView(data, group).rows;
}

function tokensFmt(n) {
  const v = Number(n) || 0;
  if (v >= 1e12) return `${(v / 1e12).toFixed(2)}T`;
  if (v >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  return `${(v / 1e6).toFixed(1)}M`;
}

export default function ProviderSpendPanel({ data, group }) {
  // Legend click-to-toggle. Keys are namespaced by grouping so a maker and a model with the
  // same label never share a hidden flag.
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
  const makerFilter = data.provider === 'openai' ? 'OpenAI' : data.provider === 'anthropic' ? 'Anthropic' : 'all models';
  const cov = data.meta?.coverage || {};
  const lw = data.latest_week;
  const modelColors = (group === 'models' && data.model_colors) || {};
  const colorFor = (k, i) => (k === 'Total' ? TOTAL_COLOR : modelColors[k] || MAKER_COLORS[k] || SERIES_COLORS[i % SERIES_COLORS.length]);
  const covPct = cov.selected_tokens ? (100 * cov.priced_tokens / cov.selected_tokens).toFixed(1) : null;
  const cell = { padding: '4px 10px', borderBottom: '1px solid #334155', textAlign: 'left' };
  const num = { ...cell, textAlign: 'right' };
  const price = v => (v == null ? '-' : `$${Number(v).toFixed(v < 1 ? 3 : 2)}`);
  const stealthUnpriced = cov.stealth_unpriced || { models: 0, tokens: 0, slugs: [] };
  const unpricedByMaker = cov.unpriced_by_maker || {};

  return (
    <div>
      <h3 style={{ margin: '0 0 4px 0' }}>
        Estimated daily OpenRouter dollar spend on {makerFilter}, {group === 'models' ? 'by model' : 'by model maker (DeepSeek, Tencent, ZAI, OpenAI, Anthropic, Xiaomi, Nvidia, Google, Stealth, Minimax, Other)'}: list-price ceiling estimate
      </h3>
      <p style={{ fontSize: 13, color: '#fbbf24', margin: '0 0 8px 0' }}>
        List-price ceiling estimate, OpenRouter data only (rankings-daily token volumes x Models API / endpoints list prices). Not Ramp pricing, and not observed spend.
      </p>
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
            <Line key={k} type="monotone" dataKey={k} name={k} stroke={colorFor(k, i)} strokeWidth={2.5} strokeDasharray={k === 'Total' ? '6 3' : undefined} dot={false} isAnimationActive={false} hide={isHidden(k)} />
          ))}
        </LineChart>
      </ResponsiveContainer>

      {lw && group !== 'models' && (
        <div style={{ marginTop: 12 }}>
          <h4 style={{ margin: '0 0 6px 0' }}>Most recent 7 days in the data: {lw.start} to {lw.end} ({lw.days_with_data} days), total {usd(lw.total_usd)} (list-price ceiling)</h4>
          <table style={{ borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0' }}>
            <thead>
              <tr>
                <th style={cell}>Maker</th><th style={num}>Tokens (priced)</th>
                <th style={num}>Est. spend</th><th style={num}>Share</th>
              </tr>
            </thead>
            <tbody>
              {(lw.makers || []).map(m => (
                <tr key={m.maker}>
                  <td style={cell}>{m.maker}</td>
                  <td style={num}>{tokensFmt(m.tokens)}</td>
                  <td style={num}>{usd(m.usd)}</td>
                  <td style={num}>{(m.share * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {lw && group === 'models' && (
        <div style={{ marginTop: 12 }}>
          <h4 style={{ margin: '0 0 6px 0' }}>Most recent 7 days in the data: {lw.start} to {lw.end} ({lw.days_with_data} days), total {usd(lw.total_usd)} (list-price ceiling)</h4>
          <table style={{ borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0' }}>
            <thead>
              <tr>
                <th style={cell}>Model</th><th style={cell}>Maker</th><th style={num}>Tokens</th><th style={num}>Median prompt $/M</th>
                <th style={num}>Median completion $/M</th><th style={num}>Est. spend</th><th style={num}>Share</th>
              </tr>
            </thead>
            <tbody>
              {(lw.models || []).map(m => (
                <tr key={m.slug}>
                  <td style={cell}>{m.name}</td>
                  <td style={cell}>{m.maker}</td>
                  <td style={num}>{tokensFmt(m.tokens)}</td>
                  <td style={num}>{price(m.prompt_per_m)}</td>
                  <td style={num}>{price(m.completion_per_m)}</td>
                  <td style={num}>{usd(m.usd)}</td>
                  <td style={num}>{(m.share * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {stealthUnpriced.models > 0 && (
        <p style={{ fontSize: 13, color: '#fbbf24', marginTop: 12 }}>
          Stealth note: {stealthUnpriced.models} Stealth model{stealthUnpriced.models === 1 ? '' : 's'} ({tokensFmt(stealthUnpriced.tokens)} tokens{cov.selected_tokens ? `, ${(100 * stealthUnpriced.tokens / cov.selected_tokens).toFixed(1)}% of selected tokens` : ''}) had no public list price and {stealthUnpriced.models === 1 ? 'is' : 'are'} excluded from the dollar estimate, not priced at $0.
          The Stealth line is therefore $0 for those models. {stealthUnpriced.slugs?.length ? `Unpriced: ${stealthUnpriced.slugs.join(', ')}.` : ''}
        </p>
      )}

      <p style={{ fontSize: 13, color: '#94a3b8', marginTop: 12 }}>
        <b>List-price ceiling estimate, OpenRouter data only.</b> Ramp blended prices are not used on this tab (the Estimated Spend and Consolidated Spend tabs do use them).
        {' '}Token volumes per model per day come from OpenRouter rankings-daily. Prices come from OpenRouter&apos;s Models API and the per-model endpoints API
        (openrouter.ai/api/v1/models/&#123;id&#125;/endpoints), fetched {data.meta?.prices_fetched_at} and cached up to 1 hour.
        {' '}<b>Grouping:</b> the default chart sums every model into these maker categories: DeepSeek, Tencent, ZAI, OpenAI, Anthropic, Xiaomi, Nvidia, Google, Stealth, Minimax, and Other.
        {' '}Slugs map as deepseek→DeepSeek, tencent→Tencent, z-ai/zai→ZAI, openai→OpenAI, anthropic→Anthropic, xiaomi→Xiaomi, nvidia→Nvidia, google→Google, minimax→Minimax;
        stealth/*, openrouter/*, and any model whose slug or name contains &quot;stealth&quot; or &quot;cloaked&quot; → Stealth; everything else → Other. Colors stay fixed per maker.
        {' '}<b>Price aggregation:</b> for each model, the <b>median</b> list price across the infrastructure providers that serve it, taken separately for prompt and for completion
        ($ per 1M tokens). Opt-in service tiers (priority, ultrafast, flex) are excluded; if a model has no priced endpoints its Models API price is used
        {(cov.models_api_fallback || []).length > 0 ? ` (${cov.models_api_fallback.join(', ')})` : ''}.
        {' '}<b>Prompt/completion assumption:</b> rankings-daily reports only total tokens, so every model&apos;s tokens are split 75% prompt / 25% completion
        (the same 75/25 blend as Estimated Spend). Spend = tokens / 1M x (0.75 x median prompt $/M + 0.25 x median completion $/M).
        {' '}<b>Why a ceiling:</b> list prices ignore cache-read, batch and other discounts, :free variants are folded into the base model and priced at the paid rate, and
        agentic traffic is usually more prompt-heavy than 75/25, so actual spend should be lower.
        {' '}<b>Prices are current only:</b> there is no price history API, so today&apos;s prices are applied to every day and the lines move only with token volume.
        {' '}<b>Unpriced models</b> (no public list price) are excluded from the dollar series; they are not assigned $0.
        {Object.keys(unpricedByMaker).length > 0
          ? ` Unpriced tokens by maker: ${Object.entries(unpricedByMaker).map(([mk, v]) => `${mk} ${tokensFmt(v.tokens)} (${v.models} model${v.models === 1 ? '' : 's'})`).join(', ')}.`
          : ''}
        {' '}Coverage: {isAll
          ? `${cov.priced_models ?? 0} of ${cov.selected_models ?? 0} models in this window had a price`
          : `${cov.selected_models ?? 0} models in this window are ${makerFilter} models, ${cov.priced_models ?? 0} had a price`}
        {covPct != null ? ` (${covPct}% of those models' tokens)` : ''}. The Anthropic and OpenAI options filter by slug prefix (anthropic/ or openai/).
        {' '}Click a legend item to hide or show that line.</p>

    </div>
  );
}
