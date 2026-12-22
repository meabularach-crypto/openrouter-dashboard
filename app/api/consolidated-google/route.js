import { NextResponse } from 'next/server';
import { RANKINGS, loadModelsIndex, priceModels } from '../../../lib/openrouterListPrice';

// Google daily estimated spend for the Consolidated Spend tab.
//
// Ramp's blended token price series (used for Anthropic and OpenAI on this tab) has no
// Google series, so Google is priced with OpenRouter LIST prices, the same way the
// Provider Spend tab prices its Google maker bucket:
//   Google models = rankings-daily slugs whose maker prefix is "google/" (Gemini, Gemma, ...),
//   the same grouping Provider Spend uses for Google. Variant suffixes (":free", ...) are
//   collapsed into the base slug; the aggregate "other" row is skipped.
//   blended $/M = 0.75 * prompt $/M + 0.25 * completion $/M, with prompt/completion the
//   median across the model's infrastructure endpoints (Models API price as fallback).
//   daily Google spend = Google tokens(day) / 1e6 * that day's token-weighted average Google
//   list blend. Models with a current list price are priced directly; retired models with no
//   current list price are priced at that same daily average of the priced Google models.
// List prices are current only, so today's prices are applied to every day, and list prices
// ignore cache, batch and negotiated discounts, so the Google estimate is a list-price ceiling.

export const revalidate = 3600;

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
      const rawSlug = String(row.model_permaslug || row.model || '').toLowerCase();
      const date = String(row.date || '').slice(0, 10);
      if (date) allDates.add(date);
      const slug = rawSlug.replace(/:[^/]+$/, '');
      if (!slug.startsWith('google/')) continue;
      const tokens = Number(row.total_tokens || row.tokens || 0);
      if (!date || !tokens) continue;
      modelTotals[slug] = (modelTotals[slug] || 0) + tokens;
      if (!tokensByModelDate[slug]) tokensByModelDate[slug] = {};
      tokensByModelDate[slug][date] = (tokensByModelDate[slug][date] || 0) + tokens;
    }

    const models = Object.entries(modelTotals).map(([slug, tokens]) => ({ slug, tokens }));
    const slugToModel = await loadModelsIndex();
    const priced = await priceModels(models, slugToModel);
    const covered = priced.filter(m => m.blended_per_m != null);
    const excluded = priced.filter(m => m.blended_per_m == null);

    // Retired Google models (e.g. Gemini 1.5 / 2.0 / 2.5) are no longer in the Models API, so
    // they have no current list price. Their tokens are priced at that day's token-weighted
    // average list blend of the priced Google models (window average if a day has none),
    // instead of being dropped, so early periods are not understated.
    const pricedByDate = {};
    const tokensByDate = {};
    for (const m of priced) {
      for (const [date, tokens] of Object.entries(tokensByModelDate[m.slug] || {})) {
        tokensByDate[date] = (tokensByDate[date] || 0) + tokens;
      }
    }
    for (const m of covered) {
      for (const [date, tokens] of Object.entries(tokensByModelDate[m.slug] || {})) {
        if (!pricedByDate[date]) pricedByDate[date] = { tokens: 0, usd: 0 };
        pricedByDate[date].tokens += tokens;
        pricedByDate[date].usd += (tokens / 1e6) * m.blended_per_m;
      }
    }
    const winTokens = covered.reduce((a, m) => a + m.tokens, 0);
    const winUsd = covered.reduce((a, m) => a + (m.tokens / 1e6) * m.blended_per_m, 0);
    const windowAvg = winTokens ? (winUsd / winTokens) * 1e6 : null;

    const daily = [...allDates].sort().map(date => {
      const tokens = tokensByDate[date] || 0;
      const pd = pricedByDate[date];
      const avg = pd && pd.tokens ? (pd.usd / pd.tokens) * 1e6 : windowAvg;
      return {
        date,
        tokens,
        avg_price_per_m: avg,
        spend: avg != null ? (tokens / 1e6) * avg : 0,
      };
    });

    const totalTokens = priced.reduce((a, m) => a + m.tokens, 0);
    const coveredTokens = covered.reduce((a, m) => a + m.tokens, 0);

    return NextResponse.json({
      daily,
      models: priced
        .sort((a, b) => b.tokens - a.tokens)
        .map(m => ({ slug: m.slug, name: m.name, tokens: m.tokens, blended_per_m: m.blended_per_m, price_source: m.price_source })),
      meta: {
        provider: 'google',
        start: windows[0].start,
        end: endStr,
        days: isSince2025 ? 'since2025' : daysParam,
        price_source: 'OpenRouter list prices (median endpoint price, Models API fallback), 75% prompt / 25% completion, current prices applied to all days',
        model_count: priced.length,
        priced_model_count: covered.length,
        priced_token_share: totalTokens ? coveredTokens / totalTokens : null,
        excluded: excluded.map(m => ({ slug: m.slug, tokens: m.tokens, reason: m.reason })),
        fetchedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
