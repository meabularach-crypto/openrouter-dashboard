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

  let data = null;
  let note = '';

  if (dataset === 'token-volume-share') {
    data = loadJson('token_volume_share.json');
    note = 'Weekly token volume share by maker (percent). From Ramp AI Index.';
  } else if (dataset === 'token-spend-share') {
    data = loadJson('token_spend_share.json');
    note = 'Weekly token spend share by maker (percent). From Ramp AI Index.';
  } else if (dataset === 'adoption') {
    data = loadJson('adoption.json');
    note = 'Monthly AI adoption rate overall and by vendor (percent). From Ramp AI Index.';
  } else if (dataset === 'spend-per-employee') {
    data = loadJson('spend_per_employee.json');
    note = 'Monthly AI spend per employee (USD). Overall series. From Ramp AI Index.';
  } else {
    return NextResponse.json({ error: 'Unknown dataset', dataset }, { status: 400 });
  }

  if (!data) {
    return NextResponse.json({
      dataset,
      status: 'missing',
      note: 'Data file not found. Check that data/ramp/*.json are committed.',
      series: [],
    }, { status: 500 });
  }

  return NextResponse.json({
    dataset,
    status: 'ok',
    note,
    series: data,
    meta: {
      count: Array.isArray(data) ? data.length : 0,
      fetchedAt: new Date().toISOString(),
      source: 'ramp-ai-index snapshot 2026-12-01',
    },
  });
}
