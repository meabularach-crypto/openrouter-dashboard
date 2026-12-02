import { NextResponse } from 'next/server';

// Placeholder route for Ramp AI Index data.
// The Grok Bot is collecting the four public JSON endpoints daily into its own store.
// Wire the stored data here once the bot exposes a stable location or we commit snapshots.
//
// Expected datasets (from prior bot report):
// - token volumes (weekly)
// - token prices / spend share
// - spend per employee (monthly)
// - AI adoption rate (monthly)

export async function GET(req) {
  const url = new URL(req.url);
  const dataset = url.searchParams.get('dataset') || 'token-spend-share';

  // TODO: replace with real fetch from bot-stored files or committed JSON once available.
  return NextResponse.json({
    dataset,
    status: 'scaffolding',
    note: 'Ramp data collection is running via Grok Bot. This route will serve the stored snapshots once wired. Latest known: Anthropic ~59% of token spend / volume (week ending Nov 15 2026). Adoption ~57% (Oct 2026).',
    series: [],
    meta: {
      fetchedAt: new Date().toISOString(),
    },
  });
}
