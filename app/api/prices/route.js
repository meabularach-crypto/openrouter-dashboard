import { NextResponse } from 'next/server';
import rampPricesModule from '../../../data/ramp/ramp-prices.js';

const RAMP_PRICES = rampPricesModule.default || rampPricesModule;

// Last-resort static approximations if both Ramp and Guru are missing a date.
const HISTORICAL = {
  anthropic: { input: 2.8, output: 12.0 },
  openai:    { input: 1.8, output: 7.5 },
};

const PREFERRED = {
  anthropic: ['claude-sonnet', 'claude-haiku', 'claude-opus', 'claude-3.5', 'claude-3'],
  openai: ['gpt-4o', 'gpt-4.1', 'gpt-5', 'gpt-6', 'o3', 'o4'],
};

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

async function loadGuruPrices(provider) {
  const guruByDate = {};
  try {
    const res = await fetch('https://www.aipricing.guru/api/price-history.json', {
      next: { revalidate: 3600 },
    });
    if (!res.ok) return guruByDate;
    const data = await res.json();
    for (const snap of data.snapshots || []) {
      const date = (snap.date || '').slice(0, 10);
      const models = (snap.models || []).filter(m => m.provider === provider);
      if (!date || !models.length) continue;

      const preferredIds = PREFERRED[provider] || [];
      const preferred = models.filter(m =>
        preferredIds.some(p => (m.id || '').includes(p) || (m.name || '').toLowerCase().includes(p))
      );
      const useModels = preferred.length >= 2 ? preferred : models;

      const inputs = useModels.map(m => m.inputPerM).filter(n => n != null && n > 0);
      const outputs = useModels.map(m => m.outputPerM).filter(n => n != null && n > 0);
      if (!inputs.length) continue;

      guruByDate[date] = {
        median_input: median(inputs),
        median_output: median(outputs.length ? outputs : inputs),
        n_models: useModels.length,
      };
    }
  } catch (_) { /* Guru unavailable; Ramp + static still work */ }
  return guruByDate;
}

function priceRow(date, input, output, nModels, source) {
  return {
    date,
    median_input: input,
    median_output: output,
    avg_input: input,
    avg_output: output,
    n_models: nModels,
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

  const guruByDate = await loadGuruPrices(provider);

  // Ramp is primary for the entire range: 2025-01-01 through yesterday (UTC).
  const start = new Date('2025-01-01T00:00:00Z');
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() - 1);

  const byDate = {};
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    const ramp = RAMP_PRICES[date] && Number(RAMP_PRICES[date][provider]);
    const guru = guruByDate[date];
    const hist = HISTORICAL[provider];
    if (ramp != null && ramp > 0) {
      byDate[date] = priceRow(date, ramp, ramp, 0, 'ramp_primary');
    } else if (guru) {
      byDate[date] = priceRow(date, guru.median_input, guru.median_output, guru.n_models, 'guru_fallback');
    } else if (hist) {
      byDate[date] = priceRow(date, hist.input, hist.output, 0, 'static_fallback');
    }
  }

  const series = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
  const rampDates = Object.keys(RAMP_PRICES).sort();

  return NextResponse.json({
    series,
    daily: series,
    meta: {
      provider,
      rangeStart: start.toISOString().slice(0, 10),
      rangeEnd: end.toISOString().slice(0, 10),
      priceSourceWindows: buildWindows(series),
      rampCoverage: rampDates.length ? { start: rampDates[0], end: rampDates[rampDates.length - 1] } : null,
      guruDatesLoaded: Object.keys(guruByDate).length,
      fetchedAt: new Date().toISOString(),
    },
  });
}
