import { NextResponse } from 'next/server';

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

// Load Ramp's daily blended token prices via the /api/ramp route (HTTP),
// which is the one parser that knows the file's structure. Avoids the
// Vercel filesystem bundling issue with loose JSON data files.
async function loadRampPrices() {
  try {
    const base = process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'http://localhost:3000';
    const res = await fetch(`${base}/api/ramp?dataset=token-prices`, {
      next: { revalidate: 3600 },
    });
    if (!res.ok) return {};
    const json = await res.json();
    const rows = Array.isArray(json.series) ? json.series : [];
    const byDate = {};
    for (const row of rows) {
      const date = (row.date || '').slice(0, 10);
      if (!date) continue;
      if (!byDate[date]) byDate[date] = {};
      // Handle { date, maker, price } shape
      if (row.maker && row.price != null) {
        byDate[date][String(row.maker).toLowerCase()] = Number(row.price);
      }
      // Handle { date, anthropic, openai, ... } shape
      for (const [k, v] of Object.entries(row)) {
        if (k === 'date') continue;
        const n = Number(v);
        if (!isNaN(n) && n > 0) byDate[date][k.toLowerCase()] = n;
      }
    }
    return byDate;
  } catch (_) {
    return {};
  }
}

export async function GET(req) {
  const url = new URL(req.url);
  const provider = (url.searchParams.get('provider') || 'anthropic').toLowerCase();

  const rampByDate = await loadRampPrices();

  // Fetch Guru as a fallback for dates Ramp doesn't cover.
  let guruByDate = {};
  try {
    const res = await fetch('https://www.aipricing.guru/api/price-history.json', {
      next: { revalidate: 3600 },
    });
    if (res.ok) {
      const data = await res.json();
      const snaps = data.snapshots || [];
      for (const snap of snaps) {
        const date = snap.date;
        const models = (snap.models || []).filter(m => m.provider === provider);
        if (!models.length) continue;

        const preferredIds = PREFERRED[provider] || [];
        const preferred = models.filter(m =>
          preferredIds.some(p => (m.id || '').includes(p) || (m.name || '').toLowerCase().includes(p))
        );
        const useModels = preferred.length >= 2 ? preferred : models;

        const inputs = useModels.map(m => m.inputPerM).filter(n => n != null && n > 0);
        const outputs = useModels.map(m => m.outputPerM).filter(n => n != null && n > 0);
        if (!inputs.length) continue;

        const medIn = median(inputs);
        const medOut = median(outputs);

        guruByDate[date] = {
          date,
          median_input: medIn,
          median_output: medOut,
          avg_input: medIn,
          avg_output: medOut,
          n_models: useModels.length,
          source: preferred.length >= 2 ? 'aipricing.guru (workhorse blend)' : 'aipricing.guru (all models)',
        };
      }
    }
  } catch (_) { /* Guru unavailable; Ramp + static still work */ }

  const byDate = {};

  // Ramp is primary for the entire range: 2025-01-01 through yesterday.
  const start = new Date('2025-01-01T00:00:00Z);
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    const rampPrice = rampByDate[date] && rampByDate[date][provider];
    if (rampPrice != null && rampPrice > 0) {
      byDate[date] = {
        date,
        median_input: rampPrice,
        median_output: rampPrice,
        avg_input: rampPrice,
        avg_output: rampPrice,
        n_models: 0,
        source: 'ramp-blended-price (single $/M mapped to input+output)',
      };
    } else if (guruByDate[date]) {
      byDate[date] = guruByDate[date];
    } else if (HISTORICAL[provider]) {
      const hist = HISTORICAL[provider];
      byDate[date] = {
        date,
        median_input: hist.input,
        median_output: hist.output,
        avg_input: hist.input,
        avg_output: hist.output,
        n_models: 0,
        source: 'historical-approximation (last resort)',
      };
    }
  }

  const series = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));

  return NextResponse.json({
    series,
    daily: series,
    meta: {
      provider,
      source: 'Ramp blended prices (primary, full range via /api/ramp) + AI Pricing Guru (fallback) + static last-resort fill)',
      rampDatesLoaded: Object.keys(rampByDate).length,
      guruDatesLoaded: Object.keys(guruByDate).length,
      historicalFilled: !!HISTORICAL[provider],
      fetchedAt: new Date().toISOString(),
    },
  });
}
