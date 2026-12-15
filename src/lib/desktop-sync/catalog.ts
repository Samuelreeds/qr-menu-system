// src/lib/desktop-sync/catalog.ts
// The shop data a desktop POS downloads from the web on every Cloud sync: the same shop-scoped
// snapshot as first-run setup (/api/desktop/bootstrap), without users, orders or secrets.
// `version` changes whenever any of it changes, so the desktop can skip re-applying an
// unchanged menu.
import crypto from 'node:crypto';
import { loadShopPromotions } from '@/lib/promotions-server';

type Db = any; // Prisma client (cloud) or a stand-in with the same shape (tests)

export async function buildCatalogSnapshot(db: Db, shopId: string) {
  const [shop, settings, categories, products, toppings, ingredients] = await Promise.all([
    db.shop.findUnique({ where: { id: shopId } }),
    db.shopSettings.findUnique({ where: { shopId } }),
    db.category.findMany({ where: { shopId }, orderBy: { id: 'asc' } }),
    db.product.findMany({ where: { shopId, deletedAt: null }, include: { variants: { orderBy: { id: 'asc' } }, ingredients: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } }),
    db.topping.findMany({ where: { shopId }, orderBy: { id: 'asc' } }),
    db.ingredient.findMany({ where: { shopId }, orderBy: { id: 'asc' } }),
  ]);
  if (!shop) return null;
  // campaign deals the desktop POS applies at checkout (empty if the plan has no campaigns)
  const promotions = await loadShopPromotions(shopId, { db });
  const catalog = { shop, settings, categories, products, toppings, ingredients, promotions };
  const version = crypto.createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
  return { catalog, version };
}
