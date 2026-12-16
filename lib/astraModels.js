// Shared helpers for the OpenAI GPT Astra releases on the OpenRouter side of the
// dashboard (Model Mix, Model Mix by Provider, Provider Spend "by model").
//
// Rankings-daily permaslugs look like openai/gpt-6.3-astra-20261211. The Model Mix
// routes strip the provider prefix, Provider Spend keeps the full slug, so every
// helper accepts either form. Pro variants are separate models.

const ASTRA_RE = /^(openai\/)?gpt-6(?:\.(\d+))?-astra(-pro)?-\d{8}$/;

function norm(model) {
  return String(model || '').toLowerCase().replace(/:[^/]+$/, '');
}

export function isAstraModel(model) {
  return ASTRA_RE.test(norm(model));
}

// Display label, e.g. gpt-6.3-astra-20261211 -> "GPT-6.3 Astra". Null if not Astra.
export function astraLabel(model) {
  const m = norm(model).match(ASTRA_RE);
  if (!m) return null;
  return `GPT-6${m[2] ? '.' + m[2] : ''} Astra${m[3] ? ' Pro' : ''}`;
}

// Sort key: gpt-6-astra -> 6.0, gpt-6.2-astra -> 6.2, pro after base.
export function astraOrder(model) {
  const m = norm(model).match(ASTRA_RE);
  if (!m) return 99;
  return 6 + (m[2] ? Number(m[2]) / 10 : 0) + (m[3] ? 0.05 : 0);
}

// Astra models that actually have volume in the window, in release order. Only
// models present in totals are returned, so no empty series is created (there is
// no GPT-6.1 Astra).
export function astraModelsWithData(totals) {
  return Object.keys(totals || {})
    .filter(m => isAstraModel(m) && totals[m] > 0)
    .sort((a, b) => astraOrder(a) - astraOrder(b));
}

// Fixed colors so each release keeps its color regardless of rank.
// GPT-6 #38bdf8, 6.2 #facc15, 6.3 #fb7185.
export function astraColor(model) {
  const m = norm(model).match(ASTRA_RE);
  if (!m) return null;
  const v = m[2] ? Number(m[2]) : 0;
  if (v === 0) return '#38bdf8';
  if (v === 2) return '#facc15';
  if (v === 3) return '#fb7185';
  return '#a3e635'; // any later Astra release
}
