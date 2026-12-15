// src/lib/actions/promotions.ts
// Admin → Campaigns: the shop owner's automatic deals. OWNER/ADMIN of the active shop only;
// every read and write is scoped to that shop. Plan feature: featCampaign.
'use server'

import { prisma } from '@/lib/prisma';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { getActiveShopId, revalidateActiveShop } from './_shared';
import { isDeviceAdminRole } from '@/lib/auth/shop-roles';
import { canUseFeature } from '@/lib/shop-guard';
import { PROMOTION_TYPES, promotionProblem, toPromotionRule } from '@/lib/promotions';

const MAX_PROMOTIONS = 50;
type Result<T = unknown> = { success: true; data?: T } | { success: false; error: string };

async function requireShopAdmin(): Promise<{ shopId: string } | { error: string }> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email;
  if (!email) return { error: 'Please sign in again.' };
  const shopId = await getActiveShopId();
  if (!shopId) return { error: 'No active shop.' };
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, isSuperAdmin: true } });
  if (!user) return { error: 'Please sign in again.' };
  if (!user.isSuperAdmin) {
    const m = await prisma.shopUser.findFirst({ where: { userId: user.id, shopId }, select: { role: true } });
    if (!m || !isDeviceAdminRole(m.role)) return { error: 'Only the shop owner or an admin can manage campaigns.' };
  }
  return { shopId };
}

const toClient = (p: any) => ({ ...p, startsAt: p.startsAt ? new Date(p.startsAt).toISOString() : null, endsAt: p.endsAt ? new Date(p.endsAt).toISOString() : null, createdAt: undefined, updatedAt: undefined });

export async function getPromotions(): Promise<Result<any[]>> {
  const a = await requireShopAdmin();
  if ('error' in a) return { success: false, error: a.error };
  try {
    const rows = await (prisma as any).promotion.findMany({ where: { shopId: a.shopId }, orderBy: { createdAt: 'desc' } });
    return { success: true, data: rows.map(toClient) };
  } catch {
    return { success: false, error: 'Campaigns are not available yet. Please try again later.' };
  }
}

/** Creates (no id) or updates a deal. `input` is the form: see PromotionRule in src/lib/promotions.ts. */
export async function savePromotion(input: any): Promise<Result<any>> {
  const a = await requireShopAdmin();
  if ('error' in a) return { success: false, error: a.error };
  if (!(await canUseFeature(a.shopId, 'featCampaign'))) return { success: false, error: 'Campaigns are not included in your plan.' };
  if (!input || typeof input !== 'object' || !PROMOTION_TYPES.includes(input.type)) return { success: false, error: 'Choose a deal type.' };

  const rule = toPromotionRule({ ...input, id: typeof input.id === 'string' && input.id ? input.id : 'new' });
  if (!rule) return { success: false, error: 'This deal is not valid.' };
  const problem = promotionProblem(rule);
  if (problem) return { success: false, error: problem };

  // chosen categories / products must belong to this shop
  let targetIds = rule.scope === 'ALL' ? [] : [...new Set(rule.targetIds)].slice(0, 200);
  if (rule.scope === 'CATEGORY') targetIds = (await prisma.category.findMany({ where: { shopId: a.shopId, id: { in: targetIds } }, select: { id: true } })).map((c) => c.id);
  if (rule.scope === 'PRODUCTS') targetIds = (await prisma.product.findMany({ where: { shopId: a.shopId, deletedAt: null, id: { in: targetIds } }, select: { id: true } })).map((p) => p.id);
  if (rule.scope !== 'ALL' && !targetIds.length) return { success: false, error: rule.scope === 'CATEGORY' ? 'Choose at least one category.' : 'Choose at least one product.' };

  const data = {
    name: rule.name.trim().slice(0, 60), type: rule.type, active: rule.active, scope: rule.scope, targetIds: JSON.stringify(targetIds),
    buyQty: rule.buyQty, getQty: rule.getQty, minQty: rule.minQty,
    discountType: rule.discountType, discountValue: Math.round(rule.discountValue * 100) / 100, minSpend: Math.round(rule.minSpend * 100) / 100,
    startsAt: rule.startsAt, endsAt: rule.endsAt, days: JSON.stringify([...new Set(rule.days)].sort()),
    startTime: rule.startTime, endTime: rule.endTime,
  };
  try {
    const db = prisma as any;
    let row;
    if (rule.id !== 'new') {
      const r = await db.promotion.updateMany({ where: { id: rule.id, shopId: a.shopId }, data });
      if (!r.count) return { success: false, error: 'This deal no longer exists.' };
      row = await db.promotion.findUnique({ where: { id: rule.id } });
    } else {
      if ((await db.promotion.count({ where: { shopId: a.shopId } })) >= MAX_PROMOTIONS) return { success: false, error: `A shop can have at most ${MAX_PROMOTIONS} deals. Delete old ones first.` };
      row = await db.promotion.create({ data: { ...data, shopId: a.shopId } });
    }
    await revalidateActiveShop();
    return { success: true, data: toClient(row) };
  } catch (e: any) {
    console.error('savePromotion failed:', e?.message || e);
    return { success: false, error: 'Could not save the deal. Please try again.' };
  }
}

export async function setPromotionActive(id: string, active: boolean): Promise<Result> {
  const a = await requireShopAdmin();
  if ('error' in a) return { success: false, error: a.error };
  if (typeof id !== 'string' || typeof active !== 'boolean') return { success: false, error: 'Invalid request.' };
  if (active && !(await canUseFeature(a.shopId, 'featCampaign'))) return { success: false, error: 'Campaigns are not included in your plan.' };
  const r = await (prisma as any).promotion.updateMany({ where: { id, shopId: a.shopId }, data: { active } });
  if (!r.count) return { success: false, error: 'This deal no longer exists.' };
  await revalidateActiveShop();
  return { success: true };
}

export async function deletePromotion(id: string): Promise<Result> {
  const a = await requireShopAdmin();
  if ('error' in a) return { success: false, error: a.error };
  if (typeof id !== 'string') return { success: false, error: 'Invalid request.' };
  await (prisma as any).promotion.deleteMany({ where: { id, shopId: a.shopId } });
  await revalidateActiveShop();
  return { success: true };
}
