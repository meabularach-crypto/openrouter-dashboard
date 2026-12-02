import { NextResponse } from 'next/server';

const PRICE_URL = 'https://www.aipricing.guru/api/price-history.json';

// Prefer these models when computing the blend (volume-weighted proxy).
// Falls back to median of all models if none of these are present.
const PREFERRED = {
  anthropic: ['claude-sonnet', 'claude-haiku', 'claude-opus', 'claude-3.5', 'claude-3'],
  openai: ['gpt-4o', 'gpt-4.1', 'gpt-5', 'gpt-6', 'o3', 'o4'],
};

// Volume-weighted approximations for the period before AI Pricing Guru data begins (pre ~2026-04-16).
const HISTORICAL = {
  anthropic: { input: 2.8, output: 12.0 },   // mix of Sonnet 3.5/4 + Haiku + some Opus
  openai:    { input: 1.8, output: 7.5 },    // mix of 4o/4o-mini + early o-series
};

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export async function GET(req) {
  const url = new URL(req.url);
  const provider = (url.searchParams.get('provider') || 'anthropic').toLowerCase();

  try {
    const res = await fetch(PRICE_URL, { next: { revalidate: 3600 } });
    if (!res.ok) {
      return NextResponse.json({ error: `Price API ${res.status}` }, { status: 502 });
    }
    const data = await res.json();
    const snaps = data.snapshots || [];

    const byDate = {};
    for (const snap of snaps) {
      const date = snap.date;
      const models = (snap.models || []).filter(m => m.provider === provider);
      if (!models.length) continue;

      // Prefer workhorse models for the blend
      const preferredIds = PREFERRED[provider] || [];
      const preferred = models.filter(m => preferredIds.some(p => (m.id || '').includes(p) || (m.name || '').toLowerCase().includes(p)));
      const useModels = preferred.length >= 2 ? preferred : models;

      const inputs = useModels.map(m => m.inputPerM).filter(n => n != null && n > 0);
      const outputs = useModels.map(m => m.outputPerM).filter(n => n != null && n > 0);
      if (!inputs.length) continue;

      const medIn = median(inputs);
      const medOut = median(outputs);

      byDate[date] = {
        date,
        median_input: medIn,
        median_output: medOut,
        avg_input: medIn,
        avg_output: medOut,
        n_models: useModels.length,
        source: preferred.length >= 2 ? 'aipricing.guru (workhorse blend)' : 'aipricing.guru (all models)',
      };
    }

    // Fill gap from 2025-01-01 up to the first Guru snapshot
    const hist = HISTORICAL[provider];
    if (hist) {
      const firstGuru = Object.keys(byDate).sort()[0] || '2026-04-16';
      const start = new Date('2025-01-01');
      const end = new Date(firstGuru);
      end.setUTCDate(end.getUTCDate() - 1);
      for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
        const date = d.toISOString().slice(0, 10);
        if (!byDate[date]) {
          byDate[date] = {
            date,
            median_input: hist.input,
            median_output: hist.output,
            avg_input: hist.input,
            avg_output: hist.output,
            n_models: 0,
            source: 'historical-approximation',
          };
        }
      }
    }

    const series = Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));

    return NextResponse.json({
      series,
      daily: series,
      meta: {
        provider,
        source: 'AI Pricing Guru (workhorse-preferring blend) + historical approximation pre-2026-04-16',
        snapshotCount: snaps.length,
        historicalFilled: !!hist,
        fetchedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
