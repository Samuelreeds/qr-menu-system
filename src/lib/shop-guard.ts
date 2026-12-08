import { prisma } from '@/lib/prisma';
import { cache } from 'react';

// --- CONFIGURATION ---
export const PLAN_LIMITS = {
  FREE: {
    maxProducts: 10,
    maxCategories: 3,
    maxBanners: 1,
    premiumThemes: false,
    customSocials: false,
  },
  PRO: {
    maxProducts: 100,
    maxCategories: 20,
    maxBanners: 5,
    premiumThemes: true,
    customSocials: true,
  },
  PREMIUM: {
    maxProducts: 1000,
    maxCategories: 100,
    maxBanners: 20,
    premiumThemes: true,
    customSocials: true,
  }
} as const;

export type FeatureKey = string;
export type PlanKey = string;

// --- HELPERS ---

/**
 * Returns the current plan and full shop record.
 * OPTIMIZATION: Wrapped in React cache to prevent duplicate DB queries during the same request lifecycle.
 */
export const getShopPlanState = cache(async (shopId: string) => {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: {
      id: true,
      plan: true,
      status: true,
      trialEndsAt: true,
      paidUntil: true,
      overrideMaxProducts: true,
      overrideMaxCategories: true,
      overrideMaxBanners: true,
      // overrideHeaderStyle removed to fix PrismaClientValidationError
    }
  });

  if (!shop || shop.status === 'LOCKED') return null;
  
  return {
    ...shop,
    plan: shop.plan || 'FREE'
  };
});

/**
 * Finds what a shop's `plan` value refers to: a plan row in the database (matched by id, or by
 * slug, e.g. "BASIC" -> slug "basic"), and the built-in fallback limits.
 * Shared by limit enforcement and the superadmin pages so both always agree.
 */
export const resolvePlan = cache(async (plan: string | null | undefined) => {
  const raw = plan || 'FREE';
  const legacyKey: keyof typeof PLAN_LIMITS = raw in PLAN_LIMITS ? (raw as keyof typeof PLAN_LIMITS) : 'FREE';
  let dbPlan: any = null;
  try {
    dbPlan = await (prisma as any).plan.findFirst({
      where: { OR: [{ id: raw }, { slug: raw.toLowerCase() }] }
    });
  } catch (e) {
    console.warn("Could not fetch DB plan:", e);
  }
  return { legacyKey, legacyLimits: PLAN_LIMITS[legacyKey], dbPlan };
});

/** A plan's own limits, before any per-shop override. */
export async function getPlanDefaultLimits(plan: string | null | undefined) {
  const { legacyLimits, dbPlan } = await resolvePlan(plan);
  return {
    maxProducts: dbPlan?.maxProducts ?? legacyLimits.maxProducts,
    maxCategories: dbPlan?.maxCategories ?? legacyLimits.maxCategories,
    maxBanners: dbPlan?.maxBanners ?? legacyLimits.maxBanners,
  };
}

/**
 * Resolves the ultimate limits and features for a shop.
 * Priority: Per-Shop Overrides > Dynamic DB Plan Settings > Legacy Hardcoded Defaults
 * OPTIMIZATION: Wrapped in React cache to prevent duplicate DB queries during the same request lifecycle.
 */
export const getShopLimitsAndFeatures = cache(async (shopId: string) => {
  const state: any = await getShopPlanState(shopId);
  if (!state) return null;

  const { legacyKey: planKey, legacyLimits, dbPlan } = await resolvePlan(state.plan);

  // 1. Resolve Limits
  const maxProducts = state.overrideMaxProducts ?? dbPlan?.maxProducts ?? legacyLimits.maxProducts;
  const maxCategories = state.overrideMaxCategories ?? dbPlan?.maxCategories ?? legacyLimits.maxCategories;
  const maxBanners = state.overrideMaxBanners ?? dbPlan?.maxBanners ?? legacyLimits.maxBanners;

  // 2. Resolve Features (Map legacy to new flags if needed)
  const premiumThemes = dbPlan ? !!dbPlan.featCoverBanner : legacyLimits.premiumThemes;
  const customSocials = dbPlan ? !!dbPlan.featUploadImageMenu : legacyLimits.customSocials;

  return {
    maxProducts,
    maxCategories,
    maxBanners,
    overrideHeaderStyle: false, // Safely defaulted to false since it's not in the DB schema
    premiumThemes,
    customSocials,
    // Database Toggles
    featPreparationTime: dbPlan ? !!dbPlan.featPreparationTime : (planKey !== 'FREE'),
    featCampaign: dbPlan ? !!dbPlan.featCampaign : (planKey !== 'FREE'),
    featCoverBanner: dbPlan ? !!dbPlan.featCoverBanner : (planKey !== 'FREE'),
    featSmartCategories: dbPlan ? !!dbPlan.featSmartCategories : (planKey !== 'FREE'),
    featUploadImageMenu: dbPlan ? !!dbPlan.featUploadImageMenu : (planKey !== 'FREE'),
    featAlertBarista: dbPlan ? !!dbPlan.featAlertBarista : (planKey !== 'FREE'),
    featPos: dbPlan ? !!dbPlan.featPos : (planKey !== 'FREE'),
    featOrderFromTable: dbPlan ? !!dbPlan.featOrderFromTable : (planKey !== 'FREE'),
    featMultipleLanguage: dbPlan ? !!dbPlan.featMultipleLanguage : (planKey !== 'FREE'),
    featCustomDomain: dbPlan ? !!dbPlan.featCustomDomain : (planKey !== 'FREE'),
    featDedicatedSupport: dbPlan ? !!dbPlan.featDedicatedSupport : (planKey !== 'FREE'),
    featAiUpload: dbPlan ? !!dbPlan.featAiUpload : (planKey !== 'FREE'),
  };
});

/**
 * Checks if a specific feature is enabled for the shop's plan (backed by DB).
 */
export async function canUseFeature(shopId: string, featureKey: string): Promise<boolean> {
  const limits = await getShopLimitsAndFeatures(shopId);
  if (!limits) return false;
  return !!(limits as any)[featureKey];
}

/**
 * Retrieves a numeric limit for a specific feature based on the shop's plan (backed by DB).
 */
export async function getLimit(shopId: string, limitKey: string): Promise<number> {
  const limits = await getShopLimitsAndFeatures(shopId);
  if (!limits) return 0;
  return (limits as any)[limitKey] || 0;
}

/**
 * Verification for module-level access.
 */
export async function canAccessAdminModule(shopId: string, moduleKey: string): Promise<boolean> {
  const state = await getShopPlanState(shopId);
  if (!state) return false;

  if (state.plan === 'FREE') {
    const protectedModules = ['analytics', 'advanced-branding'];
    return !protectedModules.includes(moduleKey);
  }

  return true;
}

/**
 * Legacy check for backward compatibility with trial enforcement logic.
 */
export async function checkShopAccess(shopId: string) {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId }
  });

  if (!shop) return { allowed: false, reason: 'NOT_FOUND', plan: null };
  if (shop.status === 'LOCKED') return { allowed: false, reason: 'LOCKED', plan: null };

  let currentPlan = shop.plan;

  // A finished trial drops the shop to FREE, unless it is paid up. (A superadmin assigning a
  // plan clears trialEndsAt, so a plan set by hand is never undone here.)
  const now = new Date();
  const isPaidUp = !!shop.paidUntil && shop.paidUntil > now;
  if (shop.trialEndsAt && now > shop.trialEndsAt && shop.plan !== 'FREE' && !isPaidUp) {
    await prisma.shop.update({
      where: { id: shop.id },
      data: { plan: 'FREE' }
    });
    currentPlan = 'FREE';
  }

  return { 
    allowed: true, 
    reason: 'ACTIVE',
    plan: currentPlan, 
    shop 
  };
}