// Server side of "Goes well with" (src/lib/menu-suggestions.ts): which items this shop's customers
// ordered together in the last 90 days. Only product ids leave the server, never orders.
// Cached per shop for 30 minutes (per server instance) so a QR scan stays fast; any error
// means "no history" and the menu still opens (the phone then uses the fallback suggestions).
import 'server-only';
import { prisma } from '@/lib/prisma';
import { buildPairings, PAIR_WINDOW_DAYS, type Pairings } from '@/lib/menu-suggestions';

const TTL_MS = 30 * 60_000;
const RETRY_MS = 2 * 60_000;
const MAX_ROWS = 20_000;
const cache = new Map<string, { at: number; data: Pairings }>();

export async function loadMenuPairings(shopId: string, productIds: Set<string>): Promise<Pairings> {
  const hit = cache.get(shopId);
  const now = Date.now();
  let all: Pairings;
  if (hit && now - hit.at < TTL_MS) {
    all = hit.data;
  } else {
    try {
      const rows = await (prisma as any).orderItem.findMany({
        where: { order: { shopId, status: { not: 'CANCELLED' }, createdAt: { gte: new Date(now - PAIR_WINDOW_DAYS * 86_400_000) } } },
        select: { orderId: true, productId: true },
        orderBy: { createdAt: 'desc' },
        take: MAX_ROWS,
      });
      all = buildPairings(rows);
      cache.set(shopId, { at: now, data: all });
    } catch (error) {
      console.error('[menu-suggestions] could not read order history:', (error as Error)?.message);
      all = {};
      cache.set(shopId, { at: now - TTL_MS + RETRY_MS, data: all }); // try again in 2 minutes
    }
    if (cache.size > 500) cache.delete(cache.keys().next().value as string);
  }
  // only items still on the menu
  const out: Pairings = {};
  for (const [id, others] of Object.entries(all)) {
    if (!productIds.has(id)) continue;
    const kept = others.filter((o) => productIds.has(o));
    if (kept.length) out[id] = kept;
  }
  return out;
}
