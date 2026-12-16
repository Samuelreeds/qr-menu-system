// src/app/[slug]/load-menu.ts
// Loads everything the customer menu needs for one shop. Shared by the normal menu
// (/{slug}) and the gate ordering page (/{slug}/gate). Returns null when the shop must
// not be shown (missing, locked, deleted or an expired demo).
import 'server-only';
import { prisma } from '@/lib/prisma';
import { getShopLimitsAndFeatures } from '@/lib/shop-guard';
import { isExpiredDemo } from '@/lib/demo';
import { loadShopPromotions } from '@/lib/promotions-server';
import { loadMenuPairings } from '@/lib/menu-suggestions-server';

export async function loadShopMenu(slug: string, tableId?: string) {
  // Use findFirst with OR to support both the new slug and legacy shop IDs
  const shop: any = await (prisma as any).shop.findFirst({
    where: { OR: [{ slug }, { id: slug }] },
    include: {
      categories: { orderBy: { sortOrder: 'asc' } },
      settings: true,
      banners: { orderBy: { sortOrder: 'asc' } },
      products: { where: { deletedAt: null }, include: { variants: true } },
    },
  });

  // SECURITY GUARD: Prevent public access to locked or soft-deleted shops
  if (!shop || shop.status === 'LOCKED' || shop.deletedAt || isExpiredDemo(shop)) return null;

  // ==========================================
  // TABLE VALIDATION LOGIC
  // ==========================================
  let tableContext = {
    isValid: false,
    tableId: null as string | null,
    tableLabel: null as string | null,
  };

  // The table lookup and the plan lookup are independent: run them together.
  const [tableRecord, planLimits] = await Promise.all([
    tableId ? (prisma as any).table.findUnique({ where: { id: tableId } }) : Promise.resolve(null),
    // ENFORCEMENT: Fetch the effective capabilities for this shop to apply downgrade logic
    getShopLimitsAndFeatures(shop.id),
  ]);

  if (tableRecord && tableRecord.shopId === shop.id && tableRecord.isActive) {
    tableContext = { isValid: true, tableId: tableRecord.id, tableLabel: tableRecord.label };
  }

  const effectiveMaxBanners = (planLimits as any)?.maxBanners || 1;
  const effectiveCustomSocials = (planLimits as any)?.customSocials || false;
  const multiLanguageEnabled = !!(planLimits as any)?.featMultipleLanguage;

  // SUPERADMIN FEATURE GATES
  const canUseCampaign = !!(planLimits as any)?.featCampaign;
  const canUseTelegram = !!(planLimits as any)?.featAlertBarista;

  // DETERMINE IF CALL STAFF IS FULLY ACTIVE
  const isStaffCallActive = canUseTelegram && shop.telegramNotificationsEnabled !== false && shop.callStaffEnabled && !!shop.telegramChatId;

  // ORDER FROM THE GATE: the plan allows it and the owner switched it on
  const gateOrderingOpen = !!(planLimits as any)?.featOrderFromTable && !!shop.settings?.gateOrderEnabled;
  // ORDER FROM THE TABLE: same plan feature, its own switch, and a valid active table QR
  const tableOrderingOpen = !!(planLimits as any)?.featOrderFromTable && !!(shop.settings as any)?.tableOrderEnabled && tableContext.isValid;

  const safeSettings = shop.settings || {
    name: shop.name,
    name_kh: '',
    nameDisplay: 'EN',
    address: '',
    phone: '',
    openingHours: '',
    is24Hours: false,
    themeColor: '#000000',
    headerDesign: 'design1',
    logo: '',
    logoType: 'withBackground',
    facebook: '',
    showFacebook: false,
    instagram: '',
    showInstagram: false,
    telegram: '',
    showTelegram: false,
    socials: '[]',
    qrImage: null,
    sortByPriceDesc: false,
  };

  const formattedSettings = {
    name: safeSettings.name || shop.name,
    name_kh: safeSettings.name_kh || '',
    nameDisplay: safeSettings.nameDisplay || 'EN',
    address: safeSettings.address || '',
    phone: safeSettings.phone || '',
    openingHours: safeSettings.is24Hours ? 'Open 24 Hours' : (safeSettings.openingHours || ''),
    themeColor: safeSettings.themeColor || '#000000',
    headerDesign: safeSettings.headerDesign || 'design1',
    logo: safeSettings.logo || '',
    logoType: safeSettings.logoType || 'withBackground',
    facebook: safeSettings.facebook || '',
    showFacebook: safeSettings.showFacebook || false,
    instagram: safeSettings.instagram || '',
    showInstagram: safeSettings.showInstagram || false,
    telegram: safeSettings.telegram || '',
    showTelegram: safeSettings.showTelegram || false,
    socials: effectiveCustomSocials ? (safeSettings.socials || '[]') : '[]',
    qrImage: safeSettings.qrImage || null,
    sortByPriceDesc: safeSettings.sortByPriceDesc || false,
  };

  const formattedCategories = (shop.categories || []).map((cat: any) => ({
    id: cat.id,
    name: cat.name,
    name_kh: cat.name_kh || null,
    name_zh: cat.name_zh || null,
    discount: cat.discount || 0,
    isDrink: !!cat.isDrink,
  }));

  // Products' categories come from the shop's own category list, already loaded above.
  const categoryById = new Map<string, any>((shop.categories || []).map((c: any) => [c.id, c]));

  const formattedProducts = (shop.products || []).map((product: any) => ({
    id: product.id,
    name: product.name,
    name_kh: product.name_kh || null,
    name_zh: product.name_zh || null,
    price: product.price,
    variants: product.variants,
    rating: product.rating || 5.0,
    time: product.time || '10-15 min',
    image: product.image || '',
    categoryId: product.categoryId,
    category: {
      name: categoryById.get(product.categoryId)?.name || 'Uncategorized',
      discount: categoryById.get(product.categoryId)?.discount || 0,
    },
    isPopular: product.isPopular || false,
    isSoldOut: product.isSoldOut || false,
    discount: product.discount || 0,
  }));

  const formattedBanners = (shop.banners || [])
    .slice(0, effectiveMaxBanners)
    .map((b: any) => ({ id: b.id, image: b.image, sortOrder: b.sortOrder }));

  // Campaign deals (automatic). Customers see the same offers the shop advertises; the server
  // recomputes them when the order is sent (src/lib/gate-orders.ts).
  const promotions = canUseCampaign
    ? (await loadShopPromotions(shop.id as string, { checkPlan: false })).map((p: any) => ({
        id: p.id, name: p.name, type: p.type, active: p.active, scope: p.scope, targetIds: p.targetIds,
        buyQty: p.buyQty, getQty: p.getQty, minQty: p.minQty, discountType: p.discountType, discountValue: p.discountValue, minSpend: p.minSpend,
        startsAt: p.startsAt ? new Date(p.startsAt).toISOString() : null, endsAt: p.endsAt ? new Date(p.endsAt).toISOString() : null,
        days: p.days, startTime: p.startTime ?? null, endTime: p.endTime ?? null,
      }))
    : [];

  // "Goes well with" suggestions, only where customers can order (gate QR / table QR)
  const pairings = gateOrderingOpen || tableOrderingOpen
    ? await loadMenuPairings(shop.id as string, new Set<string>(formattedProducts.map((p: any) => p.id)))
    : {};

  return {
    shop: { id: shop.id as string, slug: shop.slug as string },
    settings: formattedSettings,
    categories: formattedCategories,
    products: formattedProducts,
    banners: formattedBanners,
    multiLanguageEnabled,
    canUseCampaign,
    promotions,
    pairings,
    isStaffCallActive,
    tableContext,
    gateOrderingOpen,
    tableOrderingOpen,
  };
}
