// GET /api/desktop/sync/gate-orders?since=<ISO time> — new orders customers placed from the gate QR,
// for a connected desktop POS (device token) to show to the cashier and print. The shop always
// comes from the token. Additive: older desktop versions never call it.
import { prisma } from '@/lib/prisma';
import { handleDeviceRequest, json } from '@/lib/desktop-sync/http';
import { listGateOrdersForDesktop } from '@/lib/gate-orders';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleDeviceRequest(req, async (ctx) => {
    const since = new URL(req.url).searchParams.get('since');
    const orders = await listGateOrdersForDesktop(prisma, ctx.shopId, since);
    return json({ success: true, shopId: ctx.shopId, orders, serverTime: new Date().toISOString() });
  });
}
