import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.join(process.cwd(), 'data', 'ramp');

function loadJson(filename) {
  try {
    const full = path.join(DATA_DIR, filename);
    if (!fs.existsSync(full)) return null;
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (e) {
    console.error('Failed to load', filename, e);
    return null;
  }
}

export async function GET(req) {
  const url = new URL(req.url);
  const dataset = url.searchParams.get('dataset') || 'token-volume-share';

  const map = {
    'token-volume-share': { file: 'token_volume_share.json', note: 'Weekly token volume share by maker (percent).' },
    'token-spend-share': { file: 'token_spend_share.json', note: 'Weekly token spend share by maker (percent).' },
    'token-volume-index': { file: 'token_volume_index.json', note: 'Weekly token volume index by maker (Ramp index, not dollars or tokens).' },
    'token-spend-index': { file: 'token_spend_index.json', note: 'Weekly token spend index by maker (Ramp index, not dollars or tokens).' },
    'adoption': { file: 'adoption.json', note: 'Monthly AI adoption rate overall and by vendor (percent).' },
    'spend-per-employee': { file: 'spend_per_employee.json', note: 'Monthly AI spend per employee (USD). Overall series.' },
    'ai-share-of-spend': { file: 'ai_share_of_spend.json', note: 'Monthly AI share of business spend excluding payroll (percent).' },
    'token-prices': { file: 'token_prices.json', note: 'Daily blended price per million tokens (Anthropic, OpenAI, blend).' },
    'anthropic-token-spend-quarterly': { file: 'anthropic_token_spend_quarterly.json', note: 'Quarterly sum of weekly Anthropic token spend index.' },
    'anthropic-token-spend-trailing28': { file: 'anthropic_token_spend_trailing28.json', note: 'Trailing 28-day (4-week) sum of weekly Anthropic token spend index, by week ending date.' },
    'anthropic-quarterly-revenue': { file: 'anthropic_quarterly_revenue.json', note: 'GAAP quarterly revenue from Anthropic 424B4 (Nov 19, 2026) and S-1/A (Nov 2, 2026), Quarterly Consolidated Statements of Operations. Fiscal quarters are calendar quarters. Figures in billions of USD.' },
  };

  const entry = map[dataset];
  if (!entry) {
    return NextResponse.json({ error: 'Unknown dataset', dataset }, { status: 400 });
  }

  const data = loadJson(entry.file);
  if (!data) {
    return NextResponse.json({
      dataset,
      status: 'missing',
      note: `Data file ${entry.file} not found.`,
      series: [],
    }, { status: 500 });
  }

  return NextResponse.json({
    dataset,
    status: 'ok',
    note: entry.note,
    series: data,
    meta: {
      count: Array.isArray(data) ? data.length : 0,
      fetchedAt: new Date().toISOString(),
      source: 'ramp-ai-index',
    },
  });
}
