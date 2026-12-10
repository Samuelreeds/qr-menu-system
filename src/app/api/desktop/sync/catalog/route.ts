// GET /api/desktop/sync/catalog — the shop's menu, toppings, ingredients and settings for a
// connected desktop POS (device token). The shop always comes from the token.
import { prisma } from '@/lib/prisma';
import { handleDeviceRequest, json } from '@/lib/desktop-sync/http';
import { buildCatalogSnapshot } from '@/lib/desktop-sync/catalog';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleDeviceRequest(req, async (ctx) => {
    const snap = await buildCatalogSnapshot(prisma, ctx.shopId);
    if (!snap) return json({ success: false, code: 'SHOP_UNAVAILABLE', error: 'The shop for this device no longer exists.' }, 404);
    return json({ success: true, shopId: ctx.shopId, version: snap.version, catalog: snap.catalog, serverTime: new Date().toISOString() });
  });
}
