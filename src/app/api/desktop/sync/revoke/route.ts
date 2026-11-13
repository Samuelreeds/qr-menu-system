// POST /api/desktop/sync/revoke — the device disconnects itself (its token stops working).
import { prisma } from '@/lib/prisma';
import { handleDeviceRequest, json } from '@/lib/desktop-sync/http';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleDeviceRequest(req, async (ctx) => {
    await prisma.desktopDevice.update({ where: { id: ctx.deviceId }, data: { revokedAt: new Date() } });
    return json({ success: true });
  });
}
