// GET /api/desktop/update — the Scandine POS version on offer and the minimum still allowed.
// Public (no device token): it returns version numbers and a public GitHub download link only.
// See src/lib/desktop-update.ts for where the answer comes from.
import { loadDesktopUpdate, type DesktopUpdateInfo } from '@/lib/desktop-update';

export const dynamic = 'force-dynamic';

const TTL_MS = 5 * 60_000;
const ERROR_TTL_MS = 60_000;
let cached: { at: number; data: DesktopUpdateInfo } | null = null;

export async function GET() {
  const now = Date.now();
  const ttl = cached?.data.reason === 'github-error' ? ERROR_TTL_MS : TTL_MS;
  if (!cached || now - cached.at > ttl) {
    const data = await loadDesktopUpdate({
      repo: process.env.DESKTOP_RELEASES_REPO,
      token: process.env.DESKTOP_RELEASES_TOKEN,
      fetch: (url, init) => fetch(url, init),
    });
    cached = { at: now, data };
  }
  return Response.json(cached.data, {
    headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=300' },
  });
}
