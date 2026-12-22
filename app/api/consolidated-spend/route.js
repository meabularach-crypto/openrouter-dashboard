import { NextResponse } from 'next/server';
import { RANKINGS, loadModelsIndex, priceModels } from '../../../lib/openrouterListPrice';

// Consolidated Spend tab: daily estimated spend for Anthropic, OpenAI and Google,
// all priced the same way with OpenRouter LIST prices (no Ramp prices on this tab).
// Same method as the Provider Spend tab:
//   tokens: rankings-daily, per model per day (total_tokens). Variant suffixes (":free",
//   ":thinking", ...) are collapsed into the base slug; the aggregate "other" row is skipped.
//   providers: slug prefix anthropic/, openai/, google/ (google/ = Gemini, Gemma, ...).
//   blended $/M = 0.75 * prompt $/M + 0.25 * completion $/M, prompt/completion = median across
//   the model's infrastructure endpoints (Models API price as fallback).
//   daily spend(provider) = sum over its priced models of tokens(model, day) / 1e6 * blended $/M.
//   Models with no current list price (mostly retired models) are excluded from the dollar
//   series, as on Provider Spend, and reported in meta.coverage.
// List prices are current only, so today's prices are applied to every day, and they ignore
// cache, batch and negotiated discounts, so the estimates are a list-price ceiling.

export const revalidate = 3600;

const PROVIDERS = ['anthropic', 'openai', 'google'];

export async function GET(req) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    return NextResponse.json({ error: 'OPENROUTER_API_KEY not set in environment variables' }, { status: 500 });
  }

  const url = new URL(req.url);
  const daysParam = url.searchParams.get('days') || '90';
  const isSince2025 = daysParam === 'since2025';

  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const endStr = end.toISOString().slice(0, 10);

  const windows = [];
  if (isSince2025) {
    windows.push({ start: '2025-01-01', end: '2025-12-31' });
    windows.push({ start: '2026-01-01', end: endStr });
  } else {
    const days = Math.min(365, Math.max(7, parseInt(daysParam, 10) || 90));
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
        const text = await res.text();
        console.warn(`OpenRouter rankings-daily ${res.status} for ${win.start}-${win.end}: ${text.slice(0, 200)}`);
        continue;
      }
      const raw = await res.json();
      allRows.push(...(Array.isArray(raw) ? raw : raw.data || raw.rows || []));
    }

    const tokensByModelDate = {};
    const modelTotals = {};
    const allDates = new Set();
    for (const row of allRows) {
      const date = String(row.date || '').slice(0, 10);
      if (date) allDates.add(date);
      const slug = String(row.model_permaslug || row.model || '').toLowerCase().replace(/:[^/]+$/, '');
      if (!slug || slug === 'other' || !slug.includes('/')) continue;
      if (!PROVIDERS.includes(slug.split('/')[0])) continue;
      const tokens = Number(row.total_tokens || row.tokens || 0);
      if (!date || !tokens) continue;
      modelTotals[slug] = (modelTotals[slug] || 0) + tokens;
      if (!tokensByModelDate[slug]) tokensByModelDate[slug] = {};
      tokensByModelDate[slug][date] = (tokensByModelDate[slug][date] || 0) + tokens;
    }

    const models = Object.entries(modelTotals).map(([slug, tokens]) => ({ slug, tokens }));
    const slugToModel = await loadModelsIndex();
    const priced = await priceModels(models, slugToModel);

    const spend = {};
    const tokensAll = {};
    const tokensPriced = {};
    for (const date of allDates) {
      spend[date] = { anthropic: 0, openai: 0, google: 0 };
      tokensAll[date] = { anthropic: 0, openai: 0, google: 0 };
      tokensPriced[date] = { anthropic: 0, openai: 0, google: 0 };
    }
    for (const m of priced) {
      const p = m.slug.split('/')[0];
      for (const [date, tokens] of Object.entries(tokensByModelDate[m.slug] || {})) {
        tokensAll[date][p] += tokens;
        if (m.blended_per_m != null) {
          tokensPriced[date][p] += tokens;
          spend[date][p] += (tokens / 1e6) * m.blended_per_m;
        }
      }
    }

    const daily = [...allDates].sort().map(date => ({
      date,
      anthropic: spend[date].anthropic,
      openai: spend[date].openai,
      google: spend[date].google,
      tokens: tokensAll[date],
      priced_tokens: tokensPriced[date],
    }));

    const coverage = {};
    for (const p of PROVIDERS) {
      const ms = priced.filter(m => m.slug.startsWith(`${p}/`));
      const t = ms.reduce((a, m) => a + m.tokens, 0);
      const pt = ms.filter(m => m.blended_per_m != null).reduce((a, m) => a + m.tokens, 0);
      coverage[p] = {
        models: ms.length,
        priced_models: ms.filter(m => m.blended_per_m != null).length,
        priced_token_share: t ? pt / t : null,
        unpriced: ms.filter(m => m.blended_per_m == null).sort((a, b) => b.tokens - a.tokens).map(m => ({ slug: m.slug, tokens: m.tokens })),
      };
    }

    return NextResponse.json({
      daily,
      meta: {
        start: windows[0].start,
        end: endStr,
        days: isSince2025 ? 'since2025' : daysParam,
        price_source: 'OpenRouter list prices (median endpoint price, Models API fallback), 75% prompt / 25% completion, current prices applied to all days; models without a current list price excluded',
        coverage,
        fetchedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
