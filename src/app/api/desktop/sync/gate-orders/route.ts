// GET /api/desktop/sync/gate-orders?since=<ISO time>[&include=table] — new orders customers placed from the gate QR
// (and, with include=table, from table QR codes),
// for a connected desktop POS (device token) to show to the cashier and print. The shop always
// comes from the token. Additive: older desktop versions never call it.
import { prisma } from '@/lib/prisma';
import { handleDeviceRequest, json } from '@/lib/desktop-sync/http';
import { listGateOrdersForDesktop } from '@/lib/gate-orders';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleDeviceRequest(req, async (ctx) => {
    const params = new URL(req.url).searchParams;
    // include=table: also table-QR orders (desktop 0.1.11+); older desktops do not send it
    const orders = await listGateOrdersForDesktop(prisma, ctx.shopId, params.get('since'), new Date(), { includeTable: params.get('include') === 'table' });
    return json({ success: true, shopId: ctx.shopId, orders, serverTime: new Date().toISOString() });
  });
}
