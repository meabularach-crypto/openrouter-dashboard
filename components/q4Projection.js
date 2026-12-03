// Q4 2026 Anthropic spend projection helpers (pure functions, no React).
// All dates are ISO yyyy-mm-dd strings handled in UTC so results do not depend
// on the viewer's time zone.

export const Q4_2026_START = '2026-10-01';
export const Q4_2026_END = '2026-12-31';

export function addDaysIso(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Same calendar date one year earlier (Q4 has no Feb 29 edge case).
export function yearAgoIso(iso) {
  return `${Number(iso.slice(0, 4)) - 1}${iso.slice(4)}`;
}

// Ramp publishes a weekly index keyed by week-ending date. Spread each week's
// value evenly across its 7 days (week_end - 6 through week_end), so a day's
// value is weekly / 7 and 7 consecutive days sum back to one weekly value.
export function weeklyToDaily(weekly) {
  const out = new Map();
  for (const w of weekly || []) {
    if (!w || typeof w.date !== 'string') continue;
    const v = Number(w.value);
    if (!Number.isFinite(v)) continue;
    for (let i = 0; i < 7; i++) {
      const day = addDaysIso(w.date, -i);
      out.set(day, (out.get(day) || 0) + v / 7);
    }
  }
  return Array.from(out, ([date, value]) => ({ date, value })).sort((a, b) => a.date.localeCompare(b.date));
}

// daily: [{ date, value }]. Projects Q4 2026 from whatever data is loaded.
//  - QTD: sum of daily values from Oct 1, 2026 through the latest data date.
//  - Flat hold: latest daily value carried through Dec 31.
//  - Trailing-2wk growth: g = sum(last 14 days) / sum(same 14 dates a year
//    earlier) - 1. Each remaining date = that date's value one year earlier
//    * (1 + g). The alternative (latest daily value * (1 + g) every remaining
//    day) is returned as altGrowthTotal for reference.
export function projectQ4_2026(daily) {
  const rows = (daily || [])
    .filter(d => d && typeof d.date === 'string' && d.value != null && Number.isFinite(Number(d.value)))
    .map(d => ({ date: d.date, value: Number(d.value) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) return null;
  const byDate = new Map(rows.map(r => [r.date, r.value]));
  const latest = rows[rows.length - 1];
  if (latest.date < Q4_2026_START || latest.date > Q4_2026_END) return null;

  let qtd = 0;
  let qtdDays = 0;
  for (const r of rows) {
    if (r.date >= Q4_2026_START && r.date <= latest.date) {
      qtd += r.value;
      qtdDays += 1;
    }
  }

  const remaining = [];
  for (let d = addDaysIso(latest.date, 1); d <= Q4_2026_END; d = addDaysIso(d, 1)) remaining.push(d);

  let trailing14 = 0, yearAgo14 = 0, nCur = 0, nPrior = 0;
  for (let i = 0; i < 14; i++) {
    const d = addDaysIso(latest.date, -i);
    if (byDate.has(d)) { trailing14 += byDate.get(d); nCur += 1; }
    const ya = yearAgoIso(d);
    if (byDate.has(ya)) { yearAgo14 += byDate.get(ya); nPrior += 1; }
  }
  const growth = nCur === 14 && nPrior === 14 && yearAgo14 > 0 ? trailing14 / yearAgo14 - 1 : null;

  const flatRemainder = latest.value * remaining.length;
  let growthRemainder = null;
  let missingYearAgo = 0;
  if (growth != null) {
    growthRemainder = 0;
    for (const d of remaining) {
      const ya = byDate.get(yearAgoIso(d));
      if (ya == null) {
        missingYearAgo += 1;
        growthRemainder += latest.value * (1 + growth);
      } else {
        growthRemainder += ya * (1 + growth);
      }
    }
  }
  const altGrowthRemainder = growth != null ? latest.value * (1 + growth) * remaining.length : null;

  return {
    latestDate: latest.date,
    lastDaily: latest.value,
    qtd,
    qtdDays,
    daysRemaining: remaining.length,
    quarterDays: qtdDays + remaining.length,
    trailing14,
    yearAgo14,
    growth,
    flatTotal: qtd + flatRemainder,
    growthTotal: growthRemainder != null ? qtd + growthRemainder : null,
    altGrowthTotal: altGrowthRemainder != null ? qtd + altGrowthRemainder : null,
    missingYearAgo,
  };
}

// Least-squares fit y = intercept + slope * x.
export function linearFit(points, xKey, yKey) {
  const pts = (points || []).filter(p => p && Number.isFinite(Number(p[xKey])) && Number.isFinite(Number(p[yKey])));
  const n = pts.length;
  if (n < 2) return null;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (const p of pts) {
    const x = Number(p[xKey]);
    const y = Number(p[yKey]);
    sumX += x; sumY += y; sumXY += x * y; sumXX += x * x;
  }
  const denom = n * sumXX - sumX * sumX;
  if (!denom) return null;
  const slope = (n * sumXY - sumX * sumY) / denom;
  return { slope, intercept: (sumY - slope * sumX) / n };
}
