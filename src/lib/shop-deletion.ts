// src/lib/shop-deletion.ts
// Permanently deleting a shop: used by the superadmin "Delete Permanently" button and by the
// demo-account cleanup. Not a server action (no 'use server'): callers check permissions first.
import 'server-only';
import { prisma } from '@/lib/prisma';
import { supabase } from '@/lib/actions/_shared';

// The path of an image inside the 'uploads' storage bucket, or null for images we don't store
// (placeholders, data: URLs, external links).
function storagePath(url: string | null | undefined): string | null {
  if (!url || url.startsWith('data:') || url.includes('unsplash.com')) return null;
  const parts = url.split('/uploads/');
  return parts.length > 1 ? parts[1] : null;
}

export type ShopDeletionResult = {
  deleted: boolean;
  usersDeleted: number;
  storageError: boolean;
};

/**
 * Deletes a shop and everything that belongs to it, then its uploaded images.
 *
 * Every table is cleared explicitly, children before parents, so this works whether or not
 * the live database has ON DELETE CASCADE on each foreign key. In particular, past order lines
 * point at products and would otherwise block deleting the products.
 *
 * With deleteOrphanedUsers, the shop's users are deleted too when this was their only shop
 * (superadmins are never deleted). Used for demo accounts.
 */
export async function deleteShopPermanently(
  shopId: string,
  opts: { deleteOrphanedUsers?: boolean } = {},
): Promise<ShopDeletionResult> {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: {
      id: true,
      products: { select: { image: true } },
      banners: { select: { image: true } },
      settings: { select: { logo: true, qrImage: true } },
      shopUsers: { select: { userId: true } },
    },
  });
  if (!shop) return { deleted: false, usersDeleted: 0, storageError: false };

  const paths = [
    ...shop.products.map((p) => p.image),
    ...shop.banners.map((b) => b.image),
    shop.settings?.logo,
    shop.settings?.qrImage,
  ]
    .map(storagePath)
    .filter((p): p is string => !!p);
  const userIds = shop.shopUsers.map((su) => su.userId);

  let usersDeleted = 0;
  await prisma.$transaction(
    async (tx) => {
      const where = { shopId };
      // Orders, then the menu (order lines reference products).
      await tx.orderItem.deleteMany({ where: { order: { shopId } } });
      await tx.order.deleteMany({ where });
      await tx.productIngredient.deleteMany({
        where: { OR: [{ product: { shopId } }, { ingredient: { shopId } }] },
      });
      await tx.productVariant.deleteMany({ where: { product: { shopId } } });
      await tx.product.deleteMany({ where });
      await tx.category.deleteMany({ where });
      await tx.banner.deleteMany({ where });
      await tx.topping.deleteMany({ where });
      // Inventory, POS and tables.
      await tx.stockLog.deleteMany({ where });
      await tx.ingredient.deleteMany({ where });
      await tx.posShift.deleteMany({ where });
      await tx.printJob.deleteMany({ where });
      await tx.staffCallRequest.deleteMany({ where });
      await tx.table.deleteMany({ where });
      // Settings, devices, reports, members.
      await tx.shopSettings.deleteMany({ where });
      await tx.desktopDevice.deleteMany({ where });
      await tx.telegramReportDelivery.deleteMany({ where });
      await tx.shopUser.deleteMany({ where });
      await tx.shop.delete({ where: { id: shopId } });

      if (opts.deleteOrphanedUsers && userIds.length > 0) {
        const res = await tx.user.deleteMany({
          where: {
            id: { in: userIds },
            isSuperAdmin: false,
            role: { not: 'SUPERADMIN' },
            shopUsers: { none: {} },
          },
        });
        usersDeleted = res.count;
      }
    },
    { timeout: 30_000 },
  );

  let storageError = false;
  if (paths.length > 0) {
    const { error } = await supabase.storage.from('uploads').remove(paths);
    if (error) {
      storageError = true;
      console.error(`Shop ${shopId} deleted, but removing its images failed:`, error);
    }
  }

  return { deleted: true, usersDeleted, storageError };
}

/**
 * Permanently deletes demo shops whose time is up, with their demo users. Also removes demo
 * users that older cleanups left behind without a shop. Returns counts for logging.
 */
export async function purgeExpiredDemos(limit = 25) {
  const expired = await prisma.shop.findMany({
    where: { isDemo: true, expiresAt: { lte: new Date() } },
    select: { id: true },
    orderBy: { expiresAt: 'asc' },
    take: limit,
  });

  let shopsDeleted = 0;
  let usersDeleted = 0;
  let failed = 0;
  for (const { id } of expired) {
    try {
      const res = await deleteShopPermanently(id, { deleteOrphanedUsers: true });
      if (res.deleted) shopsDeleted++;
      usersDeleted += res.usersDeleted;
    } catch (e) {
      failed++;
      console.error(`Failed to delete expired demo shop ${id}:`, e);
    }
  }

  // Demo users whose shop is already gone (left behind before users were deleted with the shop).
  const orphans = await prisma.user.deleteMany({
    where: {
      email: { startsWith: 'demo_', endsWith: '@scandine.xyz' },
      isSuperAdmin: false,
      role: { not: 'SUPERADMIN' },
      shopUsers: { none: {} },
    },
  });
  usersDeleted += orphans.count;

  return { shopsDeleted, usersDeleted, failed, remaining: expired.length === limit };
}
