// POST /api/desktop/sync/lookup — which order ids already exist for the device's shop.
// Used before re-sending an upload whose outcome is uncertain, and for reconciliation.
import { prisma } from '@/lib/prisma';
import { handleDeviceRequest, json } from '@/lib/desktop-sync/http';
import { MAX_LOOKUP_IDS, lookupOrders } from '@/lib/desktop-sync/order-sync';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleDeviceRequest(req, async (ctx, body) => {
    const ids = body?.ids;
    if (!Array.isArray(ids) || ids.length > MAX_LOOKUP_IDS) return json({ success: false, code: 'INVALID_REQUEST', error: `Send 0 to ${MAX_LOOKUP_IDS} ids.` }, 400);
    return json({ success: true, shopId: ctx.shopId, orders: await lookupOrders(prisma, ctx.shopId, ids) });
  }, { body: true });
}
