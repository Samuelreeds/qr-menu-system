// GET  /api/desktop/sync/tables — the shop's live Table List (tables with status + open gate orders)
//      for a connected desktop POS (device token). The shop always comes from the token.
// POST /api/desktop/sync/tables  { tableId, action: 'reserve' | 'unreserve' | 'clear', note? }
//      the cashier reserves / frees a table from the desktop; replies with the new board.
// Additive: older desktop versions never call it.
import { prisma } from '@/lib/prisma';
import { handleDeviceRequest, json } from '@/lib/desktop-sync/http';
import { applyTableAction, loadTableBoard } from '@/lib/table-board';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return handleDeviceRequest(req, async (ctx) => {
    const board = await loadTableBoard(prisma, ctx.shopId);
    return json({ success: true, shopId: ctx.shopId, board });
  });
}

export async function POST(req: Request) {
  return handleDeviceRequest(req, async (ctx, body) => {
    const r = await applyTableAction(prisma, ctx.shopId, body);
    if (!r.ok) return json({ success: false, code: 'INVALID_REQUEST', error: r.error }, 400);
    const board = await loadTableBoard(prisma, ctx.shopId);
    return json({ success: true, shopId: ctx.shopId, board });
  }, { body: true });
}
