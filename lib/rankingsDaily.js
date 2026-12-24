import { readFile } from 'fs/promises';
import { gunzipSync } from 'zlib';
import path from 'path';
import { RANKINGS } from './openrouterListPrice';

// Shared loader for OpenRouter's rankings-daily dataset, used by every route that reads the
// un-categorised daily rows.
//
// Why: OpenRouter limits rankings-daily to 500 requests per account per day. Each route used to
// request its own start/end window (and Custom range requests the full Since Jan 1 2025 history),
// so the dashboard used many requests per page view. When the limit is hit, OpenRouter answers
// HTTP 429 and the routes skipped the failed window, returning HTTP 200 with empty lists.
//
// What this does:
// 1. Always request the same half-year windows (2025-01-01..2025-06-30, 2025-07-01..2025-12-31,
//    2026-01-01..2026-06-30, 2026-07-01..yesterday, ...) under one shared URL per window, cached
//    for 6 hours, and slice the rows to the dates the route asked for. Rows are per model per
//    day, so a slice equals the window request it replaces.
// 2. If a shared window fails (e.g. 429), try the exact requested window URL, then look for a
//    cached response that covers the requested dates: the legacy per-window URLs of the preset
//    lookbacks (both header variants the routes used) and the shared windows. Only responses
//    already in Next's fetch cache are used (cache: 'only-if-cached'); nothing new is requested.
// 3. If cached live data still does not cover the requested dates, fill the missing dates from
//    the bundled saved snapshot (data through 2026-12-21) and say so in the result.
// 4. If the dates still cannot be covered, throw RankingsDailyError so the route returns an
//    error the tab displays, instead of an empty success.

export const SNAPSHOT_FILE = 'data/openrouter-rankings/rankings-daily-snapshot.json.gz.b64';
const SHARED_REVALIDATE = 6 * 3600;
const LEGACY_REVALIDATE = 3600;
// Days values the lookback presets request (each maps to its own legacy URL).

export class RankingsDailyError extends Error {}

let blockedUntil = 0;
let lastReset = null;
let lastKind = null;
// Daily-limit block, kept separately so a later per-minute 429 does not hide it.
let dayBlockedUntil = 0;
let dayReset = null;

const iso = d => d.toISOString().slice(0, 10);
export function addDays(isoDate, n) {
  const d = new Date(isoDate + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
export function yesterdayUtc() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return iso(d);
}

const urlFor = (start, end) => `${RANKINGS}?start_date=${start}&end_date=${end}`;
const rowsOf = raw => (Array.isArray(raw) ? raw : (raw && (raw.data || raw.rows)) || []);
const rowDate = r => String(r.date || '').slice(0, 10);

function halfYearWindows(yesterday) {
  const wins = [];
  for (let y = 2025; ; y += 1) {
    for (const [a, b] of [[`${y}-01-01`, `${y}-06-30`], [`${y}-07-01`, `${y}-12-31`]]) {
      if (a > yesterday) break;
      wins.push({ start: a, end: b > yesterday ? yesterday : b });
    }
    if (`${y}-07-01` > yesterday) break;
  }
  return wins;
}

// Describe the limit that was hit, using the 429 body when available.
function limitText(info) {
  const when = resetText(info.reset);
  if (info.rateLimited && info.perMinute && !info.perDay) {
    return `OpenRouter's per-minute data request limit is reached (resets ${when})`;
  }
  if (info.rateLimited) return `OpenRouter's daily data limit is reached (resets ${when})`;
  return 'Live OpenRouter rankings-daily data could not be loaded';
}

function resetText(resetHeader) {
  const ms = Number(resetHeader);
  if (!Number.isFinite(ms) || ms <= 0) return '7:00 PM ET (00:00 UTC)';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
  }).formatToParts(new Date(ms));
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return `${p.weekday}, ${p.month} ${p.day}, ${p.hour}:${p.minute} ${p.dayPeriod} ET`;
}

async function requestUpstream(url, key, headers, revalidate, info) {
  // While OpenRouter says the daily limit is exhausted, don't spend more requests until
  // the reset time (per server instance). Fallbacks below still serve cached/saved data.
  if (dayBlockedUntil > Date.now()) {
    info.rateLimited = true;
    info.perDay = true;
    if (dayReset) info.reset = dayReset;
    info.statuses.push(429);
    return null;
  }
  if (blockedUntil > Date.now()) {
    info.rateLimited = true;
    if (lastReset) info.reset = lastReset;
    info.perMinute = lastKind === 'minute';
    info.perDay = lastKind === 'day';
    info.statuses.push(429);
    return null;
  }
  try {
    const res = await fetch(url, { headers, next: { revalidate } });
    if (!res.ok) {
      info.statuses.push(res.status);
      let body = '';
      try { body = await res.text(); } catch { /* ignore body read errors */ }
      if (res.status === 429) {
        info.rateLimited = true;
        if (/per-minute|requests\/min|rpm/i.test(body)) { info.perMinute = true; lastKind = 'minute'; }
        else if (/per-account|per day|requests\/day|rpd/i.test(body)) { info.perDay = true; lastKind = 'day'; }
        if (info.perDay) {
          const ms2 = Number(res.headers.get('x-ratelimit-reset'));
          dayBlockedUntil = Number.isFinite(ms2) && ms2 > Date.now() ? ms2 : Date.now() + 10 * 60 * 1000;
          dayReset = res.headers.get('x-ratelimit-reset');
        }
        const reset = res.headers.get('x-ratelimit-reset');
        if (reset) info.reset = reset;
        const ms = Number(reset);
        blockedUntil = Number.isFinite(ms) && ms > Date.now() ? ms : Date.now() + 10 * 60 * 1000;
        lastReset = reset || null;
      }
      return null;
    }
    const rows = rowsOf(await res.json());
    return rows.length ? rows : null;
  } catch (e) {
    info.statuses.push(String(e && e.message || e));
    return null;
  }
}

// Fallback read of a legacy window URL, using the same options the routes used before
// (so Next's fetch cache key matches). If the response is in the cache, Next serves it
// (even when stale, while OpenRouter is failing) without a successful upstream call.
// Each URL+header variant is tried over the network at most once per server instance per
// 30 minutes, so probing cannot burn the daily quota; later calls read the cache only.
const probeMemo = new Map();
const PROBE_TTL = 30 * 60 * 1000;
async function readFallback(url, headers, info) {
  const k = url + (headers['Content-Type'] ? '#ct' : '#noct');
  const prev = probeMemo.get(k);
  const mayProbe = !prev || Date.now() - prev.at > PROBE_TTL;
  if (!mayProbe) {
    if (prev.rows) return prev.rows;
    // Cache-only read: never goes to the network.
    try {
      const res = await fetch(url, { headers, cache: 'only-if-cached', mode: 'same-origin' });
      if (!res.ok) return null;
      const rows = rowsOf(await res.json());
      return rows.length ? rows : null;
    } catch { return null; }
  }
  let rows = null;
  try {
    const res = await fetch(url, { headers, next: { revalidate: LEGACY_REVALIDATE } });
    if (res.ok) {
      rows = rowsOf(await res.json());
      if (!rows.length) rows = null;
    } else {
      info.statuses.push(res.status);
      if (res.status === 429) {
        info.rateLimited = true;
        const reset = res.headers.get('x-ratelimit-reset');
        if (reset) info.reset = reset;
        try {
          const body = await res.text();
          if (/per-minute|requests\/min|rpm/i.test(body)) info.perMinute = true;
          else if (/per-account|per day|requests\/day|rpd/i.test(body)) info.perDay = true;
          if (info.perDay) {
            const ms2 = Number(res.headers.get('x-ratelimit-reset'));
            dayBlockedUntil = Number.isFinite(ms2) && ms2 > Date.now() ? ms2 : Date.now() + 10 * 60 * 1000;
            dayReset = res.headers.get('x-ratelimit-reset');
          }
        } catch { /* ignore */ }
      }
    }
  } catch (e) {
    info.statuses.push(String(e && e.message || e));
  }
  probeMemo.set(k, { at: Date.now(), rows });
  return rows;
}

let snapshotPromise = null;
async function loadSnapshot() {
  if (!snapshotPromise) {
    snapshotPromise = readFile(path.join(process.cwd(), SNAPSHOT_FILE))
      .then(buf => rowsOf(JSON.parse(gunzipSync(Buffer.from(buf.toString('utf8'), 'base64')).toString('utf8'))))
      .catch(() => { snapshotPromise = null; return []; });
  }
  return snapshotPromise;
}

function coverage(rows) {
  let min = null, max = null;
  const dates = new Set();
  for (const r of rows) {
    const d = rowDate(r);
    if (!d) continue;
    dates.add(d);
    if (min == null || d < min) min = d;
    if (max == null || d > max) max = d;
  }
  return { min, max, dates };
}

// Does a cached response fully cover [start, end]? The end may be a day or two short of the
// requested end only if the response was fetched on an earlier day; we require the response to
// reach the requested end so a preset never silently loses its latest days.
function covers(cov, start, end) {
  return cov.min != null && cov.min <= start && cov.max >= end;
}

/**
 * Load rankings-daily rows for [start, end] (inclusive, YYYY-MM-DD).
 * exactWindows: the windows the route used to request (kept as cache candidates).
 * Returns { rows, source: 'live'|'cached'|'snapshot', notice, snapshotThrough, dataThrough }.
 */
export async function loadRankingsDaily({ key, start, end, exactWindows = null }) {
  const yesterday = yesterdayUtc();
  const info = { statuses: [], rateLimited: false, reset: null, perMinute: false, perDay: false };
  const hdrShared = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const hdrLegacyNoCT = { Authorization: `Bearer ${key}` };

  // 1. Shared half-year windows.
  const shared = halfYearWindows(yesterday).filter(w => w.end >= start && w.start <= end);
  const got = [];
  let sharedOk = shared.length > 0;
  for (const w of shared) {
    const rows = await requestUpstream(urlFor(w.start, w.end), key, hdrShared, SHARED_REVALIDATE, info);
    if (!rows) { sharedOk = false; break; }
    got.push({ ...w, rows });
  }
  if (sharedOk) {
    const rows = got.flatMap(w => w.rows).filter(r => { const d = rowDate(r); return d >= start && d <= end; });
    if (rows.length) return { rows, source: 'live', notice: null, snapshotThrough: null, dataThrough: coverage(rows).max };
  }

  // 2. Fallbacks from cache.
  const candidates = [];
  const tried = new Set();
  const consider = (rows, label) => {
    if (!rows) return;
    const cov = coverage(rows);
    candidates.push({ rows, cov, label });
  };

  // 2a. The exact window(s) the route used to request (may still be cached).
  // Exact windows are only tried when they are the 90-day preset window (the cached one).
  const exact = (exactWindows && exactWindows.length ? exactWindows : [{ start, end }])
    .filter(w => w.start === addDays(yesterday, -89) && w.end === yesterday);
  for (const w of exact) {
    for (const h of [hdrShared, hdrLegacyNoCT]) {
      const u = urlFor(w.start, w.end) + (h === hdrShared ? '#ct' : '#noct');
      if (tried.has(u)) continue;
      tried.add(u);
      consider(await readFallback(urlFor(w.start, w.end), h, info), 'exact');
    }
  }

  const fullCover = () => candidates.find(c => c.label === 'exact' && covers(c.cov, start, end))
    || candidates.filter(c => covers(c.cov, start, end)).sort((a, b) => (a.cov.max < b.cov.max ? 1 : -1))[0];

  if (!fullCover()) {
    // 2b. Legacy preset windows and shared windows, cache only.
    // Only the 90-day preset window is tried: it is the one known to stay cached, and
    // probing many legacy URLs would spend quota and hit the per-minute limit.
    const legacy = [{ start: addDays(yesterday, -89), end: yesterday }];
    for (const w of legacy) {
      // Header variant that the caching routes used first.
      for (const h of [hdrShared, hdrLegacyNoCT]) {
        const k = urlFor(w.start, w.end) + (h === hdrShared ? '#ct' : '#noct');
        if (tried.has(k)) continue;
        tried.add(k);
        consider(await readFallback(urlFor(w.start, w.end), h, info), 'cached');
        if (fullCover()) break;
      }
      if (fullCover()) break;
    }
  }

  const hit = fullCover();
  if (hit) {
    const rows = hit.rows.filter(r => { const d = rowDate(r); return d >= start && d <= end; });
    if (rows.length) {
      return {
        rows, source: 'cached', snapshotThrough: null, dataThrough: coverage(rows).max,
        notice: info.rateLimited
          ? `${limitText(info)}; showing the most recent cached OpenRouter data.`
          : null,
      };
    }
  }

  // Best partial live coverage: cached candidate that reaches the requested end and overlaps.
  const partial = candidates
    .filter(c => c.cov.max >= end && c.cov.min <= end && c.cov.min > start)
    .sort((a, b) => (a.cov.min < b.cov.min ? -1 : 1))[0] || null;

  // 3. Saved snapshot for the dates live data does not cover.
  const snap = await loadSnapshot();
  if (snap.length) {
    const sc = coverage(snap);
    const liveFrom = partial ? partial.cov.min : null;
    const snapNeededUntil = liveFrom ? addDays(liveFrom, -1) : end;
    const snapCoversStart = sc.min <= start;
    const snapReaches = sc.max >= snapNeededUntil;
    if (snapCoversStart && (snapReaches || !liveFrom)) {
      const rows = [];
      for (const r of snap) {
        const d = rowDate(r);
        if (d < start || d > end) continue;
        if (liveFrom && d >= liveFrom) continue;
        rows.push(r);
      }
      if (liveFrom) {
        for (const r of partial.rows) {
          const d = rowDate(r);
          if (d >= liveFrom && d <= end && d >= start) rows.push(r);
        }
      }
      if (rows.length) {
        const through = coverage(rows).max;
        const why = `${limitText(info)}.`;
        const notice = liveFrom
          ? `${why} Dates before ${liveFrom} come from a saved snapshot of OpenRouter rankings-daily (saved Dec 22, 2026); ${liveFrom} to ${through} is cached OpenRouter data.`
          : `${why} Showing a saved snapshot of OpenRouter rankings-daily with data through ${through} (saved Dec 22, 2026).`;
        return { rows, source: 'snapshot', notice, snapshotThrough: sc.max, snapshotUsedBefore: liveFrom, dataThrough: through };
      }
    }
  }

  // 4. Nothing usable: error, never an empty success.
  const msg = info.rateLimited
    ? `${limitText(info)}, and no cached data covers ${start} to ${end}. Please try again after the reset.`
    : `OpenRouter rankings-daily data could not be loaded for ${start} to ${end}${info.statuses.length ? ` (status ${info.statuses.join(', ')})` : ''}.`;
  throw new RankingsDailyError(msg);
}

// Small helper for routes: fields to merge into the JSON response.
export function rankingsMeta(loaded) {
  if (!loaded || loaded.source === 'live') return {};
  return {
    data_source: loaded.source,
    data_notice: loaded.notice,
    data_through: loaded.dataThrough,
    ...(loaded.snapshotThrough ? { snapshot_through: loaded.snapshotThrough } : {}),
  };
}
