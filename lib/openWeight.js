// Open-weight vs closed classification for the Open-Weight Share tab, from OpenRouter's
// Models API (OpenRouter data only).
//
// Rule: a model is open-weight when its Models API entry has a non-empty `hugging_face_id`,
// closed when it is empty. (In the current Models API this agrees with `is_open_weight`
// for every model, so gpt-oss and Gemma, which have Hugging Face ids, count as open-weight.)
//
// The Models API lists only models that are currently offered. A rankings-daily slug with no
// Models API entry (a retired or preview model) is classified by its maker's majority:
// open when at least half of that maker's listed models have a hugging_face_id. A maker with
// no models in the Models API at all cannot be classified; those models are reported as
// "unclassified" and excluded from both shares.

// Manual overrides for slugs where the Models API field is clearly wrong: slug -> 'open' | 'closed'.
// None needed at the time of writing (checked deepseek, qwen, z-ai, moonshotai, tencent,
// nvidia, xiaomi, minimax, openai gpt-oss, google gemma).
export const OVERRIDES = {};

const hasHf = m => !!String(m?.hugging_face_id || '').trim();

// Per-maker counts of listed models with / without a hugging_face_id (aliases like ~anthropic
// and variants with ":" are skipped).
export function makerOpenStats(slugToModel) {
  const seen = new Set();
  const stats = {};
  for (const m of Object.values(slugToModel)) {
    if (!m?.id || seen.has(m.id) || m.id.startsWith('~')) continue;
    seen.add(m.id);
    const maker = m.id.split('/')[0].toLowerCase();
    if (!stats[maker]) stats[maker] = { open: 0, closed: 0 };
    stats[maker][hasHf(m) ? 'open' : 'closed'] += 1;
  }
  return stats;
}

// Returns { cls: 'open' | 'closed' | 'unclassified', via: 'models_api' | 'override' | 'maker_majority' | 'none' }.
export function classifyOpenWeight(slug, meta, stats) {
  if (OVERRIDES[slug]) return { cls: OVERRIDES[slug], via: 'override' };
  if (meta) return { cls: hasHf(meta) ? 'open' : 'closed', via: 'models_api' };
  const maker = String(slug).split('/')[0].toLowerCase();
  const st = stats[maker];
  if (!st) return { cls: 'unclassified', via: 'none' };
  return { cls: st.open >= st.closed ? 'open' : 'closed', via: 'maker_majority' };
}

// Lab buckets for the open-weight breakdown.
export const OPEN_LABS = ['DeepSeek', 'Z.ai', 'Moonshot', 'Qwen', 'MiniMax', 'Tencent', 'NVIDIA', 'Xiaomi', 'Other open'];
const LAB_BY_PREFIX = {
  deepseek: 'DeepSeek',
  'z-ai': 'Z.ai',
  zai: 'Z.ai',
  moonshotai: 'Moonshot',
  qwen: 'Qwen',
  minimax: 'MiniMax',
  tencent: 'Tencent',
  nvidia: 'NVIDIA',
  xiaomi: 'Xiaomi',
};
export function labOf(slug) {
  return LAB_BY_PREFIX[String(slug).split('/')[0].toLowerCase()] || 'Other open';
}
