'use client';

import { useEffect, useState } from 'react';
import CustomRangeInputs from './CustomRangeInputs';
import { CUSTOM_RANGE, filterDailyRange, filterWeeklyRange, addDaysIso, rangeStatus } from '../lib/customRange';
import {
  ComposedChart, Line, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  ScatterChart, Scatter, ZAxis, BarChart, AreaChart, Area, LabelList, ReferenceDot,
} from 'recharts';
import { projectQ4_2026, projectArrTrailing28, weeklyToDaily, linearFit } from './q4Projection';
import DatabricksPanel, { DBX_TABS, DBX_LOOKBACKS, isDbxTab, dbxBuildView, dbxCsvRows } from './DatabricksPanel';
import ProviderSpendPanel, { PS_LOOKBACKS, psCsvRows } from './ProviderSpendPanel';
import SentimentPanel from './SentimentPanel';
import ProviderModelSpendPanel, { pmsCsvRows } from './ProviderModelSpendPanel';
import OpenClosedPricingPanel, { ocpCsvRows } from './OpenClosedPricingPanel';

// One stroke width for every line series and trend line, matching the Provider Spend tab's
// dashed Total line (its maker lines were 2). Area outlines, bars and markers are unchanged.
const LINE_STROKE_WIDTH = 2.5;

const ARR_POINTS = {
  anthropic: [
    { date: '2025-01-01', arr: 1e9 },
    { date: '2025-05-31', arr: 3e9 },
    { date: '2025-10-15', arr: 7e9 },
    { date: '2025-12-31', arr: 9e9 },
    { date: '2026-02-12', arr: 14e9 },
    { date: '2026-03-15', arr: 19e9 },
    { date: '2026-04-06', arr: 30e9 },
    { date: '2026-05-28', arr: 47e9 },
    { date: '2026-09-30', arr: 71e9 },
    { date: '2026-10-31', arr: 81e9 },
  ],
  openai: [
    { date: '2024-12-31', arr: 6e9 },
    { date: '2025-06-10', arr: 10e9 },
    { date: '2025-12-31', arr: 20e9 },
    { date: '2026-02-28', arr: 25e9 },
    { date: '2026-08-14', arr: 40e9 },
    { date: '2026-09-30', arr: 50e9 },
    { date: '2026-11-30', arr: 50e9, unverified: true },
  ],
};

// OpenAI quarterly revenue ESTIMATES for the OpenRouter Correlation tab,
// Quarterly revenue mode. Hard-coded third-party / press figures, not official
// reported numbers; replace each one with official reported revenue when
// available. Stored in $B (revenue_usd_b), the same unit as
// data/ramp/anthropic_quarterly_revenue.json, because the Y-axis reads $B.
// Quarter end, revenue, source:
//   2023-03-31   $100M   The Latent estimate
//   2023-06-30   $180M   The Latent estimate
//   2023-09-30   $270M   The Latent estimate
//   2023-12-31   $420M   The Latent estimate
//   2024-03-31   $580M   The Latent estimate
//   2024-06-30   $820M   The Latent estimate
//   2024-09-30  $1,040M  The Latent estimate
//   2024-12-31  $1,260M  The Latent estimate
//   2025-03-31  $1,900M  The Latent estimate
//   2025-06-30  $2,400M  The Latent estimate
//   2025-09-30  $3,800M  Danske estimate
//   2025-12-31  $4,900M  Danske estimate
//   2026-03-31  $5,700M  Press / investor figure
//   2026-06-30  $6,700M  Press / investor figure
//   2026-09-30 $10,000M  CFO interview
const OPENAI_QUARTERLY_REVENUE_ESTIMATES = [
  { quarter: '2023-Q1', revenue_usd_b: 0.1, source: 'The Latent estimate' },
  { quarter: '2023-Q2', revenue_usd_b: 0.18, source: 'The Latent estimate' },
  { quarter: '2023-Q3', revenue_usd_b: 0.27, source: 'The Latent estimate' },
  { quarter: '2023-Q4', revenue_usd_b: 0.42, source: 'The Latent estimate' },
  { quarter: '2024-Q1', revenue_usd_b: 0.58, source: 'The Latent estimate' },
  { quarter: '2024-Q2', revenue_usd_b: 0.82, source: 'The Latent estimate' },
  { quarter: '2024-Q3', revenue_usd_b: 1.04, source: 'The Latent estimate' },
  { quarter: '2024-Q4', revenue_usd_b: 1.26, source: 'The Latent estimate' },
  { quarter: '2025-Q1', revenue_usd_b: 1.9, source: 'The Latent estimate' },
  { quarter: '2025-Q2', revenue_usd_b: 2.4, source: 'The Latent estimate' },
  { quarter: '2025-Q3', revenue_usd_b: 3.8, source: 'Danske estimate' },
  { quarter: '2025-Q4', revenue_usd_b: 4.9, source: 'Danske estimate' },
  { quarter: '2026-Q1', revenue_usd_b: 5.7, source: 'Press / investor figure' },
  { quarter: '2026-Q2', revenue_usd_b: 6.7, source: 'Press / investor figure' },
  { quarter: '2026-Q3', revenue_usd_b: 10.0, source: 'CFO interview' },
];

// Pairs OpenAI quarterly revenue estimates with OpenAI quarterly OpenRouter
// spend (sum of daily estimated spend in the quarter). Quarters without spend
// data are dropped, same as the Anthropic pairing.
function pairOpenAiQuarterlyRevenue(openaiQuarterSpend) {
  const points = [];
  for (const r of OPENAI_QUARTERLY_REVENUE_ESTIMATES) {
    const q = (openaiQuarterSpend || {})[r.quarter];
    if (!q) continue;
    points.push({
      quarter: r.quarter,
      provider: 'openai',
      spend: q.spend,
      days: q.days,
      revenue: Number(r.revenue_usd_b),
      estimate: true,
      source: r.source,
      id: `openai:${r.quarter}`,
    });
  }
  return points.sort((a, b) => a.quarter.localeCompare(b.quarter));
}

// Fixed colors for the OpenAI GPT Astra series on Model Mix by Provider, so each release
// keeps its color regardless of rank. Chosen to differ from MODEL_COLORS.
const ASTRA_COLORS = {
  'gpt-6-astra-20260903': '#38bdf8',
  'gpt-6.2-astra-20261117': '#facc15',
  'gpt-6.3-astra-20261211': '#fb7185',
};
const MODEL_COLORS = [
  '#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6',
  '#1abc9c', '#e67e22', '#34495e', '#95a5a6', '#d35400',
  '#16a085', '#8e44ad',
];

// Open-Weight Share (State of AI 2026 Fig. IV.1 style): two stacked bands.
const OW_OPEN_COLOR = '#8b5cf6';
const OW_CLOSED_COLOR = '#d1d5db';
const OW_LAB_COLORS = {
  DeepSeek: '#4f46e5', 'Z.ai': '#0ea5e9', Moonshot: '#14b8a6', Qwen: '#f59e0b', MiniMax: '#ef4444',
  Tencent: '#22c55e', NVIDIA: '#76b900', Xiaomi: '#f97316', 'Other open': '#a78bfa',
};
const owCell = { padding: '4px 10px', borderBottom: '1px solid #ccc', textAlign: 'left' };
const owNum = { ...owCell, textAlign: 'right' };

const PROVIDER_COLORS = {
  deepseek: '#e74c3c',
  openai: '#3498db',
  anthropic: '#9b59b6',
  google: '#f39c12',
  meta: '#2ecc71',
  'z-ai': '#1abc9c',
  tencent: '#e67e22',
  moonshotai: '#34495e',
  minimax: '#d35400',
  'x-ai': '#ec4899', // pink: black was unreadable on the dark background
  nvidia: '#16a085',
  xiaomi: '#8e44ad',
  stepfun: '#27ae60',
  qwen: '#2980b9',
  mistralai: '#c0392b',
  other: '#95a5a6',
};

const RAMP_TAB_DATASETS = {
  'ramp-adoption': 'adoption',
  'ramp-spend-per-employee': 'spend-per-employee',
  'ramp-token-spend': 'token-spend-share',
  'ramp-token-volume': 'token-volume-share',
  'ramp-ai-share': 'ai-share-of-spend',
  'ramp-token-prices': 'token-prices',
  'ramp-corr': 'anthropic-token-spend-quarterly',
  'ramp-cross': 'token-spend-index',
};

function rampDatasetFor(tab, tokenMode = 'share') {
  if (tab === 'ramp-token-spend') return tokenMode === 'index' ? 'token-spend-index' : 'token-spend-share';
  if (tab === 'ramp-token-volume') return tokenMode === 'index' ? 'token-volume-index' : 'token-volume-share';
  return RAMP_TAB_DATASETS[tab];
}

function isRampShareRow(row) {
  return Boolean(row && typeof row.date === 'string' && row.maker != null && row.share != null && Number.isFinite(Number(row.share)));
}

function isRampIndexRow(row) {
  return Boolean(row && typeof row.date === 'string' && row.maker != null && row.value != null && Number.isFinite(Number(row.value)));
}

function isRampQuarterIndexRow(row) {
  return Boolean(row && typeof row.quarter === 'string' && row.quarter.length >= 6 && row.index != null && Number.isFinite(Number(row.index)));
}

function isRampTrailing28Row(row) {
  return Boolean(row && typeof row.date === 'string' && row.index != null && Number.isFinite(Number(row.index)));
}

function isRampRevenueRow(row) {
  return Boolean(row && typeof row.quarter === 'string' && row.revenue_usd_b != null && Number.isFinite(Number(row.revenue_usd_b)));
}

function pearsonR(points, xKey, yKey) {
  const pts = (points || []).filter(p => p && Number.isFinite(Number(p[xKey])) && Number.isFinite(Number(p[yKey])));
  const n = pts.length;
  if (n < 2) return null;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0, sumYY = 0;
  for (const p of pts) {
    const x = Number(p[xKey]);
    const y = Number(p[yKey]);
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
    sumYY += y * y;
  }
  const den = Math.sqrt((n * sumXX - sumX * sumX) * (n * sumYY - sumY * sumY));
  if (!den) return null;
  return (n * sumXY - sumX * sumY) / den;
}

function scatterTrend(points, xKey, yKey, outYKey = 'trend') {
  const pts = (points || []).filter(p => p && Number.isFinite(Number(p[xKey])) && Number.isFinite(Number(p[yKey])));
  if (pts.length < 2) return [];
  const n = pts.length;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (const p of pts) {
    const x = Number(p[xKey]);
    const y = Number(p[yKey]);
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }
  const denom = n * sumXX - sumX * sumX;
  if (!denom) return [];
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const xs = pts.map(p => Number(p[xKey]));
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  return [
    { [xKey]: minX, [outYKey]: intercept + slope * minX },
    { [xKey]: maxX, [outYKey]: intercept + slope * maxX },
  ];
}

function pairArrWithTrailing28(arrPoints, trailing) {
  const series = (trailing || []).filter(isRampTrailing28Row).slice().sort((a, b) => a.date.localeCompare(b.date));
  return (arrPoints || []).map(p => {
    if (!p || typeof p.date !== 'string' || p.arr == null || !Number.isFinite(Number(p.arr))) return null;
    const prior = series.filter(t => t.date <= p.date).pop();
    if (!prior) return null;
    return { date: p.date, week_end: prior.date, index: Number(prior.index), arr: Number(p.arr) };
  }).filter(Boolean);
}

function pairRevenueWithQuarterly(revenue, quarterly) {
  const byQ = Object.fromEntries((revenue || []).filter(isRampRevenueRow).map(r => [r.quarter, r]));
  return (quarterly || []).filter(isRampQuarterIndexRow).map(q => {
    const r = byQ[q.quarter];
    if (!r) return null;
    return { quarter: q.quarter, index: Number(q.index), revenue: Number(r.revenue_usd_b) };
  }).filter(Boolean);
}

function mergeDailySpend(volJson, priceJson, provider) {
  const priceMap = Object.fromEntries(((priceJson && priceJson.daily) || []).map(p => [p.date, p]));
  const arrMap = Object.fromEntries((ARR_POINTS[provider] || []).map(p => [p.date, p.arr]));
  const merged = ((volJson && volJson.daily) || []).map(d => {
    const avgInput = priceMap[d.date]?.avg_input ?? null;
    const avgOutput = priceMap[d.date]?.avg_output ?? null;
    const blended = (avgInput != null && avgOutput != null) ? avgInput * 0.75 + avgOutput * 0.25 : null;
    const spend = (blended != null && d.tokens) ? (d.tokens / 1e6) * blended : null;
    return { ...d, avg_input: avgInput, avg_output: avgOutput, blended_price: blended, spend, arr: arrMap[d.date] ?? null };
  });
  const spends = merged.map(d => d.spend || 0);
  const t28 = []; let sum = 0; const q = [];
  for (let i = 0; i < spends.length; i++) {
    sum += spends[i]; q.push(spends[i]);
    if (q.length > 28) sum -= q.shift();
    t28.push(q.length === 28 ? sum / 28 : null);
  }
  merged.forEach((d, i) => { d.trailing28_spend = t28[i]; });
  return merged;
}

// Cross-Source Comparison: align OpenRouter daily estimated spend (dollars) with
// Ramp's weekly token-spend index (keyed by week-ending date). One point per
// Ramp week: Ramp's weekly index vs OpenRouter daily spend summed over the 7
// days ending on that date (week-ending minus 6 through week-ending).
function isoAddDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function alignCrossSource(orDaily, rampRows, maker) {
  const spendByDate = {};
  for (const d of orDaily || []) {
    if (d && typeof d.date === 'string' && d.spend != null && Number.isFinite(Number(d.spend))) spendByDate[d.date] = Number(d.spend);
  }
  const weeks = (rampRows || [])
    .filter(r => isRampIndexRow(r) && r.maker === maker)
    .sort((a, b) => a.date.localeCompare(b.date));
  const points = [];
  const skipped = [];
  for (const w of weeks) {
    let sum = 0;
    let have = 0;
    for (let i = 0; i < 7; i++) {
      const v = spendByDate[isoAddDays(w.date, -i)];
      if (v != null) { sum += v; have += 1; }
    }
    if (have < 7) { skipped.push({ date: w.date, days: have }); continue; }
    points.push({ date: w.date, weekStart: isoAddDays(w.date, -6), orSpend: sum, rampIndex: Number(w.value), id: `${maker}:${w.date}` });
  }
  return { points, skipped, rampWeeks: weeks.length };
}

function formatUsdCompact(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + n.toFixed(0);
}

function calendarQuarter(date) {
  const y = date.slice(0, 4);
  const m = Number(date.slice(5, 7));
  return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
}

function sumSpendByQuarter(rows) {
  const out = {};
  for (const d of rows || []) {
    if (!d || typeof d.date !== 'string' || d.spend == null || !Number.isFinite(Number(d.spend))) continue;
    const q = calendarQuarter(d.date);
    if (!out[q]) out[q] = { spend: 0, days: 0 };
    out[q].spend += Number(d.spend);
    out[q].days += 1;
  }
  return out;
}

function pairQuarterlyRevenue(revenue, rowsByProvider) {
  const points = [];
  for (const r of (revenue || []).filter(isRampRevenueRow)) {
    for (const provider of Object.keys(rowsByProvider)) {
      const q = (rowsByProvider[provider] || {})[r.quarter];
      if (!q) continue;
      points.push({
        quarter: r.quarter,
        provider,
        spend: q.spend,
        days: q.days,
        revenue: Number(r.revenue_usd_b),
        id: `${provider}:${r.quarter}`,
      });
    }
  }
  return points.sort((a, b) => a.quarter.localeCompare(b.quarter));
}

function formatCorrR(r) {
  if (r == null || !Number.isFinite(r)) return null;
  return r.toFixed(3);
}

const RAMP_MAKER_COLORS = {
  anthropic: PROVIDER_COLORS.anthropic,
  openai: PROVIDER_COLORS.openai,
  google: PROVIDER_COLORS.google,
  meta: PROVIDER_COLORS.meta,
  minimax: PROVIDER_COLORS.minimax,
  moonshot: PROVIDER_COLORS.moonshotai,
  nvidia: PROVIDER_COLORS.nvidia,
  xai: '#ec4899', // pink: near-black was unreadable on the dark background
  deepseek: PROVIDER_COLORS.deepseek,
  alibaba: PROVIDER_COLORS.qwen,
  zhipu: PROVIDER_COLORS['z-ai'],
  cursor: '#e67e22',
  'thinking-machines-lab': '#8e44ad',
  typesafe: '#27ae60',
  other: PROVIDER_COLORS.other,
};

const RAMP_MAKER_LABELS = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  meta: 'Meta',
  minimax: 'MiniMax',
  moonshot: 'Moonshot',
  nvidia: 'NVIDIA',
  xai: 'xAI',
  deepseek: 'DeepSeek',
  alibaba: 'Alibaba',
  zhipu: 'Zhipu',
  cursor: 'Cursor',
  'thinking-machines-lab': 'Thinking Machines Lab',
  typesafe: 'Typesafe',
  other: 'Other',
};


const Q4_FLAT_COLOR = '#f1c40f';
const Q4_GROWTH_COLOR = '#2ecc71';

function formatIsoDate(iso) {
  if (!iso) return '—';
  return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

// Hollow diamond for the flat-hold projected marker.
function HollowDiamond(props) {
  const { cx, cy } = props;
  if (cx == null || cy == null) return null;
  const r = 9;
  return <path d={`M${cx},${cy - r}L${cx + r},${cy}L${cx},${cy + r}L${cx - r},${cy}Z`} fill="none" stroke={Q4_FLAT_COLOR} strokeWidth={2.5} />;
}

// Filled star for the trailing-2wk growth projected marker.
function FilledStar(props) {
  const { cx, cy } = props;
  if (cx == null || cy == null) return null;
  const outer = 10, inner = 4.2;
  let d = '';
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    d += `${i === 0 ? 'M' : 'L'}${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
  }
  return <path d={d + 'Z'} fill={Q4_GROWTH_COLOR} stroke="#0f172a" strokeWidth={1} />;
}

// Builds the two projected Q4 2026 markers on a quarterly-revenue scatter.
// X = projected Q4 spend in the chart's X units, Y = revenue predicted by the
// chart's own regression line at that X (so each marker sits on the trend line).
function q4ProjectionMarkers(fit, flatX, growthX, xKey, provider = 'anthropic') {
  if (!fit) return [];
  const mk = (x, scenario, key) => (x != null && Number.isFinite(x)
    ? { [xKey]: x, revenue: fit.intercept + fit.slope * x, provider, quarter: `Q4 2026 (projected, ${scenario})`, projected: true, scenario: key, label: `Q4 2026 (projected): ${scenario}` }
    : null);
  return [mk(flatX, 'flat hold', 'flat'), mk(growthX, 'trailing-2wk growth', 'growth')].filter(Boolean);
}

// Single-line label for a projected marker (recharts would otherwise wrap the
// text to the symbol width).
function Q4MarkerLabel({ x, y, width, height, value, color, dx = 0, dy = 0 }) {
  if (x == null || y == null || !value) return null;
  const cx = Number(x) + Number(width || 0) / 2;
  const cy = Number(y) + Number(height || 0) / 2;
  return (
    <text x={cx + dx} y={cy + dy} textAnchor="end" fill={color} fontSize={11} fontWeight={600}>{value}</text>
  );
}

function trendFromFit(fit, xKey, yKey, xs) {
  const vals = (xs || []).filter(x => Number.isFinite(x));
  if (!fit || vals.length < 2) return [];
  const minX = Math.min(...vals);
  const maxX = Math.max(...vals);
  return [
    { [xKey]: minX, [yKey]: fit.intercept + fit.slope * minX },
    { [xKey]: maxX, [yKey]: fit.intercept + fit.slope * maxX },
  ];
}

// Revenue implied by a quarterly-revenue trend fit at a projected Q4 X value.
function impliedQ4Revenue(fit, x) {
  if (!fit || x == null || !Number.isFinite(Number(x))) return null;
  return fit.intercept + fit.slope * Number(x);
}

// Variance of a reported value from the trend line at the point's X:
// (reported - trend-implied) / trend-implied, as a percentage. Null when undefined.
function varianceFromTrendPct(reported, implied) {
  if (reported == null || implied == null) return null;
  const r = Number(reported), i = Number(implied);
  if (!Number.isFinite(r) || !Number.isFinite(i) || i === 0) return null;
  return ((r - i) / i) * 100;
}

function formatSignedPct(v, digits = 1) {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}%`;
}

// Table under the projection box on the OpenRouter Correlation tab: one row per
// plotted point for Anthropic and OpenAI, in the current mode (ARR or quarterly
// revenue). Each row's trend-implied value uses that company's own trend fit, the
// same OLS line the chart draws for that company.
function CorrVarianceTable({ mode, rowsByProvider }) {
  const isRevenue = mode === 'revenue';
  const cell = { padding: '4px 10px', borderBottom: '1px solid #334155', textAlign: 'left' };
  const num = { ...cell, textAlign: 'right', whiteSpace: 'nowrap' };
  const metric = v => (v == null || !Number.isFinite(v) ? '—' : isRevenue ? '$' + v.toFixed(3) + 'B' : '$' + (v / 1e9).toFixed(2) + 'B');
  const signedMetric = v => {
    if (v == null || !Number.isFinite(v)) return '—';
    const sign = v > 0 ? '+' : v < 0 ? '−' : '';
    return sign + (isRevenue ? '$' + Math.abs(v).toFixed(3) + 'B' : '$' + (Math.abs(v) / 1e9).toFixed(2) + 'B');
  };
  const rows = [];
  for (const prov of ['anthropic', 'openai']) {
    const { points, fit } = rowsByProvider[prov] || {};
    for (const p of (points || []).slice().sort((a, b) => String(isRevenue ? a.quarter : a.date).localeCompare(String(isRevenue ? b.quarter : b.date)))) {
      const y = Number(isRevenue ? p.revenue : p.arr);
      const implied = fit ? fit.intercept + fit.slope * Number(p.spend) : null;
      rows.push({
        key: p.id || `${prov}:${isRevenue ? p.quarter : p.date}`,
        provider: prov === 'openai' ? 'OpenAI' : 'Anthropic',
        color: prov === 'openai' ? '#3498db' : '#e74c3c',
        quarter: isRevenue ? p.quarter : calendarQuarter(p.date),
        date: isRevenue ? null : p.date,
        spend: Number(p.spend),
        y, implied,
        diff: implied == null ? null : y - implied,
        pct: varianceFromTrendPct(y, implied),
        unverified: !!p.unverified,
        estimate: !!p.estimate,
      });
    }
  }
  if (!rows.length) return null;
  const metricName = isRevenue ? 'Quarterly revenue' : 'ARR';
  return (
    <div style={{ marginTop: 16 }} data-testid="corr-variance-table">
      <h4 style={{ margin: '0 0 6px 0' }}>
        {rowsByProvider.openai ? 'OpenAI' : 'Anthropic'} variance from trend by {isRevenue ? 'quarter' : 'ARR date'}: {metricName} vs trend-implied {metricName}
      </h4>
      <table style={{ borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0' }}>
        <thead>
          <tr>
            <th style={cell}>Company</th>
            <th style={cell}>{isRevenue ? 'Quarter' : 'Quarter (ARR date)'}</th>
            <th style={num}>OpenRouter spend{isRevenue ? ' (quarter sum)' : ' (28-day trailing avg/day)'}</th>
            <th style={num}>{metricName}</th>
            <th style={num}>Trend-implied {isRevenue ? metricName.toLowerCase() : metricName}</th>
            <th style={num}>Dollar variance</th>
            <th style={num}>Percent variance from trend</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.key}>
              <td style={{ ...cell, color: r.color, fontWeight: 600 }}>{r.provider}</td>
              <td style={cell}>{r.quarter}{r.date ? ` (${r.date})` : ''}{r.unverified ? ' *' : ''}{r.estimate ? ' †' : ''}</td>
              <td style={num}>{'$' + (r.spend / 1e6).toFixed(2) + 'M'}</td>
              <td style={num}>{metric(r.y)}</td>
              <td style={num}>{metric(r.implied)}</td>
              <td style={num}>{signedMetric(r.diff)}</td>
              <td style={num}>{formatSignedPct(r.pct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 6 }}>
        Trend-implied value = the selected company&apos;s linear (OLS) trend line, the line drawn on the chart, evaluated at the row&apos;s OpenRouter spend. Dollar variance = reported − trend-implied; percent variance = dollar variance ÷ trend-implied. Points removed by clicking a dot are left out, exactly as in the chart&apos;s fit.
        {!isRevenue && ' ARR points are dated observations, not quarterly totals, so there can be more than one row per quarter; the ARR date is shown in parentheses. * = unverified news report.'}
        {isRevenue && ' OpenAI quarterly revenue figures are third-party estimates (†), not official reported revenue.'}
        {' '}Projected markers (Q4 2026 in revenue mode, ARR at Dec 31, 2026 in ARR mode) are not listed: they sit on the trend line by construction, so their variance is zero.
      </p>
    </div>
  );
}

// Projected ARR markers on the ARR scatter. X = projected trailing 28-day average
// daily spend as of Dec 31, 2026; Y = ARR implied by the company's ARR trend line at
// that X, so each marker sits on the trend line. Separate from the historical points.
function arrProjectionMarkers(fit, flatX, growthX, provider) {
  if (!fit) return [];
  const mk = (x, scenario, key) => (x != null && Number.isFinite(x)
    ? { spend: x, arr: fit.intercept + fit.slope * x, provider, date: `Dec 31, 2026 (projected, ${scenario})`, projected: true, scenario: key, label: `ARR Dec 31, 2026 (projected): ${scenario}` }
    : null);
  return [mk(flatX, 'flat hold', 'flat'), mk(growthX, 'trailing-2wk growth', 'growth')].filter(Boolean);
}

// ARR-mode counterpart of Q4ProjectionPanel: projected ARR as of Dec 31, 2026 for
// both scenarios, converted from the projected trailing 28-day spend with the
// company's ARR trend line (fit on historical ARR points only).
function ArrProjectionPanel({ proj, flatArr, growthArr, fitPoints, company }) {
  if (!proj) return null;
  const fmtB = (v) => (v == null || !Number.isFinite(Number(v)) ? '—' : '$' + (Number(v) / 1e9).toFixed(2) + 'B');
  const fmtM = (v) => (v == null || !Number.isFinite(Number(v)) ? '—' : '$' + (Number(v) / 1e6).toFixed(2) + 'M');
  const pct = proj.growth != null ? `${proj.growth >= 0 ? '+' : ''}${(proj.growth * 100).toFixed(1)}%` : '—';
  return (
    <div data-testid="arr-projection-panel" style={{ marginTop: 12, padding: '10px 14px', background: '#1e293b', border: '1px solid #334155', borderRadius: 8, color: '#e2e8f0', fontSize: 13 }}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>
        Projected {company} ARR as of Dec 31, 2026 <span style={{ fontWeight: 400, color: '#94a3b8' }}>· from estimated OpenRouter spend, converted with the ARR trend line</span>
      </div>
      <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', fontSize: 15 }}>
        <div><span style={{ color: Q4_FLAT_COLOR }}>◇</span> (a) Flat hold: <b>{fmtB(flatArr)} projected ARR</b></div>
        <div><span style={{ color: Q4_GROWTH_COLOR }}>★</span> (b) Trailing-2wk growth: <b>{fmtB(growthArr)} projected ARR</b></div>
      </div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 6, color: '#cbd5e1', fontSize: 12 }}>
        <span>Data through {formatIsoDate(proj.latestDate)}</span>
        <span>{proj.daysRemaining} days remaining to Dec 31 after latest data</span>
        <span>Trailing-14-day YoY growth: {pct}</span>
        <span>Projected trailing 28-day spend at Dec 31: flat {fmtM(proj.flatX)}, growth {fmtM(proj.growthX)}</span>
      </div>
      <div style={{ marginTop: 6, color: '#94a3b8', fontSize: 11, lineHeight: 1.4 }}>
        Target: ARR as of Dec 31, 2026 (end of Q4). The ARR chart&apos;s X is the trailing 28-day average daily estimated OpenRouter spend, so each scenario projects that average over {formatIsoDate(proj.windowStart)} to Dec 31, 2026: actual daily spend through the latest data, then projected days. (a) Flat hold carries the latest daily value through Dec 31. (b) Trailing-2wk growth: g = last 14 days vs the same 14 dates a year earlier; each remaining day = that date&apos;s value one year earlier × (1 + g). Each projected X is converted to ARR with the ARR trend line fit on the {fitPoints != null ? fitPoints + ' ' : ''}historical ARR points only (projected points are excluded from the fit). Not reported ARR. Recomputed from the loaded data on every load.
      </div>
    </div>
  );
}

// Bottom panel on the correlation tabs: projected Q4 2026 Anthropic QUARTERLY
// REVENUE in $B for both scenarios. Each projected Q4 spend/index total is
// converted with the quarterly-revenue trend fit (reported quarterly revenue vs
// quarterly spend/index), which is fit on historical quarters only.
function Q4ProjectionPanel({ proj, flatRevenueB, growthRevenueB, fitPoints, sourceLabel, company = 'Anthropic', estimateNote = null }) {
  if (!proj) return null;
  const fmtB = (v) => (v == null || !Number.isFinite(Number(v)) ? '—' : '$' + Number(v).toFixed(2) + 'B');
  const pct = proj.growth != null ? `${proj.growth >= 0 ? '+' : ''}${(proj.growth * 100).toFixed(1)}%` : '—';
  return (
    <div style={{ marginTop: 12, padding: '10px 14px', background: '#1e293b', border: '1px solid #334155', borderRadius: 8, color: '#e2e8f0', fontSize: 13 }}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>
        Projected Q4 2026 {company} quarterly revenue <span style={{ fontWeight: 400, color: '#94a3b8' }}>· from {sourceLabel}, converted with the quarterly-revenue trend line</span>
      </div>
      <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', fontSize: 15 }}>
        <div><span style={{ color: Q4_FLAT_COLOR }}>◇</span> (a) Flat hold: <b>{fmtB(flatRevenueB)} projected Q4 revenue</b></div>
        <div><span style={{ color: Q4_GROWTH_COLOR }}>★</span> (b) Trailing-2wk growth: <b>{fmtB(growthRevenueB)} projected Q4 revenue</b></div>
      </div>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 6, color: '#cbd5e1', fontSize: 12 }}>
        <span>Data through {formatIsoDate(proj.latestDate)}</span>
        <span>{proj.daysRemaining} days remaining in Q4 after latest data</span>
        <span>Trailing-14-day YoY growth: {pct}</span>
      </div>
      <div style={{ marginTop: 6, color: '#94a3b8', fontSize: 11, lineHeight: 1.4 }}>
        (a) Flat hold carries the latest daily value through Dec 31. (b) Trailing-2wk growth: g = last 14 days vs the same 14 dates a year earlier; each remaining day = that date's value one year earlier × (1 + g). Each projected Q4 total is converted to quarterly revenue with the trend line fit on the {fitPoints != null ? fitPoints + ' ' : ''}historical quarterly revenue points only (projected Q4 points are excluded from the fit). Not reported revenue.{estimateNote ? ' ' + estimateNote : ''} Recomputed from the loaded data on every load.
      </div>
    </div>
  );
}

const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c', '#e67e22', '#34495e'];

const ADOPTION_COLORS = {
  all: '#2563eb',
  Anthropic: PROVIDER_COLORS.anthropic,
  OpenAI: PROVIDER_COLORS.openai,
  xAI: '#ec4899', // pink: near-black was unreadable on the dark background
  DeepSeek: PROVIDER_COLORS.deepseek,
  'Mistral AI': PROVIDER_COLORS.mistralai,
};

const ADOPTION_LABELS = {
  all: 'Overall',
  Anthropic: 'Anthropic',
  OpenAI: 'OpenAI',
  xAI: 'xAI',
  DeepSeek: 'DeepSeek',
  'Mistral AI': 'Mistral AI',
};

const SPEND_SERIES = [
  { key: 'median', label: 'Median', color: '#2563eb' },
  { key: 'p90', label: '90th percentile', color: '#f39c12' },
  { key: 'top10', label: 'Top 10% median', color: '#9b59b6' },
  { key: 'p99', label: '99th percentile', color: '#e67e22' },
  { key: 'top1', label: 'Top 1% median', color: '#e74c3c' },
];

function isRampTab(tab) {
  return Boolean(RAMP_TAB_DATASETS[tab]);
}

function pivotRampRows(rows, keyField, valueField) {
  const byDate = new Map();
  const keys = [];
  const seen = new Set();
  for (const row of rows || []) {
    if (!row || typeof row.date !== 'string') continue;
    if (!byDate.has(row.date)) byDate.set(row.date, { date: row.date });
    const key = row[keyField];
    byDate.get(row.date)[key] = row[valueField];
    if (key != null && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return { rows: Array.from(byDate.values()).sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))), keys };
}

function groupTinyMakers(wideRows, makers, threshold = 1) {
  if (!wideRows.length) return { rows: wideRows, keys: makers };
  const keep = [];
  const rest = [];
  for (const m of makers) {
    const max = Math.max(...wideRows.map(r => Number(r[m]) || 0));
    if (max >= threshold) keep.push(m);
    else rest.push(m);
  }
  const last = wideRows[wideRows.length - 1];
  keep.sort((a, b) => (Number(last[b]) || 0) - (Number(last[a]) || 0));
  const rows = wideRows.map(r => {
    const out = { date: r.date };
    keep.forEach(k => { out[k] = Number(r[k]) || 0; });
    if (rest.length) out.other = rest.reduce((sum, k) => sum + (Number(r[k]) || 0), 0);
    return out;
  });
  return { rows, keys: rest.length ? [...keep, 'other'] : keep };
}

// For absolute index series, group makers whose peak share of the weekly
// total stays under the threshold (same 1% rule as the share charts).
// Missing weeks are left as gaps rather than zeros so lines do not dip to 0.
function groupTinyMakersByPeakShare(wideRows, makers, threshold = 1) {
  if (!wideRows.length) return { rows: wideRows, keys: makers };
  const keep = [];
  const rest = [];
  for (const m of makers) {
    const maxShare = Math.max(...wideRows.map(r => {
      const total = makers.reduce((sum, k) => sum + (Number(r[k]) || 0), 0);
      return total === 0 ? 0 : ((Number(r[m]) || 0) / total) * 100;
    }));
    if (maxShare >= threshold) keep.push(m);
    else rest.push(m);
  }
  const last = wideRows[wideRows.length - 1];
  keep.sort((a, b) => (Number(last[b]) || 0) - (Number(last[a]) || 0));
  const rows = wideRows.map(r => {
    const out = { date: r.date };
    keep.forEach(k => {
      if (r[k] != null) out[k] = Number(r[k]);
    });
    if (rest.length && rest.some(k => r[k] != null)) {
      out.other = rest.reduce((sum, k) => sum + (Number(r[k]) || 0), 0);
    }
    return out;
  });
  return { rows, keys: rest.length ? [...keep, 'other'] : keep };
}

function latestSeriesDate(rows) {
  if (!rows || !rows.length) return null;
  return rows.reduce((max, r) => (r.date > max ? r.date : max), rows[0].date);
}

// Cutoff is measured from each dataset's latest date, not today, so lagged
// Ramp series still show a full 90/180/365-day window.
function lookbackCutoff(latestDate, days) {
  if (!latestDate || days === 'all' || days == null || days === '') return null;
  if (days === 'since2025') return '2025-01-01';
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return null;
  const d = new Date(`${latestDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

function filterRowsByLookback(rows, days, range = null) {
  if (!rows || !rows.length) return rows || [];
  if (days === CUSTOM_RANGE) return filterDailyRange(rows, range);
  const cutoff = lookbackCutoff(latestSeriesDate(rows), days);
  if (!cutoff) return rows;
  return rows.filter(r => r.date >= cutoff);
}

function legendItemKey(entry) {
  return entry?.dataKey ?? entry?.payload?.dataKey ?? null;
}

function formatUsd(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  return '$' + n.toLocaleString(undefined, { maximumFractionDigits: n >= 100 ? 0 : 2 });
}


const CATEGORY_COLORS = {
  programming: '#3498db',
  technology: '#2ecc71',
  roleplay: '#e74c3c',
  marketing: '#f39c12',
  science: '#9b59b6',
  translation: '#1abc9c',
  legal: '#e67e22',
  finance: '#27ae60',
  health: '#e84393',
  academia: '#8e44ad',
  trivia: '#95a5a6',
  unclassified: '#7f8c8d',
};

const MACRO_COLORS = {
  code: '#2980b9',
  data: '#27ae60',
  agent: '#8e44ad',
  general: '#e67e22',
  unclassified: '#7f8c8d',
};

function nearestSpend(data, targetDate) {
  if (!data.length) return null;
  const target = new Date(targetDate).getTime();
  let best = null;
  let bestDiff = Infinity;
  // Prefer a point that actually has trailing28_spend, but only if it's within ~45 days.
  // Otherwise fall back to the closest point that has any spend value.
  for (const d of data) {
    const t = new Date(d.date).getTime();
    const diff = Math.abs(t - target);
    if (d.trailing28_spend != null && diff < bestDiff && diff <= 45 * 86400000) {
      bestDiff = diff;
      best = d.trailing28_spend;
    }
  }
  if (best != null) return best;
  // Fallback: closest daily spend (scaled roughly to a 28-day window if needed)
  bestDiff = Infinity;
  let fallback = null;
  for (const d of data) {
    const t = new Date(d.date).getTime();
    const diff = Math.abs(t - target);
    if (diff < bestDiff && (d.spend != null || d.trailing28_spend != null)) {
      bestDiff = diff;
      fallback = d.trailing28_spend != null ? d.trailing28_spend : (d.spend || 0) * 28;
    }
  }
  return fallback;
}

function linearTrend(points) {
  if (points.length < 2) return [];
  const n = points.length;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (const p of points) {
    sumX += p.spend;
    sumY += p.arr;
    sumXY += p.spend * p.arr;
    sumXX += p.spend * p.spend;
  }
  const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
  const intercept = (sumY - slope * sumX) / n;
  const minX = Math.min(...points.map(p => p.spend));
  const maxX = Math.max(...points.map(p => p.spend));
  return [
    { spend: minX, trend: intercept + slope * minX },
    { spend: maxX, trend: intercept + slope * maxX },
  ];
}

// Consolidated Spend providers, in stack order.
const CONSOL_PROVIDERS = [
  { key: 'anthropic', label: 'Anthropic' },
  { key: 'openai', label: 'OpenAI' },
  { key: 'google', label: 'Google' },
];

function toPercent(data, keys) {
  if (!Array.isArray(data) || !Array.isArray(keys) || !keys.length) return data || [];
  return data.map(row => {
    const total = keys.reduce((sum, k) => sum + (Number(row[k]) || 0), 0);
    const out = { ...row };
    keys.forEach(k => {
      out[k] = total === 0 ? 0 : ((Number(row[k]) || 0) / total) * 100;
    });
    return out;
  });
}

function downloadCSV(filename, rows) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const csv = [
    headers.join(','),
    ...rows.map(r => headers.map(h => {
      const v = r[h];
      if (v == null) return '';
      if (typeof v === 'string' && v.includes(',')) return `"${v}"`;
      return v;
    }).join(','))
  ].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
}

export default function Dashboard() {
  const [source, setSource] = useState('openrouter');
  const [tab, setTab] = useState('volume');
  const [provider, setProvider] = useState('anthropic');
  const [categoryProvider, setCategoryProvider] = useState('total');
  const [days, setDays] = useState(90);
  // "Custom range" lookback (OpenRouter + Ramp sections that share `days`). While `days` is
  // 'custom', the tab fetches the full history (same request as "Since Jan 1 2025") and the
  // charts are filtered client-side to [customRange.start, customRange.end].
  const [customRange, setCustomRange] = useState({ start: '', end: '' });
  const daysFetch = days === CUSTOM_RANGE ? 'since2025' : days;
  const [showPrice, setShowPrice] = useState(false);
  const [data, setData] = useState([]);
  const [consolidatedData, setConsolidatedData] = useState([]);
  // Consolidated Spend provider multi-select (Anthropic, OpenAI, Google). All three by default.
  const [consolProviders, setConsolProviders] = useState({ anthropic: true, openai: true, google: true });
  const [modelDaily, setModelDaily] = useState([]);
  const [modelKeys, setModelKeys] = useState([]);
  const [modelLabels, setModelLabels] = useState({});
  const [modelDebug, setModelDebug] = useState(null);
  const [categoryWeekly, setCategoryWeekly] = useState([]);
  const [categoryKeys, setCategoryKeys] = useState([]);
  const [macroWeekly, setMacroWeekly] = useState([]);
  const [macroKeys, setMacroKeys] = useState([]);
  const [owWeekly, setOwWeekly] = useState([]);
  const [owLabs, setOwLabs] = useState([]);
  const [owLabsWeekly, setOwLabsWeekly] = useState([]);
  const [owExcl, setOwExcl] = useState(null);
  // Open-Weight Share tab: 'token' (existing per-provider token share) or 'spend'
  // (estimated list-price ceiling spend share, Open-weight vs Closed vs Other).
  const [owMetric, setOwMetric] = useState('token');
  const [owSummary, setOwSummary] = useState([]);
  const [providerDaily, setProviderDaily] = useState([]);
  const [providerKeys, setProviderKeys] = useState([]);
  const [modelByProviderDaily, setModelByProviderDaily] = useState([]);
  const [modelByProviderKeys, setModelByProviderKeys] = useState([]);
  const [modelByProviderLabels, setModelByProviderLabels] = useState({});
  const [modelByProvider, setModelByProvider] = useState('deepseek');
  const [availableProviders, setAvailableProviders] = useState([]);
  const [showPercent, setShowPercent] = useState(false);
  const [hiddenPoints, setHiddenPoints] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [rampData, setRampData] = useState([]);
  const [rampNote, setRampNote] = useState('');
  const [rampMeta, setRampMeta] = useState(null);
  const [rampLogScale, setRampLogScale] = useState(false);
  const [rampShowExtremes, setRampShowExtremes] = useState(false);
  const [rampTokenMode, setRampTokenMode] = useState('share');
  const [rampCorrMode, setRampCorrMode] = useState('arr');
  const [orCorrMode, setOrCorrMode] = useState('arr');
  const [corrSpend, setCorrSpend] = useState({ anthropic: [], openai: [] });
  const [corrRevenue, setCorrRevenue] = useState([]);
  const [rampTrailing28, setRampTrailing28] = useState([]);
  const [rampRevenue, setRampRevenue] = useState([]);
  const [rampWeeklyAnthropic, setRampWeeklyAnthropic] = useState([]);
  const [crossOrDaily, setCrossOrDaily] = useState({ anthropic: [], openai: [] });
  // Databricks master tab. Own provider/lookback state so the shared Ramp/OpenRouter `days`
  // options (90/180/365/since 2025) are untouched; lookback here is in weeks.
  const [dbxData, setDbxData] = useState(null);
  const [sentimentData, setSentimentData] = useState(null);
  const [dbxProvider, setDbxProvider] = useState('all');
  const [dbxLookback, setDbxLookback] = useState(12);
  const [dbxOssMetric, setDbxOssMetric] = useState('token');
  // OpenRouter Provider Spend sub-tab. Own maker/lookback state so the shared `days`
  // options on the other OpenRouter tabs are untouched; lookback here is 12/26/52 weeks or since 2025.
  const [psData, setPsData] = useState(null);
  const [psProvider, setPsProvider] = useState('all');
  const [psLookback, setPsLookback] = useState('84');
  const [psGroup, setPsGroup] = useState('makers');
  const [pmsData, setPmsData] = useState(null);
  const [pmsLookback, setPmsLookback] = useState('84');
  // Provider Spend / Provider Model Spend lookbacks: custom range fetches the full history.
  const [psCustomRange, setPsCustomRange] = useState({ start: '', end: '' });
  const [pmsCustomRange, setPmsCustomRange] = useState({ start: '', end: '' });
  const [ocpData, setOcpData] = useState(null);
  const [ocpLookback, setOcpLookback] = useState('since2025');
  const [ocpCustomRange, setOcpCustomRange] = useState({ start: '', end: '' });
  const [pmsSelection, setPmsSelection] = useState({ selected: [], grain: 'daily' });

  const [visible, setVisible] = useState({
    tokens: true, trailing7: true, trailing28: true,
    avg_input: true, avg_output: true,
    spend: true, trailing28_spend: true, arr: true,
    anthropic: true, openai: true, google: true, trailing28_total: true,
    trailing28_anthropic: true, trailing28_openai: true, trailing28_google: true,
  });

  // `=== false` so a key that was never initialized hides on the first click.
  const toggleSeries = (key) => setVisible(prev => ({ ...prev, [key]: prev[key] === false }));
  // Dynamic series keys (categories, macros, providers, models, Ramp makers/series) are
  // namespaced by tab in `visible`, so e.g. "other" or "anthropic" hidden on one tab does
  // not hide a same-named series on another tab (or the fixed Consolidated keys).
  const vk = (k) => `${tab}::${k}`;

  // Legend click-to-toggle for charts that had none. Kept apart from `visible` and
  // namespaced by chart id, so a series name reused on another chart ("Anthropic",
  // "Trend", "OpenAI") never hides the wrong series.
  const [hiddenSeries, setHiddenSeries] = useState({});

  useEffect(() => {
    if (!RAMP_TAB_DATASETS[tab]) return undefined;
    let cancelled = false;
    async function loadRamp() {
      setLoading(true);
      setError(null);
      try {
        const check = (json) => {
          if (json.error) throw new Error(json.error);
          if (json.status && json.status !== 'ok') {
            throw new Error(json.note || 'Failed to load Ramp data');
          }
          return json;
        };
        if (tab === 'ramp-cross') {
          // Ramp weekly token-spend index plus OpenRouter daily tokens x prices
          // for both providers on the full Since Jan 1 2025 window. Lookback and
          // provider are applied client-side, so toggling them does not refetch.
          const [rampRes, ...orRes] = await Promise.all([
            fetch('/api/ramp?dataset=token-spend-index'),
            fetch('/api/data?provider=anthropic&days=since2025'),
            fetch('/api/prices?provider=anthropic&days=since2025'),
            fetch('/api/data?provider=openai&days=since2025'),
            fetch('/api/prices?provider=openai&days=since2025'),
          ]);
          const rampJson = check(await rampRes.json());
          const [aVol, aPrice, oVol, oPrice] = await Promise.all(orRes.map(r => r.json()));
          for (const j of [aVol, aPrice, oVol, oPrice]) if (j.error) throw new Error(j.error);
          if (cancelled) return;
          setCrossOrDaily({
            anthropic: mergeDailySpend(aVol, aPrice, 'anthropic'),
            openai: mergeDailySpend(oVol, oPrice, 'openai'),
          });
          setRampData(rampJson.series || []);
          setRampTrailing28([]);
          setRampRevenue([]);
          setRampNote(rampJson.note || '');
          setRampMeta(rampJson.meta || null);
        } else if (tab === 'ramp-corr') {
          const [idxRes, trailRes, revRes, weeklyRes] = await Promise.all([
            fetch('/api/ramp?dataset=anthropic-token-spend-quarterly'),
            fetch('/api/ramp?dataset=anthropic-token-spend-trailing28'),
            fetch('/api/ramp?dataset=anthropic-quarterly-revenue'),
            fetch('/api/ramp?dataset=token-spend-index'),
          ]);
          const [idxJson, trailJson, revJson, weeklyJson] = await Promise.all([
            idxRes.json().then(check),
            trailRes.json().then(check),
            revRes.json().then(check),
            weeklyRes.json().then(check),
          ]);
          if (cancelled) return;
          setRampWeeklyAnthropic((weeklyJson.series || []).filter(r => isRampIndexRow(r) && r.maker === 'anthropic'));
          setRampData(idxJson.series || []);
          setRampTrailing28(trailJson.series || []);
          setRampRevenue(revJson.series || []);
          setRampNote(idxJson.note || '');
          setRampMeta(idxJson.meta || null);
        } else {
          const res = await fetch(`/api/ramp?dataset=${rampDatasetFor(tab, rampTokenMode)}`);
          const json = check(await res.json());
          if (cancelled) return;
          setRampData(json.series || []);
          setRampTrailing28([]);
          setRampRevenue([]);
          setRampNote(json.note || '');
          setRampMeta(json.meta || null);
          setVisible(prev => {
            const next = { ...prev };
            if (tab === 'ramp-adoption') {
              const names = Array.from(new Set((json.series || []).map(r => r.series)));
              names.forEach(s => { if (next[s] === undefined) next[s] = true; });
            } else if (tab === 'ramp-spend-per-employee') {
              ['median', 'p90', 'top10'].forEach(k => { if (next[k] === undefined) next[k] = true; });
            } else {
              const makers = Array.from(new Set((json.series || []).map(r => r.maker)));
              makers.concat(['other']).forEach(m => { if (next[m] === undefined) next[m] = true; });
            }
            return next;
          });
        }
      } catch (e) {
        if (!cancelled) setError(e.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadRamp();
    return () => { cancelled = true; };
  }, [tab, rampTokenMode]);

  useEffect(() => {
    if (tab !== 'sentiment' || sentimentData) return undefined;
    let cancelled = false;
    async function loadSentiment() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/sentiment');
        const json = await res.json();
        if (json.error) throw new Error(json.error);
        if (!cancelled) setSentimentData(json);
      } catch (e) {
        if (!cancelled) setError(e.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadSentiment();
    return () => { cancelled = true; };
  }, [tab, sentimentData]);

  useEffect(() => {
    if (!isDbxTab(tab) || dbxData) return undefined;
    let cancelled = false;
    async function loadDbx() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/databricks');
        const json = await res.json();
        if (json.error) throw new Error(json.error);
        if (json.status !== 'ok') throw new Error(json.note || 'Failed to load Databricks data');
        if (!cancelled) setDbxData(json);
      } catch (e) {
        if (!cancelled) setError(e.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadDbx();
    return () => { cancelled = true; };
  }, [tab, dbxData]);

  useEffect(() => {
    if (tab !== 'provider-model-spend') return undefined;
    let cancelled = false;
    async function loadPms() {
      // Keep the panel mounted on lookback changes so the user's provider/model
      // selection is preserved (the dashboard shows "Loading…" while loading).
      if (!pmsData) setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/provider-model-spend?days=${pmsLookback === CUSTOM_RANGE ? 'since2025' : pmsLookback}`);
        const json = await res.json();
        if (!cancelled) setPmsData(json);
      } catch (e) {
        if (!cancelled) setError(e.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadPms();
    return () => { cancelled = true; };
  }, [tab, pmsLookback]);

  useEffect(() => {
    if (tab !== 'provider-spend') return undefined;
    let cancelled = false;
    async function loadPs() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/provider-spend?provider=${psProvider}&days=${psLookback === CUSTOM_RANGE ? 'since2025' : psLookback}`);
        const json = await res.json();
        if (json.error) throw new Error(json.error);
        if (!cancelled) setPsData(json);
      } catch (e) {
        if (!cancelled) setError(e.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadPs();
    return () => { cancelled = true; };
  }, [tab, psProvider, psLookback]);

  useEffect(() => {
    if (tab !== 'open-closed-pricing') return undefined;
    let cancelled = false;
    async function loadOcp() {
      if (!ocpData) setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/open-closed-pricing');
        const json = await res.json();
        if (!cancelled) setOcpData(json);
      } catch (e) {
        if (!cancelled) setError(e.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadOcp();
    return () => { cancelled = true; };
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tab === 'provider-spend') return undefined; // loaded by its own effect above
    if (tab === 'open-closed-pricing') {
      if (ocpData) setLoading(false);
      return undefined;
    }
    if (tab === 'provider-model-spend') {
      if (pmsData) setLoading(false);
      return undefined;
    }
    if (tab === 'sentiment') {
      // Sentiment loads via its own effect.
      if (sentimentData) setLoading(false);
      return undefined;
    }
    if (isDbxTab(tab)) {
      // Databricks tabs load via their own effect; don't run the OpenRouter loader for them.
      if (dbxData) setLoading(false);
      return undefined;
    }
    if (RAMP_TAB_DATASETS[tab]) return undefined;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        if (tab === 'models') {
          const res = await fetch(`/api/models?provider=${provider}&days=${daysFetch}`);
          const json = await res.json();
          if (cancelled) return;
          if (json.error) throw new Error(json.error);
          setModelDaily(json.daily || []);
          setModelKeys(json.models || []);
          setModelLabels(json.labels || {});
          setModelDebug(json.sample_anthropic_slugs || null);
          // ensure new model keys start visible
          setVisible(prev => {
            const next = { ...prev };
            (json.models || []).forEach(m => { if (next[m] === undefined) next[m] = true; });
            return next;
          });
        } else if (tab === 'categories') {
          const res = await fetch(`/api/categories?days=${daysFetch}&provider=${categoryProvider}`);
          const json = await res.json();
          if (cancelled) return;
          if (json.error) throw new Error(json.error);
          setCategoryWeekly(json.weekly || []);
          setCategoryKeys(json.categories || []);
          setVisible(prev => {
            const next = { ...prev };
            (json.categories || []).forEach(c => { if (next[c] === undefined) next[c] = true; });
            return next;
          });
        } else if (tab === 'macros') {
          const res = await fetch(`/api/macro-categories?days=${daysFetch}&provider=${categoryProvider}`);
          const json = await res.json();
          if (cancelled) return;
          if (json.error) throw new Error(json.error);
          setMacroWeekly(json.weekly || []);
          setMacroKeys(json.macros || []);
          setVisible(prev => {
            const next = { ...prev };
            (json.macros || []).forEach(m => { if (next[m] === undefined) next[m] = true; });
            return next;
          });
        } else if (tab === 'open-weight') {
          const res = await fetch(`/api/open-weight?days=${daysFetch}`);
          const json = await res.json();
          if (cancelled) return;
          if (json.error) throw new Error(json.error);
          setOwWeekly(json.weekly || []);
          setOwLabs(json.labs || []);
          setOwLabsWeekly(json.labs_weekly || []);
          setOwSummary(json.window_summary || []);
          setOwExcl(json.exclusions || null);
        } else if (tab === 'providers') {
          const res = await fetch(`/api/providers?days=${daysFetch}&top=10`);
          const json = await res.json();
          if (cancelled) return;
          if (json.error) throw new Error(json.error);
          setProviderDaily(json.daily || []);
          setProviderKeys(json.providers || []);
          setVisible(prev => {
            const next = { ...prev };
            (json.providers || []).forEach(p => { if (next[p] === undefined) next[p] = true; });
            return next;
          });
        } else if (tab === 'models-by-provider') {
          // Load top 20 providers for the dropdown if not already loaded
          if (availableProviders.length === 0) {
            const provRes = await fetch(`/api/providers?days=${daysFetch}&top=20`);
            const provJson = await provRes.json();
            if (!provJson.error && provJson.providers) {
              const list = provJson.providers.filter(p => p !== 'other');
              setAvailableProviders(list);
              if (list.length && !list.includes(modelByProvider)) {
                setModelByProvider(list[0]);
              }
            }
          }
          const res = await fetch(`/api/models-by-provider?provider=${modelByProvider}&days=${daysFetch}&top=8`);
          const json = await res.json();
          if (cancelled) return;
          if (json.error) throw new Error(json.error);
          setModelByProviderDaily(json.daily || []);
          setModelByProviderKeys(json.models || []);
          setModelByProviderLabels(json.labels || {});
          setVisible(prev => {
            const next = { ...prev };
            (json.models || []).forEach(m => { if (next[m] === undefined) next[m] = true; });
            return next;
          });
        } else if (tab === 'corr') {
          const [aVol, aPrice, oVol, oPrice, rev] = await Promise.all([
            fetch('/api/data?provider=anthropic&days=since2025').then(r => r.json()),
            fetch('/api/prices?provider=anthropic').then(r => r.json()),
            fetch('/api/data?provider=openai&days=since2025').then(r => r.json()),
            fetch('/api/prices?provider=openai').then(r => r.json()),
            fetch('/api/ramp?dataset=anthropic-quarterly-revenue').then(r => r.json()),
          ]);
          if (cancelled) return;
          const errs = [aVol.error, aPrice.error, oVol.error, oPrice.error, rev.error].filter(Boolean);
          if (errs.length) throw new Error('Failed to load datasets: ' + errs.join('; '));
          setCorrSpend({
            anthropic: mergeDailySpend(aVol, aPrice, 'anthropic'),
            openai: mergeDailySpend(oVol, oPrice, 'openai'),
          });
          setCorrRevenue(rev.series || []);
        } else if (tab === 'consolidated') {
          // All three providers priced with OpenRouter list prices (same method as Provider Spend).
          const cs = await fetch(`/api/consolidated-spend?days=${daysFetch}`).then(r => r.json());
          if (cancelled) return;
          if (cs.error) throw new Error('Failed to load datasets: ' + cs.error);

          const merged = (cs.daily || []).map(d => {
            const aSpend = Number(d.anthropic) || 0;
            const oSpend = Number(d.openai) || 0;
            const gSpend = Number(d.google) || 0;
            return { date: d.date, anthropic: aSpend, openai: oSpend, google: gSpend, total: aSpend + oSpend + gSpend };
          });

          const calcTrailing = (key) => {
            const vals = merged.map(d => d[key] || 0);
            const t28 = [];
            let sum = 0; const q = [];
            for (let i = 0; i < vals.length; i++) {
              sum += vals[i]; q.push(vals[i]);
              if (q.length > 28) sum -= q.shift();
              // Drop floating-point residue (e.g. -1e-14) so the dollar axis does not extend below $0.
              t28.push(q.length === 28 ? (Math.abs(sum) < 1e-6 ? 0 : sum / 28) : null);
            }
            return t28;
          };

          const t28Total = calcTrailing('total');
          const t28Anth = calcTrailing('anthropic');
          const t28Oai = calcTrailing('openai');
          const t28Goo = calcTrailing('google');
          merged.forEach((d, i) => {
            d.trailing28_total = t28Total[i];
            d.trailing28_anthropic = t28Anth[i];
            d.trailing28_openai = t28Oai[i];
            d.trailing28_google = t28Goo[i];
          });

          setConsolidatedData(merged);
        } else {
          const [volRes, priceRes] = await Promise.all([
            fetch(`/api/data?provider=${provider}&days=${daysFetch}`),
            fetch(`/api/prices?provider=${provider}&days=${daysFetch}`),
          ]);
          const volJson = await volRes.json();
          const priceJson = await priceRes.json();
          if (cancelled) return;
          if (volJson.error) throw new Error(volJson.error);
          if (priceJson.error) throw new Error(priceJson.error);

          const priceMap = Object.fromEntries((priceJson.daily || []).map(p => [p.date, p]));
          const arrMap = Object.fromEntries((ARR_POINTS[provider] || []).map(p => [p.date, p.arr]));

          const merged = (volJson.daily || []).map(d => {
            const avgInput = priceMap[d.date]?.avg_input ?? null;
            const avgOutput = priceMap[d.date]?.avg_output ?? null;
            const blended = (avgInput != null && avgOutput != null) ? avgInput * 0.75 + avgOutput * 0.25 : null;
            const spend = (blended != null && d.tokens) ? (d.tokens / 1e6) * blended : null;
            return { ...d, avg_input: avgInput, avg_output: avgOutput, blended_price: blended, spend, arr: arrMap[d.date] ?? null };
          });

          const spends = merged.map(d => d.spend || 0);
          const t28 = []; let sum = 0; const q = [];
          for (let i = 0; i < spends.length; i++) {
            sum += spends[i]; q.push(spends[i]);
            if (q.length > 28) sum -= q.shift();
            t28.push(q.length === 28 ? sum / 28 : null);
          }
          merged.forEach((d, i) => { d.trailing28_spend = t28[i]; });

          setData(merged);
        }
      } catch (e) {
        if (!cancelled) setError(e.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
    // Correlation tab always fetches both providers on the fixed Since Jan 1 2025
    // window, so changing the provider dropdown or lookback should not refetch.
  }, [tab === 'corr' ? null : provider, tab === 'corr' ? null : days, tab, categoryProvider, modelByProvider]);

  if (error) return <div style={{ color: 'red', padding: 20 }}>Error: {error}</div>;
  if (loading) return <div style={{ padding: 20 }}>Loading…</div>;

  const tabStyle = (active) => ({
    padding: '8px 16px', border: 'none', background: active ? '#111' : '#eee',
    color: active ? '#fff' : '#111', cursor: 'pointer', borderRadius: 6,
  });

  const corrArrByProvider = Object.fromEntries(['anthropic', 'openai'].map(prov => [
    prov,
    (ARR_POINTS[prov] || []).map(p => {
      const spend = nearestSpend(corrSpend[prov] || [], p.date);
      return spend != null ? { date: p.date, provider: prov, spend, arr: p.arr, unverified: !!p.unverified, id: `${prov}:${p.date}` } : null;
    }).filter(Boolean).filter(p => !hiddenPoints.has(p.id)),
  ]));

  const corrQuarterSpend = {
    anthropic: sumSpendByQuarter(corrSpend.anthropic),
  };
  const corrRevenuePoints = pairQuarterlyRevenue(corrRevenue, corrQuarterSpend)
    .filter(p => !hiddenPoints.has(p.id));
  const orOpenaiRevenuePoints = pairOpenAiQuarterlyRevenue(sumSpendByQuarter(corrSpend.openai))
    .filter(p => !hiddenPoints.has(p.id));

  const handlePointClick = (point) => {
    if (!point || !point.id) return;
    setHiddenPoints(prev => {
      const next = new Set(prev);
      if (next.has(point.id)) next.delete(point.id);
      else next.add(point.id);
      return next;
    });
  };

  const handleDownload = () => {
    if (isDbxTab(tab)) {
      const view = dbxBuildView(dbxData, tab, { provider: dbxProvider, lookback: dbxLookback, ossMetric: dbxOssMetric });
      downloadCSV(`databricks_${tab.replace('dbx-', '')}${tab === 'dbx-oss' ? `_${dbxOssMetric}` : ''}${(tab === 'dbx-token' || tab === 'dbx-wallet') ? `_${dbxProvider}` : ''}.csv`, dbxCsvRows(view));
    }
    else if (tab === 'provider-spend') {
      downloadCSV(`provider_spend_${psProvider}_${psLookback}_${psGroup}.csv`, psLookback === CUSTOM_RANGE ? filterDailyRange(psCsvRows(psData, psGroup), psCustomRange) : psCsvRows(psData, psGroup));
    }
    else if (tab === 'provider-model-spend') {
      {
        const pmsRows = pmsCsvRows(pmsData, pmsSelection.selected, pmsSelection.grain);
        const pmsOut = pmsLookback !== CUSTOM_RANGE ? pmsRows
          : (pmsSelection.grain === 'weekly' ? filterWeeklyRange(pmsRows, pmsCustomRange, 'date') : filterDailyRange(pmsRows, pmsCustomRange));
        downloadCSV(`provider_model_spend_${pmsLookback}_${pmsSelection.grain}.csv`, pmsOut);
      }
    }
    else if (tab === 'open-closed-pricing') {
      downloadCSV(`open_vs_closed_pricing_${ocpLookback}.csv`, ocpLookback === CUSTOM_RANGE
        ? ocpCsvRows(ocpData, 'since2025').filter(r => rangeStatus(ocpCustomRange) === 'incomplete' || (rangeStatus(ocpCustomRange) === 'ok' && r.week_start >= ocpCustomRange.start && r.week_start <= ocpCustomRange.end))
        : ocpCsvRows(ocpData, ocpLookback));
    }
    else if (tab === 'corr') {
      if (orCorrMode === 'revenue') {
        downloadCSV('correlation_quarterly_revenue.csv', provider === 'openai' ? orOpenaiRevenuePoints : corrRevenuePoints.filter(p => p.provider === provider));
      } else {
        downloadCSV('correlation_arr.csv', corrArrByProvider[provider] || []);
      }
    }
    else if (tab === 'consolidated') downloadCSV(`consolidated_spend_${days}d.csv`, crDaily(consolidatedData));
    else if (tab === 'models') downloadCSV(`model_mix_${provider}_${days}d.csv`, crDaily(modelDaily));
    else if (tab === 'categories') downloadCSV(`categories_${days}d.csv`, crWeekly(categoryWeekly));
    else if (tab === 'macros') downloadCSV(`macro_categories_${days}d.csv`, crWeekly(macroWeekly));
    else if (tab === 'open-weight') downloadCSV(`open_weight_${owMetric === 'spend' ? 'est_spend' : 'token'}_share_${days}.csv`, crWeekly(owWeekly, 'week').map(r => ({ week: r.week, days_in_week: r.days, open_weight_pct: owMetric === 'spend' ? r.spend_open : r.token_open, closed_pct: owMetric === 'spend' ? r.spend_closed : r.token_closed, ...Object.fromEntries(owLabs.map(l => [`open_mix_${l}_pct`, (owLabsWeekly.find(x => x.week === r.week) || {})[`${owMetric === 'spend' ? 'spend' : 'token'}_${l}`]])) })));
    else if (tab === 'providers') downloadCSV(`providers_${days}d.csv`, crDaily(providerDaily));
    else if (tab === 'models-by-provider') downloadCSV(`model_mix_${modelByProvider}_${days}d.csv`, crDaily(modelByProviderDaily));
    else if (tab === 'ramp-cross') {
      const al = alignCrossSource(crossOrDaily[provider], rampData, provider);
      const cutoff = lookbackCutoff(latestSeriesDate(al.points), days);
      const crossRows = days === CUSTOM_RANGE
        ? filterWeeklyRange(al.points, customRange, 'date', p => p.weekStart || addDaysIso(p.date, -6))
        : al.points.filter(p => !cutoff || p.date >= cutoff);
      downloadCSV(`cross_source_${provider}_weekly.csv`, crossRows.map(p => ({
        week_ending: p.date, week_start: p.weekStart, openrouter_estimated_spend_usd: p.orSpend, ramp_token_spend_index: p.rampIndex,
      })));
    }
    else if (tab === 'ramp-corr') {
      if (rampCorrMode === 'revenue') {
        downloadCSV('ramp_anthropic_corr_revenue.csv', pairRevenueWithQuarterly(rampRevenue, rampData));
      } else {
        downloadCSV('ramp_anthropic_corr_arr.csv', pairArrWithTrailing28(ARR_POINTS.anthropic, rampTrailing28));
      }
    }
    else if (isRampTab(tab)) {
      const dataset = rampDatasetFor(tab, rampTokenMode);
      const isTokenTab = tab === 'ramp-token-spend' || tab === 'ramp-token-volume';
      const raw = isTokenTab
        ? (rampData || []).filter(r => rampTokenMode === 'index' ? isRampIndexRow(r) : isRampShareRow(r))
        : (rampData || []);
      downloadCSV(`ramp_${dataset}.csv`, filterRowsByLookback(raw, days, customRange));
    }
    else downloadCSV(`${tab}_${provider}_${days}d.csv`, crDaily(data));
  };

  const legendClick = (e) => {
    const key = legendItemKey(e);
    if (key) toggleSeries(key);
  };

  // Scatter series have no dataKey, so their legend key falls back to the series name.
  const seriesLegendKey = (e) => e?.dataKey ?? e?.payload?.dataKey ?? e?.value ?? e?.payload?.name ?? null;
  const isSeriesHidden = (chart, key) => !!hiddenSeries[`${chart}::${key}`];
  // Legend props for a chart: click toggles the series (rendered with `hide`, so it stays in
  // the legend, grayed like the existing inactive style). visibleColor keeps a chart's
  // existing text color; when omitted, Recharts' default (series color) is kept.
  const chartLegendProps = (chart, visibleColor) => ({
    onClick: (e) => {
      const k = seriesLegendKey(e);
      if (k != null) setHiddenSeries(prev => ({ ...prev, [`${chart}::${k}`]: !prev[`${chart}::${k}`] }));
    },
    formatter: (value, entry) => (isSeriesHidden(chart, seriesLegendKey(entry) ?? value)
      ? <span style={{ color: '#aaa', opacity: 0.55 }}>{value}</span>
      : (visibleColor ? <span style={{ color: visibleColor }}>{value}</span> : value)),
    wrapperStyle: { cursor: 'pointer' },
  });

  const volumeLegendPayload = [
    { value: 'Daily tokens', dataKey: 'tokens', color: '#8884d8', type: 'line' },
    { value: '7-day trailing', dataKey: 'trailing7', color: '#82ca9d', type: 'line' },
    { value: '28-day trailing', dataKey: 'trailing28', color: '#ffc658', type: 'line' },
    ...(showPrice ? [
      { value: 'Avg input $/M', dataKey: 'avg_input', color: '#ff7300', type: 'line' },
      { value: 'Avg output $/M', dataKey: 'avg_output', color: '#d45087', type: 'line' },
    ] : []),
  ];

  const spendLegendPayload = [
    { value: 'Estimated daily spend', dataKey: 'spend', color: '#8884d8', type: 'line' },
    { value: '28-day trailing spend', dataKey: 'trailing28_spend', color: '#ffc658', type: 'line' },
    { value: 'Reported ARR', dataKey: 'arr', color: '#e74c3c', type: 'rect' },
  ];

  const consolidatedLegendPayload = [
    { value: 'Anthropic', dataKey: 'anthropic', color: '#e74c3c', type: 'rect' },
    { value: 'OpenAI', dataKey: 'openai', color: '#3498db', type: 'rect' },
    { value: 'Google', dataKey: 'google', color: '#a78bfa', type: 'rect' },
    { value: '28-day trailing total', dataKey: 'trailing28_total', color: '#f39c12', type: 'line' },
    { value: '28-day Anthropic', dataKey: 'trailing28_anthropic', color: '#c0392b', type: 'line' },
    { value: '28-day OpenAI', dataKey: 'trailing28_openai', color: '#2980b9', type: 'line' },
    { value: '28-day Google', dataKey: 'trailing28_google', color: '#7c3aed', type: 'line' },
  ];

  // Custom range: filter already-computed series for display. Trailing/rolling values are
  // computed on the full fetched series before this filter, so they do not change.
  const crDaily = (rows, key = 'date') => (days === CUSTOM_RANGE ? filterDailyRange(rows, customRange, key) : rows);
  const crWeekly = (rows, key = 'date', weekStartOf = null) => (days === CUSTOM_RANGE ? filterWeeklyRange(rows, customRange, key, weekStartOf) : rows);
  const crActive = days === CUSTOM_RANGE;

  const legendFormatter = (value, entry) => {
    const key = legendItemKey(entry);
    const isVisible = visible[key] !== false;
    return <span style={{ color: isVisible ? '#333' : '#aaa', opacity: isVisible ? 1 : 0.55 }}>{value}</span>;
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        <button style={tabStyle(source === 'openrouter')} onClick={() => { setSource('openrouter'); setTab('volume'); }}>OpenRouter</button>
        <button style={tabStyle(source === 'ramp')} onClick={() => { setSource('ramp'); setTab('ramp-adoption'); }}>Ramp</button>
        <button style={tabStyle(source === 'databricks')} onClick={() => { setSource('databricks'); setTab('dbx-token'); }}>Databricks</button>
        <button style={tabStyle(source === 'sentiment')} onClick={() => { setSource('sentiment'); setTab('sentiment'); }}>Sentiment</button>
        <div style={{ width: 1, height: 24, background: '#ccc', margin: '0 8px' }} />
        {source === 'openrouter' && (
          <>
            <button style={tabStyle(tab === 'volume')} onClick={() => setTab('volume')}>Volume & Price</button>
            <button style={tabStyle(tab === 'spend')} onClick={() => setTab('spend')}>Estimated Spend</button>
            <button style={tabStyle(tab === 'corr')} onClick={() => setTab('corr')}>Correlation</button>
            <button style={tabStyle(tab === 'consolidated')} onClick={() => setTab('consolidated')}>Consolidated Spend</button>
            <button style={tabStyle(tab === 'models')} onClick={() => setTab('models')}>Model Mix</button>
            <button style={tabStyle(tab === 'models-by-provider')} onClick={() => setTab('models-by-provider')}>Model Mix by Provider</button>
            <button style={tabStyle(tab === 'categories')} onClick={() => setTab('categories')}>Task Categories</button>
            <button style={tabStyle(tab === 'macros')} onClick={() => setTab('macros')}>Macro Categories</button>
            <button style={tabStyle(tab === 'providers')} onClick={() => setTab('providers')}>Providers</button>
            <button style={tabStyle(tab === 'open-weight')} onClick={() => setTab('open-weight')}>Open-Weight Share</button>
            <button style={tabStyle(tab === 'provider-spend')} onClick={() => setTab('provider-spend')}>Provider Spend</button>
            <button style={tabStyle(tab === 'provider-model-spend')} onClick={() => setTab('provider-model-spend')}>Provider Model Spend</button>
            <button style={tabStyle(tab === 'open-closed-pricing')} onClick={() => setTab('open-closed-pricing')}>Open vs Closed Pricing</button>
          </>
        )}
        {source === 'ramp' && (
          <>
            <button style={tabStyle(tab === 'ramp-adoption')} onClick={() => setTab('ramp-adoption')}>AI Adoption</button>
            <button style={tabStyle(tab === 'ramp-spend-per-employee')} onClick={() => setTab('ramp-spend-per-employee')}>Spend per Employee</button>
            <button style={tabStyle(tab === 'ramp-token-spend')} onClick={() => setTab('ramp-token-spend')}>Token Spend</button>
            <button style={tabStyle(tab === 'ramp-token-volume')} onClick={() => setTab('ramp-token-volume')}>Token Volume</button>
            <button style={tabStyle(tab === 'ramp-ai-share')} onClick={() => setTab('ramp-ai-share')}>AI Share of Spend</button>
            <button style={tabStyle(tab === 'ramp-token-prices')} onClick={() => setTab('ramp-token-prices')}>Token Prices</button>
            <button style={tabStyle(tab === 'ramp-corr')} onClick={() => setTab('ramp-corr')}>Anthropic Correlation</button>
            <button style={tabStyle(tab === 'ramp-cross')} onClick={() => setTab('ramp-cross')}>Cross-Source Comparison</button>
          </>
        )}
        {source === 'databricks' && (
          <>
            {DBX_TABS.map(t => (
              <button key={t.key} style={tabStyle(tab === t.key)} onClick={() => setTab(t.key)}>{t.label}</button>
            ))}
          </>
        )}
        <button onClick={handleDownload} style={{ marginLeft: 'auto', padding: '8px 16px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>
          Download CSV
        </button>
      </div>

      {isDbxTab(tab) && (
        <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          {(tab === 'dbx-token' || tab === 'dbx-wallet') && (
            <label>Provider:&nbsp;
              <select value={dbxProvider} onChange={e => setDbxProvider(e.target.value)}>
                <option value="all">All proprietary</option>
                <option value="anthropic">Anthropic</option>
                <option value="openai">OpenAI</option>
              </select>
            </label>
          )}
          {tab === 'dbx-oss' && (
            <label>Metric:&nbsp;
              <select value={dbxOssMetric} onChange={e => setDbxOssMetric(e.target.value)}>
                <option value="token">Token share</option>
                <option value="wallet">Wallet share</option>
              </select>
            </label>
          )}
          <label>Lookback:&nbsp;
            <select value={dbxLookback} onChange={e => setDbxLookback(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
              {DBX_LOOKBACKS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        </div>
      )}

      {tab === 'provider-spend' && (
        <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <label>Provider:&nbsp;
            <select value={psProvider} onChange={e => setPsProvider(e.target.value)}>
              <option value="all">All models</option>
              <option value="anthropic">Anthropic</option>
              <option value="openai">OpenAI</option>
            </select>
          </label>
          <label>Lookback:&nbsp;
            <select value={psLookback} onChange={e => setPsLookback(e.target.value)}>
              {PS_LOOKBACKS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              <option value={CUSTOM_RANGE}>Custom range</option>
            </select>
          </label>
          {psLookback === CUSTOM_RANGE && (
            <CustomRangeInputs range={psCustomRange} onChange={setPsCustomRange} min="2025-01-01" idPrefix="custom-range-ps" />
          )}
          <label>Group by:&nbsp;
            <select value={psGroup} onChange={e => setPsGroup(e.target.value)}>
              <option value="makers">Model maker</option>
              <option value="models">Model</option>
            </select>
          </label>
        </div>
      )}

      {!isDbxTab(tab) && !isRampTab(tab) && tab !== 'provider-spend' && tab !== 'consolidated' && tab !== 'categories' && tab !== 'providers' && tab !== 'models-by-provider' && tab !== 'sentiment' && tab !== 'provider-model-spend' && tab !== 'open-closed-pricing' && (
        <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <label>Provider:&nbsp;
            <select value={provider} onChange={e => setProvider(e.target.value)}>
              <option value="anthropic">Anthropic</option>
              <option value="openai">OpenAI</option>
            </select>
          </label>
          {tab !== 'corr' && (
          <label>Lookback:&nbsp;
            <select value={days} onChange={e => setDays(e.target.value)}>
              <option value={90}>90 days</option>
              <option value={180}>180 days</option>
              <option value={365}>365 days</option>
              <option value="since2025">Since Jan 1 2025</option>
              <option value={CUSTOM_RANGE}>Custom range</option>
            </select>
          </label>
          )}
          {days === CUSTOM_RANGE && tab !== 'corr' && (
            <CustomRangeInputs range={customRange} onChange={setCustomRange} min="2025-01-01" idPrefix="custom-range-or" />
          )}
          {tab === 'corr' && (
            <div style={{ display: 'inline-flex', border: '1px solid #ccc', borderRadius: 6, overflow: 'hidden' }}>
              <button
                type="button"
                onClick={() => setOrCorrMode('arr')}
                style={{ padding: '6px 12px', border: 'none', cursor: 'pointer', background: orCorrMode === 'arr' ? '#111' : '#fff', color: orCorrMode === 'arr' ? '#fff' : '#111' }}
              >ARR</button>
              <button
                type="button"
                onClick={() => setOrCorrMode('revenue')}
                style={{ padding: '6px 12px', border: 'none', cursor: 'pointer', background: orCorrMode === 'revenue' ? '#111' : '#fff', color: orCorrMode === 'revenue' ? '#fff' : '#111' }}
              >Quarterly revenue</button>
            </div>
          )}
          {tab === 'models' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={showPercent} onChange={e => setShowPercent(e.target.checked)} />
              Show as % share
            </label>
          )}
          {tab === 'volume' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={showPrice} onChange={e => setShowPrice(e.target.checked)} />
              Show price overlay
            </label>
          )}
        </div>
      )}

      {(tab === 'consolidated' || tab === 'categories' || tab === 'macros' || tab === 'providers' || tab === 'models-by-provider' || tab === 'open-weight') && (
        <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          {tab === 'categories' && (
            <label>View:&nbsp;
              <select value={categoryProvider} onChange={e => setCategoryProvider(e.target.value)}>
                <option value="total">Total</option>
                <option value="anthropic">Anthropic</option>
                <option value="openai">OpenAI</option>
              </select>
            </label>
          )}
          {tab === 'macros' && (
            <label>View:&nbsp;
              <select value={categoryProvider} onChange={e => setCategoryProvider(e.target.value)}>
                <option value="total">Total</option>
                <option value="anthropic">Anthropic</option>
                <option value="openai">OpenAI</option>
              </select>
            </label>
          )}
          {tab === 'models-by-provider' && (
            <label>Provider:&nbsp;
              <select value={modelByProvider} onChange={e => setModelByProvider(e.target.value)}>
                {availableProviders.length === 0 ? (
                  <option value="deepseek">Loading providers…</option>
                ) : (
                  availableProviders.map(p => (
                    <option key={p} value={p}>{p === 'x-ai' ? 'xAI / SpaceXAI' : p}</option>
                  ))
                )}
              </select>
            </label>
          )}
          <label>Lookback:&nbsp;
            <select value={days} onChange={e => setDays(e.target.value)}>
              <option value={90}>90 days</option>
              <option value={180}>180 days</option>
              <option value={365}>365 days</option>
              <option value="since2025">Since Jan 1 2025</option>
              <option value={CUSTOM_RANGE}>Custom range</option>
            </select>
          </label>
          {days === CUSTOM_RANGE && (
            <CustomRangeInputs range={customRange} onChange={setCustomRange} min="2025-01-01" idPrefix="custom-range-or2" />
          )}
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={showPercent} onChange={e => setShowPercent(e.target.checked)} />
            Show as % share
          </label>
          {tab === 'consolidated' && (
            <div data-testid="consol-providers" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span>Providers:</span>
              <div style={{ display: 'inline-flex', border: '1px solid #ccc', borderRadius: 6, overflow: 'hidden' }}>
                {CONSOL_PROVIDERS.map(p => {
                  const on = !!consolProviders[p.key];
                  return (
                    <button
                      key={p.key}
                      type="button"
                      aria-pressed={on}
                      data-testid={`consol-provider-${p.key}`}
                      onClick={() => setConsolProviders(prev => {
                        const next = { ...prev, [p.key]: !prev[p.key] };
                        // Keep at least one provider selected.
                        return CONSOL_PROVIDERS.some(q => next[q.key]) ? next : prev;
                      })}
                      style={{ padding: '6px 12px', border: 'none', cursor: 'pointer', background: on ? '#111' : '#fff', color: on ? '#fff' : '#111' }}
                    >{on ? '✓ ' : ''}{p.label}</button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {isRampTab(tab) && (
        <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          {tab === 'ramp-cross' && (
            <label>Provider:&nbsp;
              <select value={provider} onChange={e => setProvider(e.target.value)}>
                <option value="anthropic">Anthropic</option>
                <option value="openai">OpenAI</option>
              </select>
            </label>
          )}
          {tab !== 'ramp-corr' && (
          <label>Lookback:&nbsp;
            <select value={days} onChange={e => setDays(e.target.value)}>
              <option value={90}>90 days</option>
              <option value={180}>180 days</option>
              <option value={365}>365 days</option>
              <option value="since2025">Since Jan 1 2025</option>
              <option value="all">All</option>
              <option value={CUSTOM_RANGE}>Custom range</option>
            </select>
          </label>
          )}
          {days === CUSTOM_RANGE && tab !== 'ramp-corr' && (
            <CustomRangeInputs range={customRange} onChange={setCustomRange} idPrefix="custom-range-ramp" />
          )}
          {tab === 'ramp-corr' && (
            <div style={{ display: 'inline-flex', border: '1px solid #ccc', borderRadius: 6, overflow: 'hidden' }}>
              <button
                type="button"
                onClick={() => setRampCorrMode('arr')}
                style={{ padding: '6px 12px', border: 'none', cursor: 'pointer', background: rampCorrMode === 'arr' ? '#111' : '#fff', color: rampCorrMode === 'arr' ? '#fff' : '#111' }}
              >ARR</button>
              <button
                type="button"
                onClick={() => setRampCorrMode('revenue')}
                style={{ padding: '6px 12px', border: 'none', cursor: 'pointer', background: rampCorrMode === 'revenue' ? '#111' : '#fff', color: rampCorrMode === 'revenue' ? '#fff' : '#111' }}
              >Quarterly revenue</button>
            </div>
          )}
          {tab === 'ramp-spend-per-employee' && (
            <>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={rampShowExtremes} onChange={e => setRampShowExtremes(e.target.checked)} />
                Show p99 and top 1%
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={rampLogScale} onChange={e => setRampLogScale(e.target.checked)} />
                Log scale
              </label>
            </>
          )}
          {(tab === 'ramp-token-spend' || tab === 'ramp-token-volume') && (
            <div style={{ display: 'inline-flex', border: '1px solid #ccc', borderRadius: 6, overflow: 'hidden' }}>
              <button
                type="button"
                onClick={() => setRampTokenMode('share')}
                style={{ padding: '6px 12px', border: 'none', cursor: 'pointer', background: rampTokenMode === 'share' ? '#111' : '#fff', color: rampTokenMode === 'share' ? '#fff' : '#111' }}
              >Share (%)</button>
              <button
                type="button"
                onClick={() => setRampTokenMode('index')}
                style={{ padding: '6px 12px', border: 'none', cursor: 'pointer', background: rampTokenMode === 'index' ? '#111' : '#fff', color: rampTokenMode === 'index' ? '#fff' : '#111' }}
              >Index</button>
            </div>
          )}
        </div>
      )}

      {tab === 'sentiment' ? (
        <SentimentPanel data={sentimentData} />
      ) : isDbxTab(tab) ? (
        <DatabricksPanel data={dbxData} tab={tab} provider={dbxProvider} lookback={dbxLookback} ossMetric={dbxOssMetric} />
      ) : tab === 'provider-spend' ? (
        <ProviderSpendPanel data={psLookback === CUSTOM_RANGE && psData && !psData.error ? {
          ...psData,
          daily_by_maker: psData.daily_by_maker ? filterDailyRange(psData.daily_by_maker, psCustomRange) : psData.daily_by_maker,
          daily_by_model: psData.daily_by_model ? filterDailyRange(psData.daily_by_model, psCustomRange) : psData.daily_by_model,
          daily: psData.daily ? filterDailyRange(psData.daily, psCustomRange) : psData.daily,
        } : psData} group={psGroup} />
      ) : tab === 'provider-model-spend' ? (
        <ProviderModelSpendPanel data={pmsData} lookback={pmsLookback} onLookbackChange={setPmsLookback} onSelectionChange={setPmsSelection}
          customRangeControl={pmsLookback === CUSTOM_RANGE ? (
            <CustomRangeInputs range={pmsCustomRange} onChange={setPmsCustomRange} min="2025-01-01" idPrefix="custom-range-pms" />
          ) : null}
          customRange={pmsLookback === CUSTOM_RANGE ? pmsCustomRange : null} />
      ) : tab === 'open-closed-pricing' ? (
        <OpenClosedPricingPanel data={ocpData} lookback={ocpLookback} onLookbackChange={setOcpLookback}
          customRange={ocpCustomRange} onCustomRangeChange={setOcpCustomRange} />
      ) : tab === 'categories' ? (
        categoryWeekly.length === 0 ? <div style={{ padding: 20 }}>No category data</div> :
        <ResponsiveContainer width="100%" height={520}>
          <BarChart data={showPercent ? toPercent(crWeekly(categoryWeekly), categoryKeys) : crWeekly(categoryWeekly)} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
            <YAxis tickFormatter={v => showPercent ? (Number(v) || 0).toFixed(0) + '%' : (v / 1e12).toFixed(1) + 'T'} domain={showPercent ? [0, 100] : ['auto', 'auto']} />
            <Tooltip formatter={(value) => value != null ? (showPercent ? value.toFixed(1) + '%' : Number(value).toLocaleString() + ' tokens') : '—'} />
            <Legend
              onClick={legendClick}
              formatter={legendFormatter}
              payload={categoryKeys.map(cat => ({
                value: cat,
                dataKey: vk(cat),
                color: CATEGORY_COLORS[cat] || '#888',
                type: 'rect',
              }))}
            />
            {categoryKeys.map((cat) => (
              visible[vk(cat)] !== false && (
                <Bar
                  key={cat}
                  dataKey={cat}
                  stackId="a"
                  fill={CATEGORY_COLORS[cat] || '#888'}
                  name={cat}
                />
              )
            ))}
          </BarChart>
        </ResponsiveContainer>
      ) : tab === 'macros' ? (
        macroWeekly.length === 0 ? <div style={{ padding: 20 }}>No macro category data</div> :
        (() => {
          const visibleKeys = macroKeys.filter(k => visible[vk(k)] !== false);
          const chartData = showPercent ? toPercent(crWeekly(macroWeekly), visibleKeys) : crWeekly(macroWeekly);
          return (
            <ResponsiveContainer width="100%" height={520}>
              <BarChart data={chartData} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
                <YAxis tickFormatter={v => showPercent ? (Number(v) || 0).toFixed(0) + '%' : (v / 1e12).toFixed(1) + 'T'} domain={showPercent ? [0, 100] : ['auto', 'auto']} />
                <Tooltip formatter={(value) => value != null ? (showPercent ? value.toFixed(1) + '%' : Number(value).toLocaleString() + ' tokens') : '—'} />
                <Legend
                  onClick={legendClick}
                  formatter={legendFormatter}
                  payload={macroKeys.map(m => ({
                    value: m,
                    dataKey: vk(m),
                    color: MACRO_COLORS[m] || '#888',
                    type: 'rect',
                  }))}
                />
                {macroKeys.map((m) => (
                  visible[vk(m)] !== false && (
                    <Bar
                      key={m}
                      dataKey={m}
                      stackId="a"
                      fill={MACRO_COLORS[m] || '#888'}
                      name={m}
                    />
                  )
                ))}
              </BarChart>
            </ResponsiveContainer>
          );
        })()
      ) : tab === 'open-weight' ? (
        owWeekly.length === 0 ? <div style={{ padding: 20 }}>No open-weight data</div> : (() => {
          const spendMode = owMetric === 'spend';
          const mk = spendMode ? 'spend' : 'token';
          const owWeeklyView = crWeekly(owWeekly, 'week');
          const owLabsWeeklyView = crWeekly(owLabsWeekly, 'week');
          const areaRows = owWeeklyView.map(r => ({
            week: r.week,
            open: Number(r[`${mk}_open`]) || 0,
            closed: Number(r[`${mk}_closed`]) || 0,
          }));
          const last = areaRows[areaRows.length - 1];
          const lastDays = owWeeklyView[owWeeklyView.length - 1]?.days || 7;
          const openHidden = isSeriesHidden('ow-area', 'open');
          const closedHidden = isSeriesHidden('ow-area', 'closed');
          const lastLabs = owLabsWeeklyView[owLabsWeeklyView.length - 1];
          const labRow = lastLabs ? Object.fromEntries([['week', lastLabs.week], ...owLabs.map(l => [l, Number(lastLabs[`${mk}_${l}`]) || 0])]) : null;
          const ex = owExcl || {};
          const fmtShare = v => `${(Number(v) || 0).toFixed(1)}%`;
          return (
            <div>
              <div style={{ display: 'inline-flex', border: '1px solid #ccc', borderRadius: 6, overflow: 'hidden', marginBottom: 12 }}>
                {[['token', 'Token share'], ['spend', 'Est. spend share']].map(([v, label]) => (
                  <button
                    key={v}
                    onClick={() => setOwMetric(v)}
                    style={{ padding: '6px 12px', border: 'none', cursor: 'pointer', background: owMetric === v ? '#111' : '#fff', color: owMetric === v ? '#fff' : '#111' }}
                  >{label}</button>
                ))}
              </div>
              <h3 style={{ margin: '0 0 8px 0' }}>
                {spendMode
                  ? 'Open-weight vs closed share of estimated spend, by week (stealth models excluded)'
                  : 'Open-weight vs closed share of token volume, by week (stealth models excluded)'}
              </h3>
              {spendMode && (
                <div data-testid="ow-spend-note" style={{ background: '#fff7e0', border: '1px solid #f0c36d', color: '#5c4400', borderRadius: 6, padding: '8px 12px', marginBottom: 10, fontSize: 13 }}>
                  <b>List-price estimates (a ceiling), not observed spend.</b> Spend is computed from OpenRouter Models API list prices (median across hosting providers, 75% prompt / 25% completion, today&apos;s prices applied to the whole window), not from what anyone actually paid.
                </div>
              )}
              <ResponsiveContainer width="100%" height={460}>
                <AreaChart data={areaRows} margin={{ top: 10, right: 130, left: 10, bottom: 60 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="week" minTickGap={30} angle={-35} textAnchor="end" height={60} />
                  <YAxis tickFormatter={v => (Number(v) || 0).toFixed(0) + '%'} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} allowDataOverflow={false} />
                  <Tooltip formatter={(value, name) => [value != null ? Number(value).toFixed(1) + '%' : '—', name]} />
                  <Legend {...chartLegendProps('ow-area')} />
                  <Area type="monotone" dataKey="open" name="Open-weight" stackId="ow" stroke={OW_OPEN_COLOR} fill={OW_OPEN_COLOR} fillOpacity={0.9} isAnimationActive={false} hide={openHidden} />
                  <Area type="monotone" dataKey="closed" name="Closed" stackId="ow" stroke="#9ca3af" fill={OW_CLOSED_COLOR} fillOpacity={0.9} isAnimationActive={false} hide={closedHidden} />
                  {last && !openHidden && (
                    <ReferenceDot x={last.week} y={last.open / 2} r={0} ifOverflow="visible" isFront
                      label={{ value: `Open-weight ${last.open.toFixed(0)}%`, position: 'right', fill: OW_OPEN_COLOR, fontWeight: 700, fontSize: 14 }} />
                  )}
                  {last && !closedHidden && (
                    <ReferenceDot x={last.week} y={(openHidden ? 0 : last.open) + last.closed / 2} r={0} ifOverflow="visible" isFront
                      label={{ value: `Closed ${last.closed.toFixed(0)}%`, position: 'right', fill: '#6b7280', fontWeight: 700, fontSize: 14 }} />
                  )}
                </AreaChart>
              </ResponsiveContainer>
              <div style={{ fontSize: 12, color: '#666', marginTop: -4 }}>
                Right-edge labels show the latest week ({last?.week}{lastDays < 7 ? `, partial: ${lastDays} of 7 days` : ''}).
              </div>

              {labRow && (
                <div style={{ marginTop: 16 }}>
                  <h4 style={{ margin: '0 0 4px 0' }}>
                    Who makes the open-weight share? {spendMode ? 'Share of open-weight estimated spend' : 'Share of open-weight tokens'} by lab, week of {labRow.week}
                  </h4>
                  <ResponsiveContainer width="100%" height={120}>
                    <BarChart data={[labRow]} layout="vertical" margin={{ top: 4, right: 130, left: 10, bottom: 0 }}>
                      <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={v => v + '%'} />
                      <YAxis type="category" dataKey="week" hide />
                      <Tooltip formatter={(value, name) => [Number(value).toFixed(1) + '% of open-weight', name]} />
                      <Legend {...chartLegendProps('ow-labs')} />
                      {owLabs.map(l => (
                        <Bar key={l} dataKey={l} name={l} stackId="labs" fill={OW_LAB_COLORS[l] || '#888'} isAnimationActive={false} hide={isSeriesHidden('ow-labs', l)} />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                  <div style={{ fontSize: 12, color: '#666' }}>
                    {owLabs.map(l => `${l} ${fmtShare(labRow[l])}`).join(' · ')}
                  </div>
                </div>
              )}

              {owSummary.length > 0 && (() => {
                // Custom range: recompute token and estimated-spend shares from the absolute weekly
                // totals of the weeks inside the range. Unpriced-model counts are computed by the
                // server for the whole fetched window and are not available per week.
                const owCustom = crActive && rangeStatus(customRange) !== 'incomplete';
                let sumRows = owSummary;
                if (owCustom) {
                  const wk = crWeekly(owWeekly, 'week');
                  const to = wk.reduce((a, r) => a + (Number(r.token_open_abs) || 0), 0);
                  const tc = wk.reduce((a, r) => a + (Number(r.token_closed_abs) || 0), 0);
                  const so = wk.reduce((a, r) => a + (Number(r.spend_open_abs) || 0), 0);
                  const sc = wk.reduce((a, r) => a + (Number(r.spend_closed_abs) || 0), 0);
                  sumRows = [
                    { group: 'Open-weight', token_share: to + tc > 0 ? 100 * to / (to + tc) : 0, spend_share: so + sc > 0 ? 100 * so / (so + sc) : 0, est_spend_usd: so },
                    { group: 'Closed', token_share: to + tc > 0 ? 100 * tc / (to + tc) : 0, spend_share: so + sc > 0 ? 100 * sc / (so + sc) : 0, est_spend_usd: sc },
                  ];
                }
                return (
                <div style={{ marginTop: 12 }}>
                  <h4 style={{ margin: '0 0 6px 0' }}>{owCustom ? 'Custom range, weeks shown (stealth excluded, renormalized to 100%)' : 'Whole lookback window (stealth excluded, renormalized to 100%)'}</h4>
                  <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr>
                        <th style={owCell}>Group</th><th style={owNum}>Token share</th><th style={owNum}>Est. spend share (ceiling)</th>
                        <th style={owNum}>Est. spend (ceiling)</th><th style={owNum}>Unpriced tokens (share of group)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sumRows.map(r => (
                        <tr key={r.group}>
                          <td style={owCell}>{r.group}</td>
                          <td style={owNum}>{Number(r.token_share).toFixed(1)}%</td>
                          <td style={owNum}>{Number(r.spend_share).toFixed(1)}%</td>
                          <td style={owNum}>{formatUsd(r.est_spend_usd)}</td>
                          <td style={owNum}>{owCustom ? '—' : r.unpriced_models ? `${r.unpriced_models} model${r.unpriced_models === 1 ? '' : 's'}, ${Number(r.unpriced_share_of_group_tokens).toFixed(1)}%` : 'none'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {owCustom && <div style={{ fontSize: 12, color: '#94a3b8' }}>Unpriced-model counts are only computed for the whole fetched history, so they are not shown for a custom range.</div>}
                </div>
                );
              })()}

              <p style={{ fontSize: 13, color: '#666', marginTop: 8 }}>
                <b>Classification.</b> Each model is classified with OpenRouter&apos;s Models API: a non-empty <code>hugging_face_id</code> means open-weight, an empty one means closed (so gpt-oss and Gemma count as open-weight; Grok, Claude and the Gemini models are closed). Models the Models API no longer lists are classified by their maker&apos;s majority{ex.maker_majority_share_of_included_tokens != null ? ` (${Number(ex.maker_majority_share_of_included_tokens).toFixed(1)}% of tokens in this window)` : ''}.
                {' '}<b>Excluded from both views, with shares renormalized to 100%:</b> stealth models{ex.stealth_share_of_all_tokens != null ? ` (${Number(ex.stealth_share_of_all_tokens).toFixed(1)}% of all tokens)` : ''}, the aggregate &quot;other&quot; row{ex.aggregate_other_share_of_all_tokens != null ? ` (${Number(ex.aggregate_other_share_of_all_tokens).toFixed(1)}%)` : ''}, and models from makers the Models API does not list{ex.unclassified_share_of_all_tokens != null ? ` (${Number(ex.unclassified_share_of_all_tokens).toFixed(1)}%)` : ''}.
                {' '}<b>Estimated spend is a list-price ceiling</b> (OpenRouter data only, same method as the Provider Spend tab: median list price across hosting providers, 75% prompt and 25% completion, today&apos;s prices for the whole window). Unpriced models count in the token view but are excluded from spend, not priced at $0{ex.unpriced_share_of_included_tokens != null ? ` (${Number(ex.unpriced_share_of_included_tokens).toFixed(1)}% of included tokens${ex.unpriced_models?.length ? `, ${ex.unpriced_models.length} model${ex.unpriced_models.length === 1 ? '' : 's'}` : ''})` : ''}.
                {' '}Weeks start on Monday. The y-axis is fixed at 0 to 100% in both views. Click a legend item to hide or show that series.
              </p>
            </div>
          );
        })()
      ) : isRampTab(tab) ? (
        <div>
          <h3 style={{ margin: '0 0 8px 0' }}>Ramp AI Index — {tab === 'ramp-cross' ? 'cross-source comparison (OpenRouter vs Ramp)' : tab.replace('ramp-', '').replace(/-/g, ' ')}</h3>
          {rampData.length === 0 ? <div style={{ padding: 20 }}>No Ramp data</div> : (() => {
          const caption = (
            <p style={{ fontSize: 13, color: '#666', marginTop: 8 }}>
              {rampNote}{rampNote && latestSeriesDate(rampData) ? ' ' : ''}
              {latestSeriesDate(rampData) ? `Latest date: ${latestSeriesDate(rampData)}.` : ''}
              {rampMeta?.source ? ` Source: ${rampMeta.source}.` : ''}
            </p>
          );

          if (tab === 'ramp-adoption') {
            const { rows: allRows, keys } = pivotRampRows(rampData, 'series', 'rate');
            const rows = filterRowsByLookback(allRows, days, customRange);
            const ordered = ['all', ...keys.filter(k => k !== 'all')];
            return (
              <div>
                <ResponsiveContainer width="100%" height={520}>
                  <ComposedChart data={rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
                    <YAxis tickFormatter={v => (Number(v) || 0).toFixed(0) + '%'} domain={['auto', 'auto']} />
                    <Tooltip formatter={(value, name) => [value != null ? Number(value).toFixed(1) + '%' : '—', ADOPTION_LABELS[name] || name]} />
                    <Legend
                      onClick={legendClick}
                      formatter={legendFormatter}
                      wrapperStyle={{ cursor: 'pointer' }}
                      payload={ordered.map(s => ({
                        value: ADOPTION_LABELS[s] || s,
                        dataKey: vk(s),
                        color: visible[vk(s)] === false ? '#aaa' : (ADOPTION_COLORS[s] || '#888'),
                        type: 'line',
                      }))}
                    />
                    {ordered.map(s => (
                      visible[vk(s)] !== false && (
                        <Line
                          key={s}
                          type="monotone"
                          dataKey={s}
                          name={s}
                          stroke={ADOPTION_COLORS[s] || '#888'}
                          strokeWidth={LINE_STROKE_WIDTH}
                          dot={false}
                          connectNulls
                        />
                      )
                    ))}
                  </ComposedChart>
                </ResponsiveContainer>
                {caption}
              </div>
            );
          }

          if (tab === 'ramp-spend-per-employee') {
            const rows = filterRowsByLookback([...rampData].filter(r => r && typeof r.date === 'string').sort((a, b) => a.date.localeCompare(b.date)), days, customRange);
            const series = SPEND_SERIES.filter(s => (s.key !== 'p99' && s.key !== 'top1') || rampShowExtremes);
            return (
              <div>
                <ResponsiveContainer width="100%" height={520}>
                  <ComposedChart data={rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
                    <YAxis
                      scale={rampLogScale ? 'log' : 'auto'}
                      domain={rampLogScale ? [1, 'auto'] : ['auto', 'auto']}
                      allowDataOverflow
                      tickFormatter={v => formatUsd(v)}
                    />
                    <Tooltip formatter={(value, name) => [formatUsd(value), (SPEND_SERIES.find(s => s.label === name || s.key === name) || {}).label || name]} />
                    <Legend
                      onClick={legendClick}
                      formatter={legendFormatter}
                      wrapperStyle={{ cursor: 'pointer' }}
                      payload={series.map(s => ({
                        value: s.label,
                        dataKey: vk(s.key),
                        color: visible[vk(s.key)] === false ? '#aaa' : s.color,
                        type: 'line',
                      }))}
                    />
                    {series.map(s => (
                      visible[vk(s.key)] !== false && (
                        <Line
                          key={s.key}
                          type="monotone"
                          dataKey={s.key}
                          name={s.label}
                          stroke={s.color}
                          strokeWidth={LINE_STROKE_WIDTH}
                          dot={false}
                          connectNulls
                        />
                      )
                    ))}
                  </ComposedChart>
                </ResponsiveContainer>
                {caption}
              </div>
            );
          }

          if (tab === 'ramp-cross') {
            // Guard: rampData can still hold another tab's rows for one render.
            if (!(rampData || []).some(isRampIndexRow)) return <div style={{ padding: 20 }}>Loading…</div>;
            const provLabel = provider === 'openai' ? 'OpenAI' : 'Anthropic';
            const provColor = provider === 'openai' ? '#3498db' : '#e74c3c';
            const al = alignCrossSource(crossOrDaily[provider], rampData, provider);
            if (al.rampWeeks === 0) {
              return (
                <div style={{ padding: 20, color: '#cbd5e1' }}>
                  Ramp's token-spend index has no {provLabel} series, so there is nothing to compare for {provLabel}. Switch the provider to see the other company.
                </div>
              );
            }
            if (!al.points.length) {
              return <div style={{ padding: 20, color: '#cbd5e1' }}>No overlapping weeks between OpenRouter daily spend and Ramp's weekly index for {provLabel}.</div>;
            }
            const latestMatched = latestSeriesDate(al.points);
            const cutoff = lookbackCutoff(latestMatched, days);
            const pts = days === CUSTOM_RANGE
              ? filterWeeklyRange(al.points, customRange, 'date', p => p.weekStart || addDaysIso(p.date, -6))
              : al.points.filter(p => !cutoff || p.date >= cutoff);
            if (!pts.length) return <div style={{ padding: 20, color: '#cbd5e1' }}>No matched weeks in this lookback window.</div>;
            const skippedInWindow = days === CUSTOM_RANGE
              ? filterWeeklyRange(al.skipped, customRange, 'date', sk => addDaysIso(sk.date, -6))
              : al.skipped.filter(sk => !cutoff || sk.date >= cutoff);
            const rVal = formatCorrR(pearsonR(pts, 'orSpend', 'rampIndex'));
            const trend = scatterTrend(pts, 'orSpend', 'rampIndex', 'rampIndex');
            const axisTick = { fill: '#cbd5e1', fontSize: 12 };
            const gridStroke = '#334155';
            const tipStyle = { background: '#0f172a', border: '1px solid #475569', color: '#e2e8f0' };
            const orLabel = 'OpenRouter estimated spend, weekly sum ($)';
            const rampLabel = 'Ramp token-spend index (weekly, not dollars)';
            const scatterTip = ({ active, payload }) => {
              const p = active && payload && payload[0] && payload[0].payload;
              if (!p || !p.date) return null;
              return (
                <div style={{ ...tipStyle, padding: '8px 10px', fontSize: 12 }}>
                  <div>Week {p.weekStart} to {p.date}</div>
                  <div>OpenRouter est. spend: {formatUsd(p.orSpend)}</div>
                  <div>Ramp index: {Number(p.rampIndex).toFixed(2)}</div>
                </div>
              );
            };
            return (
              <div>
                <h4 style={{ margin: '12px 0 4px 0' }}>{provLabel}: OpenRouter spend vs Ramp index, one point per Ramp week</h4>
                <ResponsiveContainer width="100%" height={420}>
                  <ScatterChart margin={{ top: 10, right: 30, left: 20, bottom: 10 }}>
                    <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
                    <XAxis type="number" dataKey="orSpend" name={orLabel} tick={axisTick} stroke="#94a3b8" tickFormatter={formatUsdCompact} domain={['auto', 'auto']} height={56}
                      label={{ value: orLabel, position: 'insideBottom', offset: 0, fill: '#cbd5e1', fontSize: 12 }} />
                    <YAxis type="number" dataKey="rampIndex" name={rampLabel} tick={axisTick} stroke="#94a3b8" tickFormatter={v => Number(v).toFixed(1)} domain={['auto', 'auto']}
                      label={{ value: rampLabel, angle: -90, position: 'insideLeft', offset: 0, style: { textAnchor: 'middle' }, fill: '#cbd5e1', fontSize: 12 }} />
                    <Tooltip content={scatterTip} />
                    <Legend verticalAlign="top" {...chartLegendProps('ramp-cross-scatter')} />
                    <Scatter name={`${provLabel} (weekly)`} data={pts} fill={provColor} isAnimationActive={false} hide={isSeriesHidden('ramp-cross-scatter', `${provLabel} (weekly)`)} />
                    {trend.length === 2 && (
                      <Scatter name="Trend" data={trend} line={{ stroke: '#94a3b8', strokeWidth: LINE_STROKE_WIDTH, strokeDasharray: '4 4' }} lineType="joint" legendType="line" shape={() => null} fill="#94a3b8" isAnimationActive={false} hide={isSeriesHidden('ramp-cross-scatter', 'Trend')} />
                    )}
                  </ScatterChart>
                </ResponsiveContainer>

                <h4 style={{ margin: '16px 0 4px 0' }}>{provLabel}: both series over time (dual axis)</h4>
                <ResponsiveContainer width="100%" height={420}>
                  <ComposedChart data={pts} margin={{ top: 10, right: 30, left: 20, bottom: 60 }}>
                    <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
                    <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} tick={axisTick} stroke="#94a3b8" />
                    <YAxis yAxisId="left" tick={axisTick} stroke="#94a3b8" tickFormatter={formatUsdCompact} domain={['auto', 'auto']}
                      label={{ value: 'OpenRouter est. spend, weekly sum ($)', angle: -90, position: 'insideLeft', offset: -5, style: { textAnchor: 'middle' }, fill: '#cbd5e1', fontSize: 12 }} />
                    <YAxis yAxisId="right" orientation="right" tick={axisTick} stroke="#94a3b8" tickFormatter={v => Number(v).toFixed(1)} domain={['auto', 'auto']}
                      label={{ value: 'Ramp token-spend index', angle: 90, position: 'insideRight', offset: 0, style: { textAnchor: 'middle' }, fill: '#cbd5e1', fontSize: 12 }} />
                    <Tooltip contentStyle={tipStyle} labelStyle={{ color: '#e2e8f0' }} formatter={(value, name) => name === 'orSpend' ? [formatUsd(value), 'OpenRouter est. spend (left, $)'] : [Number(value).toFixed(2), 'Ramp index (right)']} labelFormatter={l => `Week ending ${l}`} />
                    <Legend {...chartLegendProps('ramp-cross-line')} />
                    <Line yAxisId="left" type="monotone" dataKey="orSpend" name="OpenRouter est. spend, weekly ($, left axis)" stroke="#8884d8" strokeWidth={LINE_STROKE_WIDTH} dot={{ r: 2 }} connectNulls isAnimationActive={false} hide={isSeriesHidden('ramp-cross-line', 'orSpend')} />
                    <Line yAxisId="right" type="monotone" dataKey="rampIndex" name="Ramp token-spend index (right axis)" stroke="#f39c12" strokeWidth={LINE_STROKE_WIDTH} dot={{ r: 2 }} connectNulls isAnimationActive={false} hide={isSeriesHidden('ramp-cross-line', 'rampIndex')} />
                  </ComposedChart>
                </ResponsiveContainer>

                <p style={{ fontSize: 13, color: '#94a3b8', marginTop: 8 }}>
                  Alignment: Ramp's token-spend index is weekly, keyed by week-ending date. OpenRouter is daily, so each point pairs Ramp's index for a week with OpenRouter's estimated daily spend (tokens × blended price) summed over the same 7 days (week-ending date minus 6 through week-ending date). Single OpenRouter days are never plotted against a weekly index. OpenRouter spend is in dollars; the Ramp series is an index, not dollars, so each series has its own axis.
                  {' '}{pts.length} matched weeks, {pts[0].date} to {pts[pts.length - 1].date}.{rVal ? ` r = ${rVal}.` : ''}
                  {' '}Lookback is measured from the latest matched week ({latestMatched}); OpenRouter days past that date are not used because Ramp has no later week.
                  {skippedInWindow.length > 0 ? ` ${skippedInWindow.length} Ramp week(s) skipped for missing OpenRouter days: ${skippedInWindow.map(s => `${s.date} (${s.days}/7)`).join(', ')}.` : ' All 7 OpenRouter days were present for every plotted week.'}
                </p>
              </div>
            );
          }

          if (tab === 'ramp-corr') {
            // Guard shapes: after a tab or mode switch, state may still hold the
            // previous tab's rows for one render. Do not read .quarter/.date until
            // the expected fields are present, or the chart will throw.
            const isRevenue = rampCorrMode === 'revenue';
            const points = isRevenue
              ? pairRevenueWithQuarterly(rampRevenue, rampData)
              : pairArrWithTrailing28(ARR_POINTS.anthropic, rampTrailing28);
            const ready = isRevenue
              ? (rampData || []).some(isRampQuarterIndexRow) && (rampRevenue || []).some(isRampRevenueRow)
              : (rampTrailing28 || []).some(isRampTrailing28Row);
            if (!ready) {
              return <div style={{ padding: 20 }}>Loading…</div>;
            }
            if (!points.length) {
              return <div style={{ padding: 20 }}>No matched points for this mode.</div>;
            }
            const yKey = isRevenue ? 'revenue' : 'arr';
            const rVal = formatCorrR(pearsonR(points, 'index', yKey));
            // Q4 2026 projection from Ramp's weekly Anthropic token-spend index,
            // spread evenly to days (weekly / 7 over the week's 7 days).
            const rampProj = projectQ4_2026(weeklyToDaily(rampWeeklyAnthropic));
            // The quarterly chart X sums 13 whole weekly values per quarter (91
            // days), so scale the 92-day Q4 daily total by 91/92 to match.
            const rampQScale = rampProj ? 91 / rampProj.quarterDays : 1;
            const rampRevPoints = pairRevenueWithQuarterly(rampRevenue, rampData);
            const rampRevFit = linearFit(rampRevPoints, 'index', 'revenue');
            const rampFit = isRevenue ? rampRevFit : null;
            const rampMarkers = isRevenue && rampProj
              ? q4ProjectionMarkers(rampFit, rampProj.flatTotal * rampQScale, rampProj.growthTotal != null ? rampProj.growthTotal * rampQScale : null, 'index')
              : [];
            const trend = isRevenue && rampFit
              ? trendFromFit(rampFit, 'index', yKey, points.map(p => p.index))
              : scatterTrend(points, 'index', yKey, yKey);
            const xLabel = isRevenue
              ? 'Ramp token-spend index (quarterly sum)'
              : 'Trailing 28-day (4-week) Ramp index';
            const yLabel = isRevenue ? 'Quarterly revenue ($B)' : 'Reported ARR';
            const caption = isRevenue
              ? `X-axis is the quarterly sum of weekly Anthropic token spend index. Y-axis is GAAP quarterly revenue from Anthropic's Form 424B4 (filed Nov 19, 2026) and S-1/A (filed Nov 2, 2026), Quarterly Consolidated Statements of Operations (unaudited). Fiscal quarters end on calendar quarter-ends (March 31, June 30, September 30, December 31). ${points.length} matched quarters (2025-Q1 through 2026-Q3). 2026-Q4 is omitted: the Ramp series is partial through Nov 15 and Anthropic has not reported that quarter (no 10-Q since the Nov 19, 2026 listing).${rVal ? ` r = ${rVal}.` : ''}`
              : `X-axis is the trailing 28-day (4-week) sum of weekly Anthropic token spend index, using the week ending on or just before each ARR date. Y-axis is hard-coded reported ARR from the dashboard (no filing citation in the repo). The Jan 1, 2025 $1B ARR point is omitted because Ramp weekly data starts the week ending Jan 12, 2025, so no 4-week window precedes that date. n = ${points.length}.${rVal ? ` r = ${rVal}.` : ''}`;

            return (
              <div>
                <ResponsiveContainer width="100%" height={520}>
                  <ScatterChart margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis type="number" dataKey="index" name={xLabel} tickFormatter={v => Number(v).toFixed(0)} />
                    <YAxis
                      type="number"
                      dataKey={yKey}
                      name={yLabel}
                      tickFormatter={v => isRevenue ? ('$' + Number(v).toFixed(1) + 'B') : ('$' + (v / 1e9).toFixed(0) + 'B')}
                    />
                    <Tooltip
                      formatter={(value, name, item) => {
                        if (name === 'arr' || name === 'Reported ARR') return ['$' + (Number(value) / 1e9).toFixed(1) + 'B', 'ARR'];
                        if (name === 'revenue' || name === 'Quarterly revenue ($B)') return ['$' + Number(value).toFixed(3) + 'B', item && item.payload && item.payload.projected ? 'Implied revenue (trend line, projected)' : 'Quarterly revenue'];
                        return [Number(value).toFixed(2), 'Index'];
                      }}
                      labelFormatter={() => ''}
                    />
                    <Legend {...chartLegendProps('ramp-corr')} />
                    <Scatter name="Anthropic" data={points} fill="#e74c3c" hide={isSeriesHidden('ramp-corr', 'Anthropic')} />
                    {trend.length === 2 && (
                      <Scatter name="Trend" data={trend} line={{ stroke: '#888', strokeWidth: LINE_STROKE_WIDTH, strokeDasharray: '4 4' }} lineType="joint" legendType="line" shape={() => null} fill="#888" hide={isSeriesHidden('ramp-corr', 'Trend')} />
                    )}
                    {rampMarkers.filter(m => m.scenario === 'flat').length > 0 && (
                      <Scatter name="Q4 2026 (projected): flat hold" data={rampMarkers.filter(m => m.scenario === 'flat')} fill={Q4_FLAT_COLOR} legendType="diamond" shape={HollowDiamond} hide={isSeriesHidden('ramp-corr', 'Q4 2026 (projected): flat hold')}>
                        <LabelList dataKey="label" content={(props) => <Q4MarkerLabel {...props} color={Q4_FLAT_COLOR} dx={-14} dy={-12} />} />
                      </Scatter>
                    )}
                    {rampMarkers.filter(m => m.scenario === 'growth').length > 0 && (
                      <Scatter name="Q4 2026 (projected): trailing-2wk growth" data={rampMarkers.filter(m => m.scenario === 'growth')} fill={Q4_GROWTH_COLOR} legendType="star" shape={FilledStar} hide={isSeriesHidden('ramp-corr', 'Q4 2026 (projected): trailing-2wk growth')}>
                        <LabelList dataKey="label" content={(props) => <Q4MarkerLabel {...props} color={Q4_GROWTH_COLOR} dx={10} dy={24} />} />
                      </Scatter>
                    )}
                  </ScatterChart>
                </ResponsiveContainer>
                <p style={{ fontSize: 13, color: '#666', marginTop: 8 }}>
                  {caption}
                </p>
                {isRevenue && rampMarkers.length > 0 && (
                  <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>
                    Q4 2026 (projected) markers: X = projected Q4 index total × 91/92 to match the 13 weekly values summed in each historical quarter; Y = revenue implied by the trend line at that X ({rampMarkers.map(m => `${m.scenario === 'flat' ? 'flat hold' : 'trailing-2wk growth'}: index ${m.index.toFixed(1)} → $${m.revenue.toFixed(2)}B`).join('; ')}). Not reported revenue.
                  </p>
                )}
                <Q4ProjectionPanel
                  proj={rampProj}
                  flatRevenueB={impliedQ4Revenue(rampRevFit, rampProj ? rampProj.flatTotal * rampQScale : null)}
                  growthRevenueB={impliedQ4Revenue(rampRevFit, rampProj && rampProj.growthTotal != null ? rampProj.growthTotal * rampQScale : null)}
                  fitPoints={rampRevPoints.length}
                  sourceLabel="Ramp weekly token-spend index"
                />
              </div>
            );
          }

          if (tab === 'ramp-ai-share') {
            const rows = filterRowsByLookback([...rampData].filter(r => r && typeof r.date === 'string').sort((a, b) => a.date.localeCompare(b.date)), days, customRange);
            return (
              <div>
                <ResponsiveContainer width="100%" height={520}>
                  <ComposedChart data={rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
                    <YAxis tickFormatter={v => (Number(v) || 0).toFixed(1) + '%'} />
                    <Tooltip formatter={(value) => value != null ? Number(value).toFixed(2) + '%' : '—'} />
                    <Legend {...chartLegendProps('ramp-ai-share')} />
                    <Line type="monotone" dataKey="share" stroke="#2563eb" name="AI share of spend" strokeWidth={LINE_STROKE_WIDTH} dot={false} hide={isSeriesHidden('ramp-ai-share', 'share')} />
                  </ComposedChart>
                </ResponsiveContainer>
                {caption}
              </div>
            );
          }

          if (tab === 'ramp-token-prices') {
            const { rows: allRows, keys } = pivotRampRows(rampData, 'maker', 'price');
            const rows = filterRowsByLookback(allRows, days, customRange);
            return (
              <div>
                <ResponsiveContainer width="100%" height={520}>
                  <ComposedChart data={rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
                    <YAxis tickFormatter={v => '$' + (Number(v) || 0).toFixed(2)} />
                    <Tooltip formatter={(value, name) => [value != null ? '$' + Number(value).toFixed(3) : '—', name]} />
                    <Legend {...chartLegendProps('ramp-token-prices')} />
                    {keys.map((k, i) => (
                      <Line key={k} type="monotone" dataKey={k} stroke={COLORS[i % COLORS.length]} name={k} dot={false} strokeWidth={LINE_STROKE_WIDTH} hide={isSeriesHidden('ramp-token-prices', k)} />
                    ))}
                  </ComposedChart>
                </ResponsiveContainer>
                {caption}
              </div>
            );
          }

          const isIndex = (tab === 'ramp-token-spend' || tab === 'ramp-token-volume') && rampTokenMode === 'index';
          const validRows = (rampData || []).filter(r => isIndex ? isRampIndexRow(r) : isRampShareRow(r));
          if (!validRows.length) {
            return <div style={{ padding: 20 }}>Loading…</div>;
          }
          const pivoted = pivotRampRows(validRows, 'maker', isIndex ? 'value' : 'share');
          const grouped = isIndex
            ? groupTinyMakersByPeakShare(pivoted.rows, pivoted.keys, 1)
            : groupTinyMakers(pivoted.rows, pivoted.keys, 1);
          const rows = filterRowsByLookback(grouped.rows, days, customRange);
          const keys = grouped.keys;
          const formatIndex = (value) => {
            if (value == null || Number.isNaN(Number(value))) return '—';
            const n = Number(value);
            return n >= 100 ? n.toFixed(1) : n.toFixed(3);
          };
          return (
            <div>
              <ResponsiveContainer width="100%" height={520}>
                {isIndex ? (
                  <ComposedChart data={rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
                    <YAxis
                      tickFormatter={v => (Number(v) >= 100 ? Number(v).toFixed(0) : Number(v).toFixed(1))}
                      domain={['auto', 'auto']}
                      label={{ value: 'Ramp index', angle: -90, position: 'insideLeft' }}
                    />
                    <Tooltip formatter={(value, name) => [formatIndex(value), RAMP_MAKER_LABELS[name] || name]} />
                    <Legend
                      onClick={legendClick}
                      formatter={legendFormatter}
                      wrapperStyle={{ cursor: 'pointer' }}
                      payload={keys.map(m => ({
                        value: RAMP_MAKER_LABELS[m] || m,
                        dataKey: vk(m),
                        color: visible[vk(m)] === false ? '#aaa' : (RAMP_MAKER_COLORS[m] || '#888'),
                        type: 'line',
                      }))}
                    />
                    {keys.map(m => (
                      visible[vk(m)] !== false && (
                        <Line
                          key={m}
                          type="monotone"
                          dataKey={m}
                          name={m}
                          stroke={RAMP_MAKER_COLORS[m] || '#888'}
                          strokeWidth={LINE_STROKE_WIDTH}
                          dot={false}
                          connectNulls
                        />
                      )
                    ))}
                  </ComposedChart>
                ) : (
                  <AreaChart data={rows} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
                    <YAxis tickFormatter={v => (Number(v) || 0).toFixed(0) + '%'} domain={[0, 100]} />
                    <Tooltip formatter={(value, name) => [value != null ? Number(value).toFixed(1) + '%' : '—', RAMP_MAKER_LABELS[name] || name]} />
                    <Legend
                      onClick={legendClick}
                      formatter={legendFormatter}
                      wrapperStyle={{ cursor: 'pointer' }}
                      payload={keys.map(m => ({
                        value: RAMP_MAKER_LABELS[m] || m,
                        dataKey: vk(m),
                        color: visible[vk(m)] === false ? '#aaa' : (RAMP_MAKER_COLORS[m] || '#888'),
                        type: 'rect',
                      }))}
                    />
                    {keys.map(m => (
                      visible[vk(m)] !== false && (
                        <Area
                          key={m}
                          type="monotone"
                          dataKey={m}
                          name={m}
                          stackId="share"
                          stroke={RAMP_MAKER_COLORS[m] || '#888'}
                          fill={RAMP_MAKER_COLORS[m] || '#888'}
                          fillOpacity={0.8}
                        />
                      )
                    ))}
                  </AreaChart>
                )}
              </ResponsiveContainer>
              {caption}
              {isIndex && (
                <p style={{ fontSize: 13, color: '#666', marginTop: 4 }}>
                  The index is Ramp's relative index, not dollars or tokens. Makers whose peak share stays under 1% are grouped into Other, same as the share view.
                </p>
              )}
            </div>
          );
        })()}
        </div>
      ) : tab === 'providers' ? (
        providerDaily.length === 0 ? <div style={{ padding: 20 }}>No provider data</div> :
        <ResponsiveContainer width="100%" height={520}>
          <BarChart data={showPercent ? toPercent(crDaily(providerDaily), providerKeys) : crDaily(providerDaily)} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
            <YAxis tickFormatter={v => showPercent ? (Number(v) || 0).toFixed(0) + '%' : (v / 1e12).toFixed(1) + 'T'} domain={showPercent ? [0, 100] : ['auto', 'auto']} />
            <Tooltip formatter={(value) => value != null ? (showPercent ? value.toFixed(1) + '%' : Number(value).toLocaleString() + ' tokens') : '—'} />
            <Legend
              onClick={legendClick}
              formatter={legendFormatter}
              payload={providerKeys.map(p => ({
                value: p,
                dataKey: vk(p),
                color: PROVIDER_COLORS[p] || '#888',
                type: 'rect',
              }))}
            />
            {providerKeys.map((p) => (
              visible[vk(p)] !== false && (
                <Bar
                  key={p}
                  dataKey={p}
                  stackId="a"
                  fill={PROVIDER_COLORS[p] || '#888'}
                  name={p}
                />
              )
            ))}
          </BarChart>
        </ResponsiveContainer>
      ) : tab === 'models' ? (
        modelDaily.length === 0 ? (
          <div style={{ padding: 20 }}>
            No model data
            {modelDebug && (
              <pre style={{ fontSize: 12, marginTop: 8, whiteSpace: 'pre-wrap' }}>
                Sample Anthropic slugs: {JSON.stringify(modelDebug, null, 2)}
              </pre>
            )}
          </div>
        ) :
        <ResponsiveContainer width="100%" height={520}>
          <BarChart data={showPercent ? toPercent(crDaily(modelDaily), modelKeys) : crDaily(modelDaily)} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
            <YAxis tickFormatter={v => showPercent ? (Number(v) || 0).toFixed(0) + '%' : (v / 1e12).toFixed(1) + 'T'} domain={showPercent ? [0, 100] : ['auto', 'auto']} />
            <Tooltip formatter={(value) => value != null ? (showPercent ? value.toFixed(1) + '%' : Number(value).toLocaleString() + ' tokens') : '—'} />
            <Legend
              onClick={legendClick}
              formatter={legendFormatter}
              payload={modelKeys.map((model, i) => ({
                value: modelLabels[model] || model,
                dataKey: vk(model),
                color: ASTRA_COLORS[model] || MODEL_COLORS[i % MODEL_COLORS.length],
                type: 'rect',
              }))}
            />
            {modelKeys.map((model, i) => (
              visible[vk(model)] !== false && (
                <Bar
                  key={model}
                  dataKey={model}
                  stackId="a"
                  fill={ASTRA_COLORS[model] || MODEL_COLORS[i % MODEL_COLORS.length]}
                  name={modelLabels[model] || model}
                />
              )
            ))}
          </BarChart>
        </ResponsiveContainer>
      ) : tab === 'models-by-provider' ? (
        modelByProviderDaily.length === 0 ? <div style={{ padding: 20 }}>No model data for this provider</div> :
        <ResponsiveContainer width="100%" height={520}>
          <BarChart data={showPercent ? toPercent(crDaily(modelByProviderDaily), modelByProviderKeys) : crDaily(modelByProviderDaily)} margin={{ top: 10, right: 30, left: 10, bottom: 60 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" minTickGap={30} angle={-35} textAnchor="end" height={60} />
            <YAxis tickFormatter={v => showPercent ? (Number(v) || 0).toFixed(0) + '%' : (v / 1e12).toFixed(1) + 'T'} domain={showPercent ? [0, 100] : ['auto', 'auto']} />
            <Tooltip formatter={(value) => value != null ? (showPercent ? value.toFixed(1) + '%' : Number(value).toLocaleString() + ' tokens') : '—'} />
            <Legend
              onClick={legendClick}
              formatter={legendFormatter}
              payload={modelByProviderKeys.map((model, i) => ({
                value: modelByProviderLabels[model] || model,
                dataKey: vk(model),
                color: ASTRA_COLORS[model] || MODEL_COLORS[i % MODEL_COLORS.length],
                type: 'rect',
              }))}
            />
            {modelByProviderKeys.map((model, i) => (
              visible[vk(model)] !== false && (
                <Bar
                  key={model}
                  dataKey={model}
                  stackId="a"
                  fill={ASTRA_COLORS[model] || MODEL_COLORS[i % MODEL_COLORS.length]}
                  name={modelByProviderLabels[model] || model}
                />
              )
            ))}
          </BarChart>
        </ResponsiveContainer>
      ) : tab === 'corr' ? (
        (() => {
          const isRevenue = orCorrMode === 'revenue';
          const color = provider === 'openai' ? '#3498db' : '#e74c3c';
          const label = provider === 'openai' ? 'OpenAI' : 'Anthropic';
          const points = isRevenue
            ? (provider === 'openai' ? orOpenaiRevenuePoints : corrRevenuePoints.filter(p => p.provider === 'anthropic'))
            : (corrArrByProvider[provider] || []);
          const yKey = isRevenue ? 'revenue' : 'arr';
          const xLabel = isRevenue ? 'Quarterly OpenRouter spend (sum of daily spend)' : '28-day trailing spend';
          const yLabel = isRevenue ? 'Quarterly revenue ($B)' : 'Reported ARR';
          // Q4 2026 projection from Anthropic's daily estimated OpenRouter spend.
          // Same for OpenAI, from OpenAI's own daily spend and its quarterly revenue
          // estimates; each company's projection is converted with its own trend fit.
          const orProj = projectQ4_2026((corrSpend[provider] || []).map(d => ({ date: d.date, value: d.spend })));
          const orRevPoints = provider === 'openai'
            ? orOpenaiRevenuePoints
            : corrRevenuePoints.filter(p => p.provider === 'anthropic');
          const orRevFit = linearFit(orRevPoints, 'spend', 'revenue');
          const orFit = isRevenue ? orRevFit : null;
          const orMarkers = isRevenue && orProj
            ? q4ProjectionMarkers(orFit, orProj.flatTotal, orProj.growthTotal, 'spend', provider)
            : [];
          // Use yKey as the trend output field so the line shares the YAxis dataKey
          // (arr or revenue), matching the Ramp Anthropic Correlation chart.
          // Trend line: fit on the displayed provider's historical quarterly
          // points only (projected Q4 markers are separate and never in the fit).
          // Anthropic keeps orRevFit, which also converts the Q4 projection panel.
          const trendRevFit = isRevenue ? orRevFit : null;
          const trend = isRevenue && trendRevFit
            ? trendFromFit(trendRevFit, 'spend', yKey, points.map(p => p.spend))
            : scatterTrend(points, 'spend', yKey, yKey);
          // Fit parameters of the trend line drawn above (same OLS, same points), for
          // the tooltip's variance-from-trend and the table below.
          const trendFit = linearFit(points, 'spend', yKey);
          // ARR mode: project the trailing 28-day spend as of Dec 31, 2026 under both
          // scenarios and convert it with this company's ARR trend fit (historical
          // ARR points only). Markers are separate and never enter the fit.
          const arrProj = !isRevenue
            ? projectArrTrailing28((corrSpend[provider] || []).map(d => ({ date: d.date, value: d.spend })))
            : null;
          const arrMarkers = arrProj && trendFit
            ? arrProjectionMarkers(trendFit, arrProj.flatX, arrProj.growthX, provider)
            : [];
          const arrAt = (x) => (trendFit && x != null && Number.isFinite(x) ? trendFit.intercept + trendFit.slope * x : null);
          const rVal = formatCorrR(pearsonR(points, 'spend', yKey));
          const rText = points.length ? `${label} n = ${points.length}${rVal ? `, r = ${rVal}` : ''}` : '';
          const caption = isRevenue
            ? (provider === 'openai'
              ? `X-axis is the sum of daily estimated OpenRouter spend within each calendar quarter (Jan-Mar, Apr-Jun, Jul-Sep, Oct-Dec). Y-axis is estimated OpenAI quarterly revenue from hard-coded third-party and press figures (The Latent estimates for 2023-Q1 to 2025-Q2, Danske estimates for 2025-Q3 and 2025-Q4, press / investor figures for 2026-Q1 and 2026-Q2, CFO interview for 2026-Q3), to be replaced by official reported numbers when available. Quarters without OpenRouter spend data are omitted (the OpenRouter series starts Jan 1, 2025), as is 2026-Q4, which has no revenue figure.${rText ? ` ${rText}.` : ''}`
              : `X-axis is the sum of daily estimated OpenRouter spend within each calendar quarter (Jan-Mar, Apr-Jun, Jul-Sep, Oct-Dec). Y-axis is GAAP quarterly revenue, the same Anthropic figures used on the Ramp Anthropic Correlation tab (Form 424B4 filed Nov 19, 2026 and S-1/A filed Nov 2, 2026). 2026-Q4 is omitted because it has no reported revenue.${rText ? ` ${rText}.` : ''}`)
            : `X-axis is the trailing 28-day average daily estimated OpenRouter spend nearest each ARR date. Y-axis is hard-coded reported ARR.${rText ? ` ${rText}.` : ''}`;
          if (!points.length) {
            return <div style={{ padding: 20 }}>No matched points for this mode.</div>;
          }
          return (
            <div>
              <ResponsiveContainer width="100%" height={480}>
                <ScatterChart margin={{ top: 10, right: 30, left: 10, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" dataKey="spend" name={xLabel} tickFormatter={v => '$' + (v / 1e6).toFixed(1) + 'M'} />
                  <YAxis
                    type="number"
                    dataKey={yKey}
                    name={yLabel}
                    tickFormatter={v => isRevenue ? ('$' + Number(v).toFixed(1) + 'B') : ('$' + (v / 1e9).toFixed(0) + 'B')}
                  />
                  <ZAxis range={[80, 80]} />
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || !payload.length) return null;
                      const row = payload.map(p => p && p.payload).find(p => p && p.provider);
                      if (!row) return null;
                      const pointLabel = row.provider === 'openai' ? 'OpenAI' : 'Anthropic';
                      return (
                        <div style={{ background: '#fff', color: '#111', border: '1px solid #ccc', padding: '6px 10px', fontSize: 12 }}>
                          <div>{pointLabel}{isRevenue ? ` ${row.quarter}` : ` ${row.date}`}</div>
                          <div>{xLabel}: {'$' + (Number(row.spend) / 1e6).toFixed(2) + 'M'}</div>
                          <div>{isRevenue ? `${row.projected ? 'Implied revenue (trend line)' : 'Quarterly revenue'}: $${Number(row.revenue).toFixed(3)}B` : `${row.projected ? 'Implied ARR (trend line)' : 'ARR'}: $${(Number(row.arr) / 1e9).toFixed(1)}B`}</div>
                          {!isRevenue && row.unverified && <div>Unverified: news report, Dec 3, 2026</div>}
                          {isRevenue && row.estimate && <div>Estimate, not official reported revenue</div>}
                          {isRevenue && row.source && <div>Source: {row.source}</div>}
                          {(() => {
                            if (row.projected || !trendFit) return null;
                            const x = Number(row.spend);
                            const reported = Number(row[yKey]);
                            if (!Number.isFinite(x) || !Number.isFinite(reported)) return null;
                            const implied = trendFit.intercept + trendFit.slope * x;
                            const pct = varianceFromTrendPct(reported, implied);
                            if (pct == null) return null;
                            const fmt = v => (isRevenue ? '$' + v.toFixed(3) + 'B' : '$' + (v / 1e9).toFixed(2) + 'B');
                            return (
                              <div style={{ marginTop: 3, borderTop: '1px solid #ddd', paddingTop: 3 }}>
                                <div><b>Variance from trend: {formatSignedPct(pct)}</b></div>
                                <div style={{ color: '#555' }}>Trend-implied {isRevenue ? 'quarterly revenue' : 'ARR'}: {fmt(implied)} · reported: {fmt(reported)}</div>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    }}
                  />
                  {/* Scatter series have no dataKey, so the shared legendClick could not toggle them; use the namespaced toggle and keep legendFormatter's #333 text. */}
                  <Legend {...chartLegendProps('or-corr', '#333')} />
                  <Scatter name={label} data={points} fill={color} onClick={(e) => handlePointClick(e)} hide={isSeriesHidden('or-corr', label)} />
                  {trend.length === 2 && (
                    <Scatter name="Trend" data={trend} line={{ stroke: '#888', strokeWidth: LINE_STROKE_WIDTH, strokeDasharray: '4 4' }} lineType="joint" legendType="line" shape={() => null} fill="#888" hide={isSeriesHidden('or-corr', 'Trend')} />
                  )}
                  {orMarkers.filter(m => m.scenario === 'flat').length > 0 && (
                    <Scatter name="Q4 2026 (projected): flat hold" data={orMarkers.filter(m => m.scenario === 'flat')} fill={Q4_FLAT_COLOR} legendType="diamond" shape={HollowDiamond} hide={isSeriesHidden('or-corr', 'Q4 2026 (projected): flat hold')}>
                      <LabelList dataKey="label" content={(props) => <Q4MarkerLabel {...props} color={Q4_FLAT_COLOR} dx={-14} dy={-12} />} />
                    </Scatter>
                  )}
                  {orMarkers.filter(m => m.scenario === 'growth').length > 0 && (
                    <Scatter name="Q4 2026 (projected): trailing-2wk growth" data={orMarkers.filter(m => m.scenario === 'growth')} fill={Q4_GROWTH_COLOR} legendType="star" shape={FilledStar} hide={isSeriesHidden('or-corr', 'Q4 2026 (projected): trailing-2wk growth')}>
                      <LabelList dataKey="label" content={(props) => <Q4MarkerLabel {...props} color={Q4_GROWTH_COLOR} dx={10} dy={24} />} />
                    </Scatter>
                  )}
                  {arrMarkers.filter(m => m.scenario === 'flat').length > 0 && (
                    <Scatter name="ARR Dec 31, 2026 (projected): flat hold" data={arrMarkers.filter(m => m.scenario === 'flat')} fill={Q4_FLAT_COLOR} legendType="diamond" shape={HollowDiamond} hide={isSeriesHidden('or-corr', 'ARR Dec 31, 2026 (projected): flat hold')}>
                      <LabelList dataKey="label" content={(props) => <Q4MarkerLabel {...props} color={Q4_FLAT_COLOR} dx={-14} dy={-12} />} />
                    </Scatter>
                  )}
                  {arrMarkers.filter(m => m.scenario === 'growth').length > 0 && (
                    <Scatter name="ARR Dec 31, 2026 (projected): trailing-2wk growth" data={arrMarkers.filter(m => m.scenario === 'growth')} fill={Q4_GROWTH_COLOR} legendType="star" shape={FilledStar} hide={isSeriesHidden('or-corr', 'ARR Dec 31, 2026 (projected): trailing-2wk growth')}>
                      <LabelList dataKey="label" content={(props) => <Q4MarkerLabel {...props} color={Q4_GROWTH_COLOR} dx={10} dy={24} />} />
                    </Scatter>
                  )}
                </ScatterChart>
              </ResponsiveContainer>
              <p style={{ fontSize: 13, color: '#666', marginTop: 8 }}>{caption}</p>
              {isRevenue && orMarkers.length > 0 && (
                <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>
                  Q4 2026 (projected) markers: X = projected Q4 spend; Y = revenue implied by the trend line at that X ({orMarkers.map(m => `${m.scenario === 'flat' ? 'flat hold' : 'trailing-2wk growth'}: $${(m.spend / 1e6).toFixed(1)}M → $${m.revenue.toFixed(2)}B`).join('; ')}). Not reported revenue.
                </p>
              )}
              {!isRevenue && arrMarkers.length > 0 && (
                <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>
                  ARR (projected) markers: X = projected trailing 28-day average daily spend at Dec 31, 2026; Y = ARR implied by the ARR trend line at that X ({arrMarkers.map(m => `${m.scenario === 'flat' ? 'flat hold' : 'trailing-2wk growth'}: $${(m.spend / 1e6).toFixed(2)}M → $${(m.arr / 1e9).toFixed(2)}B`).join('; ')}). Not reported ARR.
                </p>
              )}
              {!isRevenue && (
                <ArrProjectionPanel
                  proj={arrProj}
                  flatArr={arrAt(arrProj ? arrProj.flatX : null)}
                  growthArr={arrAt(arrProj ? arrProj.growthX : null)}
                  fitPoints={points.length}
                  company={provider === 'openai' ? 'OpenAI' : 'Anthropic'}
                />
              )}
              {isRevenue && (
              <Q4ProjectionPanel
                proj={orProj}
                flatRevenueB={impliedQ4Revenue(orRevFit, orProj ? orProj.flatTotal : null)}
                growthRevenueB={impliedQ4Revenue(orRevFit, orProj ? orProj.growthTotal : null)}
                fitPoints={orRevPoints.length}
                sourceLabel="estimated OpenRouter spend"
                company={provider === 'openai' ? 'OpenAI' : 'Anthropic'}
                estimateNote={provider === 'openai' ? 'OpenAI quarterly revenue figures in the fit are third-party estimates (The Latent, Danske, press / investor figures, CFO interview), not official reported revenue.' : null}
              />
              )}
              <CorrVarianceTable
                mode={orCorrMode}
                rowsByProvider={{
                  // Only the company selected in the Provider dropdown is listed.
                  [provider]: { points, fit: linearFit(points, 'spend', yKey) },
                }}
              />
            </div>
          );
        })()
      ) : tab === 'consolidated' ? (
        consolidatedData.length === 0 ? <div style={{ padding: 20 }}>No consolidated data</div> :
        (() => {
          const sel = CONSOL_PROVIDERS.filter(p => consolProviders[p.key]).map(p => p.key);
          // Shares are normalized over the selected providers only. Dollar values stay the
          // actual estimated spend of each selected provider.
          const rows = consolidatedData.map(d => ({
            ...d,
            trailing28_total: sel.reduce((sum, k) => sum + (d[`trailing28_${k}`] || 0), 0) || (d.trailing28_total == null ? null : 0),
          })).map(d => (d.trailing28_anthropic == null && d.trailing28_openai == null ? { ...d, trailing28_total: null } : d));
          const rowsInRange = crDaily(rows);
          const chartData = showPercent ? toPercent(rowsInRange, sel) : rowsInRange;
          const legendPayload = consolidatedLegendPayload.filter(l => {
            if (sel.includes(l.dataKey)) return true;
            if (l.dataKey === 'trailing28_total') return true;
            return sel.some(k => l.dataKey === `trailing28_${k}`);
          });
          return (
        <ResponsiveContainer width="100%" height={440}>
          <ComposedChart data={chartData} margin={{ top: 10, right: 30, left: 10, bottom: 10 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" minTickGap={40} />
            <YAxis tickFormatter={v => showPercent ? (Number(v) || 0).toFixed(0) + '%' : '$' + (v / 1e6).toFixed(1) + 'M'} domain={showPercent ? [0, 100] : ['auto', 'auto']} allowDataOverflow={showPercent} />
            <Tooltip formatter={(value, name) => {
              if (value == null) return '—';
              // In % view the 28-day trailing lines are dollar amounts, so format them as dollars.
              if (showPercent && String(name || '').startsWith('28-day')) return `$${Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
              return showPercent ? value.toFixed(1) + '%' : `$${Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
            }} />
            <Legend onClick={legendClick} formatter={legendFormatter} payload={legendPayload} />
            {sel.includes('anthropic') && visible.anthropic && <Bar dataKey="anthropic" name="Anthropic" stackId="a" fill="#e74c3c" />}
            {sel.includes('openai') && visible.openai && <Bar dataKey="openai" name="OpenAI" stackId="a" fill="#3498db" />}
            {sel.includes('google') && visible.google && <Bar dataKey="google" name="Google" stackId="a" fill="#a78bfa" />}
            {visible.trailing28_total && <Line type="monotone" dataKey="trailing28_total" name="28-day trailing total" stroke="#f39c12" dot={false} strokeWidth={LINE_STROKE_WIDTH} />}
            {sel.includes('anthropic') && visible.trailing28_anthropic && <Line type="monotone" dataKey="trailing28_anthropic" name="28-day Anthropic" stroke="#c0392b" dot={false} strokeDasharray="4 2" strokeWidth={LINE_STROKE_WIDTH} />}
            {sel.includes('openai') && visible.trailing28_openai && <Line type="monotone" dataKey="trailing28_openai" name="28-day OpenAI" stroke="#2980b9" dot={false} strokeDasharray="4 2" strokeWidth={LINE_STROKE_WIDTH} />}
            {sel.includes('google') && visible.trailing28_google && <Line type="monotone" dataKey="trailing28_google" name="28-day Google" stroke="#7c3aed" dot={false} strokeDasharray="4 2" strokeWidth={LINE_STROKE_WIDTH} />}
          </ComposedChart>
        </ResponsiveContainer>
          );
        })()
      ) : (
        <ResponsiveContainer width="100%" height={440}>
          <ComposedChart data={crDaily(data)} margin={{ top: 10, right: 60, left: 10, bottom: 10 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" minTickGap={40} />
            {tab === 'volume' ? (
              <>
                <YAxis yAxisId="left" tickFormatter={v => (v / 1e12).toFixed(1) + 'T'} />
                {showPrice && <YAxis yAxisId="right" orientation="right" domain={['auto', 'auto']} tickFormatter={v => '$' + Number(v).toFixed(2)} />}
                <Tooltip />
                <Legend onClick={legendClick} formatter={legendFormatter} payload={volumeLegendPayload} />
                {visible.tokens && <Line yAxisId="left" type="monotone" dataKey="tokens" name="Daily tokens" stroke="#8884d8" dot={false} strokeWidth={LINE_STROKE_WIDTH} />}
                {visible.trailing7 && <Line yAxisId="left" type="monotone" dataKey="trailing7" name="7-day trailing" stroke="#82ca9d" dot={false} strokeWidth={LINE_STROKE_WIDTH} />}
                {visible.trailing28 && <Line yAxisId="left" type="monotone" dataKey="trailing28" name="28-day trailing" stroke="#ffc658" dot={false} strokeWidth={LINE_STROKE_WIDTH} />}
                {showPrice && visible.avg_input && <Line yAxisId="right" type="monotone" dataKey="avg_input" name="Avg input $/M" stroke="#ff7300" dot={false} connectNulls strokeWidth={LINE_STROKE_WIDTH} />}
                {showPrice && visible.avg_output && <Line yAxisId="right" type="monotone" dataKey="avg_output" name="Avg output $/M" stroke="#d45087" dot={false} connectNulls strokeWidth={LINE_STROKE_WIDTH} />}
              </>
            ) : (
              <>
                <YAxis yAxisId="left" tickFormatter={v => '$' + (v / 1e6).toFixed(1) + 'M'} />
                <YAxis yAxisId="right" orientation="right" tickFormatter={v => '$' + (v / 1e9).toFixed(0) + 'B'} domain={['auto', 'auto']} />
                <Tooltip formatter={(value, name) => {
                  if (name === 'Reported ARR') return ['$' + (value / 1e9).toFixed(1) + 'B', name];
                  return [value != null ? `$${Number(value).toLocaleString(undefined, { maximumFractionDigits: 0 })}` : '—', name];
                }} />
                <Legend onClick={legendClick} formatter={legendFormatter} payload={spendLegendPayload} />
                {visible.spend && <Line yAxisId="left" type="monotone" dataKey="spend" name="Estimated daily spend" stroke="#8884d8" dot={false} connectNulls strokeWidth={LINE_STROKE_WIDTH} />}
                {visible.trailing28_spend && <Line yAxisId="left" type="monotone" dataKey="trailing28_spend" name="28-day trailing spend" stroke="#ffc658" dot={false} connectNulls strokeWidth={LINE_STROKE_WIDTH} />}
                {visible.arr && <Bar yAxisId="right" dataKey="arr" name="Reported ARR" fill="#e74c3c" barSize={12} />}
              </>
            )}
          </ComposedChart>
        </ResponsiveContainer>
      )}

      {tab === 'spend' && (
        <p style={{ fontSize: 13, color: '#92400e', background: '#fef3c7', border: '1px solid #f59e0b', borderRadius: 6, padding: '8px 10px', marginTop: 8 }}>
          <b>Methodology note: Ramp blended prices.</b> This tab estimates spend as OpenRouter tokens x Ramp&apos;s blended token price (Ramp AI Index price per million tokens, blended 75% input / 25% output), not OpenRouter list prices. It mixes OpenRouter volumes with Ramp-derived pricing, so it is not comparable with the OpenRouter-only Provider Spend tab, which is a list-price ceiling estimate.
        </p>
      )}

      {tab === 'consolidated' && (
        <p style={{ fontSize: 13, color: '#92400e', background: '#fef3c7', border: '1px solid #f59e0b', borderRadius: 6, padding: '8px 10px', marginTop: 8 }}>
          <b>Methodology note: OpenRouter list prices.</b> This tab estimates daily spend for Anthropic, OpenAI and Google as OpenRouter tokens per model (rankings-daily) x that model&apos;s current OpenRouter list price, blended 75% input / 25% output (median price across the model&apos;s endpoints, Models API price as fallback). This is the same list-price method as the Provider Spend tab, a list-price ceiling estimate, and no Ramp prices are used. Today&apos;s list prices are applied to every day. Models with no current list price, mostly retired models, are left out of the dollar series, as on Provider Spend; this mainly affects Anthropic and Google before late 2025, so early shares are less reliable. Use the Providers buttons to choose which providers are shown; with &quot;Show as % share&quot;, shares are normalized to 100% of the selected providers.
        </p>
      )}

      {!isDbxTab(tab) && <p style={{ fontSize: 13, color: '#666', marginTop: 8 }}>
        {isRampTab(tab)
          ? 'Click any legend item to turn that series on or off. The label stays in the legend and turns gray when hidden. Lookback is measured from the latest date in that Ramp dataset, not today. Token Spend and Token Volume default to percent share; use the Share (%) / Index toggle to see Ramp\'s relative index (not dollars or tokens). Makers whose peak share stays under 1% are grouped into Other. Spend per employee can use a log scale; p99 and the top 1% are hidden by default because they dwarf the median.'
          : 'Click any legend item to turn that series on or off. Inactive labels turn light gray; the data is fully removed so the axis rescales. On the Correlation tab, click any dot to remove it. Model Mix shows daily stacked bars of top models. Task Categories shows weekly stacked estimates by use-case (programming, finance, health, etc.) from OpenRouter’s sampled category data. Macro Categories rolls those into OpenRouter’s official Code / Data / Agent / General groups (plus unclassified remainder).'}
      </p>}
    </div>
  );
}
