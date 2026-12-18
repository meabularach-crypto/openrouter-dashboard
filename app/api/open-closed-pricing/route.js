import { NextResponse } from 'next/server';
import snapshot from '../../../data/openrouter-state-of-ai/blended-price-open-closed.json';

// Open vs Closed Pricing tab. Serves the committed snapshot of OpenRouter's State of AI 2026
// Fig. V.1 ("Blended price per 1M tokens fell 84%"), "Open / Closed" view: weekly blended
// price = weekly spend / 1M paid tokens, for open-weight and closed-weight models, plus the
// overall blended price. Fixed report snapshot stored in data/ (no live external call).
export const dynamic = 'force-static';

export async function GET() {
  return NextResponse.json(snapshot);
}
