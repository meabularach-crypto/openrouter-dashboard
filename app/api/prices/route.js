import { NextResponse } from 'next/server';
import rampPricesModule from '../../../data/ramp/ramp-prices.js';

const RAMP_PRICES = rampPricesModule.default || rampPricesModule;

// Final fallback, used only before Ramp's first price for a provider.
const HISTORICAL = {
  anthropic: { input: 2.8, output: 12.0 },
  openai:    { input: 1.8, output: 7.5 },
};

function priceRow(date, input, output, source) {
  return {
    date,
    median_input: input,
    median_output: output,
    avg_input: input,
    avg_output: output,
    n_models: 0,
    source,
  };
}

function buildWindows(series) {
  const windows = [];
  for (const row of series) {
    const last = windows[windows.length - 1];
    if (last && last.source === row.source) {
      last.end = row.date;
      last.days += 1;
    } else {
      windows.push({ source: row.source, start: row.date, end: row.date, days: 1 });
    }
  }
  return windows;
}

export async function GET(req) {
  const url = new URL(req.url);
  const provider = (url.searchParams.get('provider') || 'anthropic').toLowerCase();

  const rampDates = Object.keys(RAMP_PRICES)
    .filter(date => Number(RAMP_PRICES[date][provider]) > 0)
    .sort();
  const firstRampDate = rampDates[0] || null;
  const lastRampDate = rampDates[rampDates.length - 1] || null;

  // Range: 2025-01-01 through yesterday (UTC).
  const start = new Date('2025-01-01T00:00:00Z');
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() - 1);

  const byDate = {};
  let lastRampPrice = null;
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    const ramp = RAMP_PRICES[date] ? Number(RAMP_PRICES[date][provider]) : NaN;
    const hist = HISTORICAL[provider];
    if (ramp > 0) {
      lastRampPrice = ramp;
      byDate[date] = priceRow(date, ramp, ramp, 'ramp_primary');
    } else if (lastRampPrice != null) {
      byDate[date] = priceRow(date, lastRampPrice, lastRampPrice, 'ramp_carry_forward');
    } else if (hist) {
      byDate[date] = priceRow(date, hist.input, hist.output, 'static_fallback');
    }
  }

  const series = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));

  return NextResponse.json({
    series,
    daily: series,
    meta: {
      provider,
      rangeStart: start.toISOString().slice(0, 10),
      rangeEnd: end.toISOString().slice(0, 10),
      priceSourceWindows: buildWindows(series),
      rampCoverage: firstRampDate ? { start: firstRampDate, end: lastRampDate } : null,
      fetchedAt: new Date().toISOString(),
    },
  });
}
