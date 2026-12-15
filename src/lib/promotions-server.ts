// src/lib/promotions-server.ts
// Loads a shop's campaign deals for pricing (QR menu orders, web POS, desktop menu download).
// Deals are a plan feature (featCampaign). Never throws: if the deals cannot be read (for example
// before prisma/deploy/2026-12-promotions.sql has been run) orders are priced without deals.
import 'server-only';
import { prisma } from '@/lib/prisma';
import { canUseFeature } from '@/lib/shop-guard';

/** The shop's switched-on deals (raw rows; src/lib/promotions.ts decides which run now). */
export async function loadShopPromotions(shopId: string, opts: { db?: any; checkPlan?: boolean } = {}): Promise<any[]> {
  try {
    if (opts.checkPlan !== false && !(await canUseFeature(shopId, 'featCampaign'))) return [];
    const db = opts.db || prisma;
    return await db.promotion.findMany({ where: { shopId, active: true }, orderBy: { createdAt: 'asc' } });
  } catch (e: any) {
    console.error('Could not load promotions:', e?.message || e);
    return [];
  }
}
