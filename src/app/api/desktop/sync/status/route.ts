// GET /api/desktop/sync/status — device connectivity + token check (no data).
import { prisma } from '@/lib/prisma';
import { handleDeviceRequest, json } from '@/lib/desktop-sync/http';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleDeviceRequest(req, async (ctx) => {
    const shop = await prisma.shop.findUnique({ where: { id: ctx.shopId }, select: { name: true } });
    return json({ success: true, shopId: ctx.shopId, shopName: shop?.name ?? null, deviceId: ctx.deviceId, serverTime: new Date().toISOString() });
  });
}
