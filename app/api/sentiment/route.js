import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

// AI Sentiment Index (sentimentindex.ai). Reads the latest committed snapshot in
// data/sentiment/snapshots (files named <UTC stamp>_daily.json, same idea as the
// Databricks snapshots). Snapshots hold complete days only.
const SNAPSHOT_DIR = path.join(process.cwd(), 'data', 'sentiment', 'snapshots');
const SNAPSHOT_RE = /^(\d{8}T\d{6}Z)_daily\.json$/;

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const files = fs.readdirSync(SNAPSHOT_DIR)
      .map(name => ({ name, m: SNAPSHOT_RE.exec(name) }))
      .filter(f => f.m)
      .sort((a, b) => a.m[1].localeCompare(b.m[1]));
    if (!files.length) return NextResponse.json({ status: 'empty', note: 'No sentiment snapshots committed yet' });
    const latest = files[files.length - 1];
    const snap = JSON.parse(fs.readFileSync(path.join(SNAPSHOT_DIR, latest.name), 'utf8'));
    const daily = (snap.data || []).map(r => ({
      date: r.date, mean: r.mean, count: r.count, pos: r.pos, neg: r.neg, neu: r.neu,
    }));
    return NextResponse.json({
      status: 'ok',
      snapshot: latest.name,
      collected_at_utc: snap.collected_at_utc || null,
      first_date: snap.first_date || (daily[0] && daily[0].date) || null,
      data_through: snap.data_through || (daily.length ? daily[daily.length - 1].date : null),
      missing_dates: snap.missing_dates || [],
      attribution: snap.attribution || 'AI Sentiment Index (sentimentindex.ai)',
      daily,
    });
  } catch (e) {
    console.error('sentiment route failed', e);
    return NextResponse.json({ status: 'error', error: String(e && e.message || e) }, { status: 500 });
  }
}
