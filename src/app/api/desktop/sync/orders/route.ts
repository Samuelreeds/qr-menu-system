// POST /api/desktop/sync/orders — idempotent upload of desktop orders for the device's shop.
// Body: { orders: [...] } (at most 25). Each order gets its own result; one bad
// order never blocks the others. The shop always comes from the device token.
import { prisma } from '@/lib/prisma';
import { handleDeviceRequest, json } from '@/lib/desktop-sync/http';
import { MAX_ORDERS_PER_REQUEST, syncOrder } from '@/lib/desktop-sync/order-sync';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleDeviceRequest(req, async (ctx, body) => {
    const orders = body?.orders;
    if (!Array.isArray(orders) || orders.length === 0) return json({ success: false, code: 'INVALID_REQUEST', error: 'No orders in request.' }, 400);
    if (orders.length > MAX_ORDERS_PER_REQUEST) return json({ success: false, code: 'PAYLOAD_TOO_LARGE', error: `At most ${MAX_ORDERS_PER_REQUEST} orders per request.` }, 413);
    const results = [];
    for (const o of orders) results.push(await syncOrder(prisma, ctx.shopId, o)); // sequential: bounded DB load
    return json({ success: true, shopId: ctx.shopId, results });
  }, { body: true });
}
