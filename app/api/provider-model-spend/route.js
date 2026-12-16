import { NextResponse } from 'next/server';
import {
  RANKINGS, PROMPT_SHARE, loadModelsIndex, priceModels, isStealth,
} from '../../../lib/openrouterListPrice';
import { astraLabel, isAstraModel, astraColor } from '../../../lib/astraModels';

// OpenRouter "Provider Model Spend" tab: daily estimated spend for every individual
// model that appears in rankings-daily in the window, grouped by model maker.
// Same method as Provider Spend (OpenRouter data only, no Ramp prices):
//   blended $/M = 0.75 * median prompt $/M + 0.25 * median completion $/M
//     (median across the model's infrastructure endpoints; Models API price fallback)
//   daily spend = tokens / 1e6 * blended $/M
// Labelled a list-price ceiling estimate. Today's list prices are applied to every day.
//
// Coverage: rankings-daily lists only the top 50 named models per day. On a day when a
// model has no row it is returned as null (drawn as a gap), not 0.
// Unpriced models are returned with priced=false and no spend series.

const MAKERS = ['DeepSeek', 'Tencent', 'ZAI', 'OpenAI', 'Anthropic', 'Xiaomi', 'Nvidia', 'Google', 'Stealth', 'Minimax', 'Other'];
const MAKER_BY_PREFIX = {
  deepseek: 'DeepSeek', tencent: 'Tencent', 'z-ai': 'ZAI', zai: 'ZAI', openai: 'OpenAI',
  anthropic: 'Anthropic', xiaomi: 'Xiaomi', nvidia: 'Nvidia', google: 'Google', minimax: 'Minimax', stealth: 'Stealth',
};

function makerOf(slug, name) {
  const prefix = String(slug || '').toLowerCase().split('/')[0];
  if (isStealth(slug, name)) return 'Stealth';
  return MAKER_BY_PREFIX[prefix] || 'Other';
}

const round = (n, d = 2) => { const f = 10 ** d; return Math.round(n * f) / f; };

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) return NextResponse.json({ error: 'OPENROUTER_API_KEY not set in environment variables' }, { status: 500 });

  const url = new URL(req.url);
  const daysParam = url.searchParams.get('days') || '84';
  const isSince2025 = daysParam === 'since2025';
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const endStr = end.toISOString().slice(0, 10);
  const windows = [];
  if (isSince2025) {
    windows.push({ start: '2025-01-01', end: '2025-12-31' });
    windows.push({ start: '2026-01-01', end: endStr });
  } else {
    const days = Math.min(365, Math.max(7, parseInt(daysParam, 10) || 84));
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - days + 1);
    windows.push({ start: start.toISOString().slice(0, 10), end: endStr });
  }

  try {
    const allRows = [];
    for (const win of windows) {
      const res = await fetch(`${RANKINGS}?start_date=${win.start}&end_date=${win.end}`, {
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        next: { revalidate: 3600 },
      });
      if (!res.ok) {
        console.warn(`OpenRouter rankings-daily ${res.status} for ${win.start}-${win.end}`);
        continue;
      }
      const raw = await res.json();
      allRows.push(...(Array.isArray(raw) ? raw : raw.data || raw.rows || []));
    }

    const tokensByModelDate = {};
    const modelTotals = {};
    const allDates = new Set();
    for (const row of allRows) {
      const slug = String(row.model_permaslug || row.model || '').toLowerCase().replace(/:[^/]+$/, '');
      const date = String(row.date || '').slice(0, 10);
      const tokens = Number(row.total_tokens || row.tokens || 0);
      if (!date) continue;
      allDates.add(date);
      if (!slug || slug === 'other' || !slug.includes('/') || !tokens) continue;
      modelTotals[slug] = (modelTotals[slug] || 0) + tokens;
      if (!tokensByModelDate[slug]) tokensByModelDate[slug] = {};
      tokensByModelDate[slug][date] = (tokensByModelDate[slug][date] || 0) + tokens;
    }
    const dates = [...allDates].sort();
    const ranked = Object.entries(modelTotals).sort((a, b) => b[1] - a[1])
      .map(([slug, tokens], i) => ({ rank: i + 1, slug, tokens }));

    const slugToModel = await loadModelsIndex();
    const priced = await priceModels(ranked, slugToModel);

    // Display names: Astra releases get the shared Astra labels; other models use the
    // Models API name with a leading "<Maker>: " removed. Collisions get the slug.
    const baseLabel = (m) => {
      if (isAstraModel(m.slug)) return astraLabel(m.slug);
      let n = String(m.name || m.slug);
      n = n.replace(/^[^:]{1,30}:\s+/, '');
      return n || m.slug;
    };
    const counts = {};
    for (const m of priced) counts[baseLabel(m)] = (counts[baseLabel(m)] || 0) + 1;

    const models = priced.map(m => {
      const maker = makerOf(m.slug, m.name);
      const isPriced = m.blended_per_m != null;
      let spend = 0;
      const daily = dates.map(date => {
        const t = tokensByModelDate[m.slug]?.[date];
        if (t == null) return null; // not in that day's top 50 (or no usage): gap
        if (!isPriced) return null;
        const usd = (t / 1e6) * m.blended_per_m;
        spend += usd;
        return round(usd);
      });
      const label = counts[baseLabel(m)] > 1 ? `${baseLabel(m)} (${m.slug})` : baseLabel(m);
      return {
        slug: m.slug,
        label,
        maker,
        tokens: m.tokens,
        priced: isPriced,
        blended_per_m: isPriced ? round(m.blended_per_m, 4) : null,
        spend: isPriced ? round(spend) : null,
        days_with_rows: daily.filter(v => v != null).length,
        color: astraColor(m.slug),
        daily,
      };
    });

    const makers = MAKERS.filter(mk => models.some(m => m.maker === mk));

    return NextResponse.json({
      days: isSince2025 ? 'since2025' : daysParam,
      start: windows[0].start,
      end: endStr,
      dates,
      makers,
      models,
      meta: {
        label: 'list-price ceiling estimate',
        method: `tokens / 1e6 * (${PROMPT_SHARE} * median prompt $/M + ${1 - PROMPT_SHARE} * median completion $/M), OpenRouter list prices only`,
        coverage: 'rankings-daily lists only the top 50 named models per day; days without a row are null (gap)',
        models_in_window: models.length,
        unpriced: models.filter(m => !m.priced).map(m => m.slug),
      },
    });
  } catch (e) {
    return NextResponse.json({ error: String(e && e.message || e) }, { status: 500 });
  }
}
