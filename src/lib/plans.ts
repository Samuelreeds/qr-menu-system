// src/lib/plans.ts
// The plan list the superadmin pages show and pick from: the built-in FREE / PRO / PREMIUM
// plans, replaced by a database plan of the same id once one is saved, plus every plan
// created in the database.
import 'server-only';
import { prisma } from '@/lib/prisma';
import { PLAN_LIMITS } from '@/lib/shop-guard';

export const PLAN_FEATURE_KEYS = [
  'featPreparationTime', 'featCampaign', 'featCoverBanner', 'featSmartCategories',
  'featUploadImageMenu', 'featAlertBarista', 'featPos', 'featOrderFromTable',
  'featMultipleLanguage', 'featCustomDomain', 'featDedicatedSupport', 'featAiUpload',
] as const;

type BuiltInKey = keyof typeof PLAN_LIMITS;

export function isBuiltInPlan(id: string): id is BuiltInKey {
  return id in PLAN_LIMITS;
}

/**
 * A built-in plan as a database row. Its limits and features are exactly what shops on it get
 * today (see getShopLimitsAndFeatures: without a database row, every feature is on except on
 * FREE), so saving or archiving a built-in plan never changes what its shops can do.
 */
export function builtInPlanData(key: BuiltInKey) {
  const limits = PLAN_LIMITS[key];
  const paid = key !== 'FREE';
  const features = Object.fromEntries(PLAN_FEATURE_KEYS.map((f) => [f, paid])) as Record<(typeof PLAN_FEATURE_KEYS)[number], boolean>;
  return {
    id: key,
    name: key,
    slug: key.toLowerCase(),
    status: 'ACTIVE',
    order: (Object.keys(PLAN_LIMITS) as BuiltInKey[]).indexOf(key) + 1,
    priceMonthly: key === 'FREE' ? 0 : key === 'PRO' ? 15 : 39,
    priceYearly: key === 'FREE' ? 0 : key === 'PRO' ? 150 : 390,
    allowTrial: false,
    trialDays: 14,
    isRecommended: false,
    maxProducts: limits.maxProducts,
    maxCategories: limits.maxCategories,
    maxBanners: limits.maxBanners,
    maxQrThemes: key === 'FREE' ? 1 : key === 'PRO' ? 3 : 10,
    aiUploadLimit: key === 'FREE' ? 0 : key === 'PRO' ? 50 : 500,
    ...features,
  };
}

// The shape the superadmin UI uses.
function toCatalogRow(p: any) {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    priceMonthly: p.priceMonthly,
    priceYearly: p.priceYearly,
    status: p.status,
    order: p.order,
    allowTrial: p.allowTrial,
    trialDays: p.trialDays,
    isRecommended: p.isRecommended,
    limitsCount: 5,
    featuresCount: PLAN_FEATURE_KEYS.filter((f) => p[f]).length,
    limits: {
      maxProducts: p.maxProducts,
      maxCategories: p.maxCategories,
      maxBanners: p.maxBanners,
      maxQrThemes: p.maxQrThemes,
      aiUploadLimit: p.aiUploadLimit,
    },
    ...Object.fromEntries(PLAN_FEATURE_KEYS.map((f) => [f, !!p[f]])),
  };
}

export type CatalogPlan = ReturnType<typeof toCatalogRow>;

export async function getPlanCatalog(): Promise<CatalogPlan[]> {
  let dbPlans: any[] = [];
  try {
    dbPlans = await (prisma as any).plan.findMany({ orderBy: { order: 'asc' } });
  } catch (e) {
    console.warn('Plan table might not be synced yet.', e);
  }

  const byId = new Map(dbPlans.map((p) => [p.id, p]));
  const plans: CatalogPlan[] = (Object.keys(PLAN_LIMITS) as BuiltInKey[]).map((key) => {
    const saved = byId.get(key);
    byId.delete(key);
    return toCatalogRow(saved ?? builtInPlanData(key));
  });
  plans.push(...Array.from(byId.values()).map(toCatalogRow));
  plans.sort((a, b) => a.order - b.order);
  return plans;
}

/**
 * Which catalog plan a shop's `plan` value means, matched the same way limits are enforced:
 * by id, else by slug (sign-up stores "BASIC" for the plan whose slug is "basic").
 * Null when the shop's plan is not in the catalog at all.
 */
export function matchPlanId(plans: { id: string; slug: string }[], shopPlan: string | null | undefined): string | null {
  if (!shopPlan) return null;
  return (
    plans.find((p) => p.id === shopPlan)?.id ??
    plans.find((p) => p.slug === shopPlan.toLowerCase())?.id ??
    null
  );
}
