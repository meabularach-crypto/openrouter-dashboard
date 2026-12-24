// "Custom range" lookback option, shared by every lookback control in the OpenRouter and Ramp sections.
// A custom range is { start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' } (either may be '' while unset).

export const CUSTOM_RANGE = 'custom';

export function addDaysIso(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function isValidRange(range) {
  return Boolean(range && range.start && range.end && range.start <= range.end);
}

export function rangeStatus(range) {
  if (!range || !range.start || !range.end) return 'incomplete';
  if (range.start > range.end) return 'invalid';
  return 'ok';
}

// Daily series: exact dates, inclusive. An incomplete range leaves the rows unchanged;
// an invalid range (start after end) yields no rows.
export function filterDailyRange(rows, range, key = 'date') {
  if (!rows || !rows.length) return rows || [];
  const st = rangeStatus(range);
  if (st === 'incomplete') return rows;
  if (st === 'invalid') return [];
  return rows.filter(r => r[key] >= range.start && r[key] <= range.end);
}

// Weekly series: keep weeks whose start is on or after the start date and on or before the
// end date. weekStartOf maps a row to its week's start date (Monday); default is the key itself.
// An incomplete range leaves the rows unchanged; an invalid range yields no rows.
export function filterWeeklyRange(rows, range, key = 'week', weekStartOf = null) {
  if (!rows || !rows.length) return rows || [];
  const st = rangeStatus(range);
  if (st === 'incomplete') return rows;
  if (st === 'invalid') return [];
  const ws = weekStartOf || (r => r[key]);
  return rows.filter(r => {
    const s = ws(r);
    return s >= range.start && s <= range.end;
  });
}

// Earliest/latest date present in rows (for date-input min/max).
export function dateBounds(rows, key = 'date') {
  let min = null, max = null;
  for (const r of rows || []) {
    const d = r && r[key];
    if (typeof d !== 'string' || !d) continue;
    if (min == null || d < min) min = d;
    if (max == null || d > max) max = d;
  }
  return { min, max };
}
