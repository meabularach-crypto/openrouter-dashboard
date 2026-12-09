// Shared OpenRouter LIST-PRICE pricing used by /api/provider-spend and
// /api/open-weight (estimated spend share). OpenRouter data only; no Ramp prices.
//
// Per model:
//   prompt $/M     = MEDIAN of pricing.prompt across the model's infrastructure endpoints
//   completion $/M = MEDIAN of pricing.completion across the model's infrastructure endpoints
//   (computed separately). Opt-in service tiers (priority, ultrafast, flex) are excluded unless
//   a model has only tiered endpoints. If a model has no priced endpoints, the Models API
//   pricing for that model is used instead (price_source = 'models_api').
//   blended $/M = 0.75 * prompt $/M + 0.25 * completion $/M
// Prices are current only (no price history), so today's prices are applied to every day.

export const RANKINGS = 'https://openrouter.ai/api/v1/datasets/rankings-daily';
export const MODELS = 'https://openrouter.ai/api/v1/models';
export const ENDPOINTS = id => `https://openrouter.ai/api/v1/models/${id}/endpoints`;
export const PROMPT_SHARE = 0.75;

export function perM(x) {
  if (x == null || x === '') return null;
  const n = Number(x);
  return Number.isFinite(n) && n >= 0 ? n * 1e6 : null;
}

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Median prompt and completion list price ($ per 1M tokens) across a model's endpoints.
export function medianPrices(endpoints) {
  const priced = endpoints
    .map(ep => ({
      prompt: perM(ep.pricing?.prompt),
      completion: perM(ep.pricing?.completion),
      tiered: !!ep.service_tier,
    }))
    .filter(e => e.prompt != null && e.completion != null);
  const standard = priced.filter(e => !e.tiered);
  const used = standard.length ? standard : priced;
  if (!used.length) return null;
  return {
    prompt_per_m: median(used.map(e => e.prompt)),
    completion_per_m: median(used.map(e => e.completion)),
    endpoints_used: used.length,
  };
}

// rankings-daily `model_permaslug` equals the Models API `canonical_slug`.
export async function loadModelsIndex() {
  const slugToModel = {};
  const modelsRes = await fetch(MODELS, { next: { revalidate: 3600 } });
  if (modelsRes.ok) {
    const mj = await modelsRes.json();
    for (const m of mj.data || []) {
      if (!m.id || m.id.includes(':')) continue;
      const canon = String(m.canonical_slug || '').toLowerCase();
      if (canon && !slugToModel[canon]) slugToModel[canon] = m;
      if (!slugToModel[m.id.toLowerCase()]) slugToModel[m.id.toLowerCase()] = m;
    }
  } else {
    console.warn(`OpenRouter models ${modelsRes.status}`);
  }
  return slugToModel;
}

// Price a list of { slug, ... } models. Returns the same objects plus price fields.
export async function priceModels(models, slugToModel) {
  const priceModel = async m => {
    const meta = slugToModel[m.slug];
    const id = meta?.id || null;
    let med = null;
    let reason = null;
    if (id) {
      try {
        const res = await fetch(ENDPOINTS(id), { next: { revalidate: 3600 } });
        if (res.ok) {
          const ej = await res.json();
          med = medianPrices(ej?.data?.endpoints || []);
        } else {
          console.warn(`OpenRouter endpoints ${res.status} for ${id}`);
        }
      } catch (e) {
        console.warn(`OpenRouter endpoints fetch failed for ${id}: ${e.message}`);
      }
    }
    let source = 'endpoints_median';
    if (!med && meta) {
      const p = perM(meta.pricing?.prompt);
      const c = perM(meta.pricing?.completion);
      if (p != null && c != null) {
        med = { prompt_per_m: p, completion_per_m: c, endpoints_used: 0 };
        source = 'models_api';
      }
    }
    if (!med) reason = id ? 'no priced endpoints and no Models API price' : 'no Models API match for this rankings slug';
    return {
      ...m,
      id,
      name: meta?.name || m.slug,
      price_source: med ? source : null,
      prompt_per_m: med ? med.prompt_per_m : null,
      completion_per_m: med ? med.completion_per_m : null,
      endpoints_used: med ? med.endpoints_used : 0,
      blended_per_m: med ? PROMPT_SHARE * med.prompt_per_m + (1 - PROMPT_SHARE) * med.completion_per_m : null,
      reason,
    };
  };
  // Batches of 10 keep a large model list polite to the public API.
  const out = [];
  for (let i = 0; i < models.length; i += 10) {
    out.push(...await Promise.all(models.slice(i, i + 10).map(priceModel)));
  }
  return out;
}

// Stealth / cloaked models: stealth/* and openrouter/* slugs, plus any slug or display name
// containing "stealth" or "cloaked". Shared by Provider Spend (Stealth bucket) and Open-Weight
// Share (excluded from both token and spend calculations).
export function isStealth(slug, name) {
  const s = String(slug || '').toLowerCase();
  const prefix = s.split('/')[0];
  const blob = `${s} ${name || ''}`.toLowerCase();
  return prefix === 'stealth' || prefix === 'openrouter' || /\bstealth\b/.test(blob) || /\bcloaked\b/.test(blob);
}
