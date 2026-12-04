import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

// Vercel cannot read the collector folder on the box (/workspace/databricks-ai-index),
// so timestamped copies of the collector's raw/<UTC>_extracted_charts.json snapshots are
// committed under data/databricks/snapshots/. This route globs that folder and serves the
// latest snapshot by the UTC timestamp in the filename (YYYYMMDDTHHMMSSZ sorts lexically).
// Unlike app/api/ramp/route.js, which reads fixed filenames, a newer snapshot file is
// picked up automatically when it is committed.
export const dynamic = 'force-dynamic';

const SNAPSHOT_DIR = path.join(process.cwd(), 'data', 'databricks', 'snapshots');
const SNAPSHOT_RE = /^(\d{8}T\d{6}Z)_extracted_charts\.json$/;
const SOURCE_URL = 'https://developers.databricks.com/ai-index';

function listSnapshots() {
  try {
    return fs.readdirSync(SNAPSHOT_DIR)
      .map(name => ({ name, match: SNAPSHOT_RE.exec(name) }))
      .filter(e => e.match)
      .map(e => ({ name: e.name, stamp: e.match[1] }))
      .sort((a, b) => a.stamp.localeCompare(b.stamp));
  } catch (e) {
    console.error('Failed to list Databricks snapshots', e);
    return [];
  }
}

function normalizeChart(list, weekCount) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(s => s && typeof s.label === 'string' && Array.isArray(s.values) && s.values.length === weekCount)
    .map(s => ({
      key: `${s.group}|${s.label}`,
      group: s.group,
      label: s.label,
      values: s.values.map(v => (v == null ? null : Number(v))),
    }));
}

function normalize(raw, snapshot) {
  const weeks = Array.isArray(raw.weeks) ? raw.weeks : [];
  const charts = raw.charts || {};
  return {
    snapshot: snapshot.name,
    snapshotTimestamp: snapshot.stamp,
    dataThrough: raw.data_through || null,
    weeks,
    weekLabels: raw.week_labels || [],
    tokenShareProprietary: normalizeChart(charts.tokenShareChart, weeks.length),
    walletShareProprietary: normalizeChart(charts.walletShareChart, weeks.length),
    modelTypeSplit: normalizeChart(charts.openWeightShareChart, weeks.length),
    tokenShareOpenWeight: normalizeChart(charts.ossTokenShareChart, weeks.length),
    walletShareOpenWeight: normalizeChart(charts.ossWalletShareChart, weeks.length),
  };
}

export async function GET() {
  const snapshots = listSnapshots();
  if (!snapshots.length) {
    return NextResponse.json({ status: 'missing', note: 'No Databricks snapshots found in data/databricks/snapshots.' }, { status: 500 });
  }
  // Newest first; fall back to an older snapshot if the newest is unreadable or malformed.
  for (let i = snapshots.length - 1; i >= 0; i--) {
    const snap = snapshots[i];
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(SNAPSHOT_DIR, snap.name), 'utf8'));
      const body = normalize(raw, snap);
      if (!body.weeks.length || !body.tokenShareProprietary.length) throw new Error('snapshot has no weeks or token share series');
      return NextResponse.json({
        status: 'ok',
        note: 'Databricks AI Index (Unity Gateway tokenomics), weekly. Values are percent as published, rounded to 0.1 by Databricks. Week dates are week-start (Monday). Wallet share is a share of list-price spend, not Databricks billing. Proprietary-vs-open-weight split covers Databricks-hosted models only and uses a different denominator from the share charts.',
        ...body,
        availableSnapshots: snapshots.length,
        meta: { fetchedAt: new Date().toISOString(), source: SOURCE_URL },
      });
    } catch (e) {
      console.error('Failed to load Databricks snapshot', snap.name, e);
    }
  }
  return NextResponse.json({ status: 'error', note: 'All Databricks snapshots failed to parse.' }, { status: 500 });
}
