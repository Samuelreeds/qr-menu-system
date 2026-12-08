// src/lib/actions/superadmin.ts
// Superadmin console: invites, shops, plans, users and menu moderation.
'use server'

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { supabase } from './_shared';
import { verifySuperAdmin } from './auth';

export async function createInvite(formData: FormData) {
  if (!await verifySuperAdmin()) return { error: "Unauthorized" };
  
  const token = crypto.randomBytes(16).toString('hex');
  const expiresInDays = parseInt(formData.get('expiresInDays')?.toString() || '7', 10);
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

  try {
    await prisma.invite.create({
      data: {
        token,
        shopName: formData.get('shopName')?.toString(),
        email: formData.get('email')?.toString(),
        expiresAt,
      }
    });
    revalidatePath('/superadmin');
  } catch (error) {}
}

export async function deleteInvite(formData: FormData) {
  if (!await verifySuperAdmin()) return { error: "Unauthorized" };
  
  const id = formData.get('id') as string;
  try {
    await prisma.invite.delete({ where: { id } });
    revalidatePath('/superadmin');
  } catch (error) {}
}

export async function listInvites() {
  if (!await verifySuperAdmin()) return [];
  return await prisma.invite.findMany({ orderBy: { createdAt: 'desc' } });
}

export async function toggleShopStatus(formData: FormData) {
  if (!await verifySuperAdmin()) return { error: "Unauthorized" };
  
  const id = formData.get('id') as string;
  const currentStatus = formData.get('currentStatus') === 'true';
  const shop = await prisma.shop.update({ 
    where: { id }, 
    data: { status: currentStatus ? "LOCKED" : "ACTIVE" },
    select: { id: true, slug: true }
  });
  revalidatePath('/superadmin');
  if (shop.slug) revalidatePath(`/${shop.slug}`);
  revalidatePath(`/${shop.id}`);
}

export async function updateShopPlan(formData: FormData) {
  if (!await verifySuperAdmin()) return { error: "Unauthorized" };
  
  const id = formData.get('id') as string;
  const plan = formData.get('plan') as string;
  try {
    const shop = await prisma.shop.update({ 
      where: { id }, 
      data: { plan },
      select: { id: true, slug: true }
    });
    revalidatePath('/superadmin');
    if (shop.slug) revalidatePath(`/${shop.slug}`);
    revalidatePath(`/${shop.id}`);
  } catch (error) {}
}

export async function updateShopLimits(formData: FormData) {
  if (!await verifySuperAdmin()) return { error: "Unauthorized" };
  
  const id = formData.get('id') as string;
  const maxProducts = formData.get('overrideMaxProducts') as string;
  const maxCategories = formData.get('overrideMaxCategories') as string;
  const maxBanners = formData.get('overrideMaxBanners') as string;
  const overrideHeaderStyle = formData.get('overrideHeaderStyle') as string;

  const shop = await prisma.shop.update({
    where: { id },
    data: {
      overrideMaxProducts: maxProducts ? parseInt(maxProducts, 10) : null,
      overrideMaxCategories: maxCategories ? parseInt(maxCategories, 10) : null,
      overrideMaxBanners: maxBanners ? parseInt(maxBanners, 10) : null,
      overrideHeaderStyle: overrideHeaderStyle ? overrideHeaderStyle : null,
    },
    select: { id: true, slug: true }
  });
  revalidatePath('/superadmin');
  if (shop.slug) revalidatePath(`/${shop.slug}`);
  revalidatePath(`/${shop.id}`);
}

export async function deleteShop(formData: FormData) {
  if (!await verifySuperAdmin()) return { error: "Unauthorized" };

  const id = formData.get('id') as string;
  let success = false;
  let warningMsg: string | null = null;

  try { 
    const shop = await prisma.shop.findUnique({
      where: { id },
      include: {
        products: { select: { image: true } },
        banners: { select: { image: true } },
        settings: { select: { logo: true } }
      }
    });

    if (!shop) return { error: "Shop not found" };
    if (!shop.deletedAt) return { error: "Shop must be soft-deleted before permanent deletion" };

    const pathsToDelete: string[] = [];
    const extractPath = (url: string | null | undefined) => {
      if (!url || url.includes('unsplash.com') || url.startsWith('data:image')) return null;
      try { 
        const parts = url.split('/uploads/');
        return parts.length > 1 ? parts[1] : null; 
      } catch { return null; }
    };

    shop.products.forEach(p => { const path = extractPath(p.image); if (path) pathsToDelete.push(path); });
    shop.banners.forEach(b => { const path = extractPath(b.image); if (path) pathsToDelete.push(path); });
    if (shop.settings?.logo) { const path = extractPath(shop.settings.logo); if (path) pathsToDelete.push(path); }

    await prisma.$transaction([
      prisma.shopUser.deleteMany({ where: { shopId: id } }),
      prisma.product.deleteMany({ where: { shopId: id } }),
      prisma.category.deleteMany({ where: { shopId: id } }),
      prisma.banner.deleteMany({ where: { shopId: id } }),
      prisma.shopSettings.deleteMany({ where: { shopId: id } }),
      prisma.shop.delete({ where: { id } })
    ]); 
    
    success = true;

    if (pathsToDelete.length > 0) {
      const { error } = await supabase.storage.from('uploads').remove(pathsToDelete);
      if (error) {
        warningMsg = "Shop deleted from database, but failed to remove some files from storage.";
      }
    }
  } catch (error: any) {
    return { error: "Failed to permanently delete shop." };
  }

  if (success) {
    revalidatePath('/superadmin');
    if (warningMsg) return { success: true, warning: warningMsg };
    redirect('/superadmin');
  }
}

export async function softDeleteShop(formData: FormData) {
  if (!await verifySuperAdmin()) return { success: false, error: "Unauthorized" };
  
  const id = formData.get('id') as string;
  try {
    const shop = await prisma.shop.update({
      where: { id },
      data: { deletedAt: new Date() },
      select: { id: true, slug: true }
    });
    revalidatePath('/superadmin');
    if (shop.slug) revalidatePath(`/${shop.slug}`);
    revalidatePath(`/${shop.id}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: "Failed to soft delete shop" };
  }
}

export async function restoreShop(formData: FormData) {
  if (!await verifySuperAdmin()) return { success: false, error: "Unauthorized" };
  
  const id = formData.get('id') as string;
  try {
    const shop = await prisma.shop.update({
      where: { id },
      data: { deletedAt: null },
      select: { id: true, slug: true }
    });
    revalidatePath('/superadmin');
    if (shop.slug) revalidatePath(`/${shop.slug}`);
    revalidatePath(`/${shop.id}`);
    return { success: true };
  } catch (e) {
    return { success: false, error: "Failed to restore shop" };
  }
}

export async function deleteUser(formData: FormData) {
  if (!await verifySuperAdmin()) return { error: "Unauthorized" };
  
  const id = formData.get('id') as string;
  try { await prisma.user.delete({ where: { id } }); } catch (e) {}
  revalidatePath('/superadmin');
}

export async function superAdminDeleteProduct(formData: FormData): Promise<void> {
  if (!await verifySuperAdmin()) return;
  
  const id = formData.get('id') as string;
  const shopId = formData.get('shopId') as string;

  try {
    await prisma.product.update({
      where: { id },
      data: { deletedAt: new Date(), isPopular: false }
    });

    revalidatePath(`/superadmin/shop/${shopId}`);
  } catch (error) {
    console.error('Failed to delete product as super admin', error);
  }
}

export async function listShopProductsForModeration(shopId: string, cursor?: string, take = 50) {
  if (!await verifySuperAdmin()) return null;
  
  const products = await prisma.product.findMany({
    where: { shopId, deletedAt: null },
    take: take + 1,
    ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      image: true,
      createdAt: true,
      category: { select: { name: true } }
    }
  });

  let nextCursor: string | null = null;
  if (products.length > take) {
    const nextItem = products.pop();
    nextCursor = nextItem!.id;
  }

  return { products, nextCursor };
}

export async function createPlan(formData: FormData) {
  if (!await verifySuperAdmin()) return { success: false, error: "Unauthorized" };
  
  const name = formData.get('name') as string;
  const slug = formData.get('slug') as string;
  const status = formData.get('status') as string;
  const order = parseInt(formData.get('order') as string) || 0;
  const priceMonthly = parseFloat(formData.get('priceMonthly') as string) || 0;
  const priceYearly = parseFloat(formData.get('priceYearly') as string) || 0;
  const allowTrial = formData.get('allowTrial') === 'on';
  const trialDays = parseInt(formData.get('trialDays') as string) || 14;
  const isRecommended = formData.get('isRecommended') === 'on';

  const maxProducts = parseInt(formData.get('maxProducts') as string) || 0;
  const maxCategories = parseInt(formData.get('maxCategories') as string) || 0;
  const maxBanners = parseInt(formData.get('maxBanners') as string) || 0;
  const maxQrThemes = parseInt(formData.get('maxQrThemes') as string) || 0;
  const aiUploadLimit = parseInt(formData.get('aiUploadLimit') as string) || 0;

  const featPreparationTime = formData.get('featPreparationTime') === 'on';
  const featCampaign = formData.get('featCampaign') === 'on';
  const featCoverBanner = formData.get('featCoverBanner') === 'on';
  const featSmartCategories = formData.get('featSmartCategories') === 'on';
  const featUploadImageMenu = formData.get('featUploadImageMenu') === 'on';
  const featAlertBarista = formData.get('featAlertBarista') === 'on';
  const featPos = formData.get('featPos') === 'on';
  const featOrderFromTable = formData.get('featOrderFromTable') === 'on';
  const featMultipleLanguage = formData.get('featMultipleLanguage') === 'on';
  const featCustomDomain = formData.get('featCustomDomain') === 'on';
  const featDedicatedSupport = formData.get('featDedicatedSupport') === 'on';
  const featAiUpload = formData.get('featAiUpload') === 'on';

  try {
    await (prisma as any).plan.create({
      data: {
        name,
        slug: slug || name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        status,
        order,
        priceMonthly,
        priceYearly,
        allowTrial,
        trialDays,
        isRecommended,
        maxProducts,
        maxCategories,
        maxBanners,
        maxQrThemes,
        aiUploadLimit,
        featPreparationTime,
        featCampaign,
        featCoverBanner,
        featSmartCategories,
        featUploadImageMenu,
        featAlertBarista,
        featPos,
        featOrderFromTable,
        featMultipleLanguage,
        featCustomDomain,
        featDedicatedSupport,
        featAiUpload
      }
    });
    revalidatePath('/superadmin');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message || "Failed to create plan" };
  }
}

export async function updatePlan(formData: FormData) {
  if (!await verifySuperAdmin()) return { success: false, error: "Unauthorized" };
  
  const id = formData.get('id') as string;
  const name = formData.get('name') as string;
  const slug = formData.get('slug') as string || name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const status = formData.get('status') as string;
  const order = parseInt(formData.get('order') as string) || 0;
  const priceMonthly = parseFloat(formData.get('priceMonthly') as string) || 0;
  const priceYearly = parseFloat(formData.get('priceYearly') as string) || 0;
  const allowTrial = formData.get('allowTrial') === 'on';
  const trialDays = parseInt(formData.get('trialDays') as string) || 14;
  const isRecommended = formData.get('isRecommended') === 'on';

  const maxProducts = parseInt(formData.get('maxProducts') as string) || 0;
  const maxCategories = parseInt(formData.get('maxCategories') as string) || 0;
  const maxBanners = parseInt(formData.get('maxBanners') as string) || 0;
  const maxQrThemes = parseInt(formData.get('maxQrThemes') as string) || 0;
  const aiUploadLimit = parseInt(formData.get('aiUploadLimit') as string) || 0;

  const featPreparationTime = formData.get('featPreparationTime') === 'on';
  const featCampaign = formData.get('featCampaign') === 'on';
  const featCoverBanner = formData.get('featCoverBanner') === 'on';
  const featSmartCategories = formData.get('featSmartCategories') === 'on';
  const featUploadImageMenu = formData.get('featUploadImageMenu') === 'on';
  const featAlertBarista = formData.get('featAlertBarista') === 'on';
  const featPos = formData.get('featPos') === 'on';
  const featOrderFromTable = formData.get('featOrderFromTable') === 'on';
  const featMultipleLanguage = formData.get('featMultipleLanguage') === 'on';
  const featCustomDomain = formData.get('featCustomDomain') === 'on';
  const featDedicatedSupport = formData.get('featDedicatedSupport') === 'on';
  const featAiUpload = formData.get('featAiUpload') === 'on';

  try {
    const dataPayload = {
      name, slug, status, order, priceMonthly, priceYearly, allowTrial, trialDays, isRecommended,
      maxProducts, maxCategories, maxBanners, maxQrThemes, aiUploadLimit,
      featPreparationTime, featCampaign, featCoverBanner, featSmartCategories, featUploadImageMenu,
      featAlertBarista, featPos, featOrderFromTable, featMultipleLanguage, featCustomDomain,
      featDedicatedSupport, featAiUpload
    };

    const existing = await (prisma as any).plan.findUnique({ where: { id } });

    if (existing) {
      await (prisma as any).plan.update({
        where: { id },
        data: dataPayload
      });
    } else {
      await (prisma as any).plan.create({
        data: {
          id: id.length < 10 ? id : undefined, 
          ...dataPayload
        }
      });
    }
    
    revalidatePath('/superadmin');
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message || "Failed to update plan. Ensure internal key is unique." };
  }
}

export async function togglePlanStatus(formData: FormData) {
  if (!await verifySuperAdmin()) return { error: "Unauthorized" };
  
  const id = formData.get('id') as string;
  const currentStatus = formData.get('currentStatus') as string;
  const newStatus = currentStatus === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';

  try {
    const existing = await (prisma as any).plan.findUnique({ where: { id } });
    if (existing) {
      await (prisma as any).plan.update({
        where: { id },
        data: { status: newStatus }
      });
    } else {
      await (prisma as any).plan.create({
        data: {
          id: id.length < 10 ? id : undefined,
          name: id,
          slug: id.toLowerCase(),
          status: newStatus
        }
      });
    }
    revalidatePath('/superadmin');
    revalidatePath('/', 'layout');
  } catch (error) {}
}

export async function createSuperAdminUser(formData: FormData) {
  if (!await verifySuperAdmin()) return { success: false, error: "Unauthorized" };
  
  const email = formData.get('email') as string;
  const password = formData.get('password') as string;
  
  if (!email || !password) return { success: false, error: "Email and password are required" };

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return { success: false, error: "Email already exists" };

  const hashedPassword = await bcrypt.hash(password, 10);
  
  try {
    await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        role: "SUPERADMIN",
        isSuperAdmin: true
      }
    });
    revalidatePath('/superadmin');
    return { success: true };
  } catch (error) {
    return { success: false, error: "Failed to create SuperAdmin account" };
  }
}

