-- Scandine: performance indexes (2026-12)
-- ADDITIVE ONLY: creates 6 indexes. No table, column or row is changed.
-- Safe to run more than once. Run in the Supabase SQL Editor.
--
-- Postgres does not index foreign keys on its own. The customer menu page and the
-- admin page filter Category, Product and Banner by "shopId" on every load, and the
-- admin page and reports read a shop's orders by date. Without these indexes each of
-- those queries scans the whole table, which gets slower as more shops sign up.
--
-- Index names match what Prisma generates from schema.prisma, so `prisma db push`
-- sees them as already in place.
--
-- ROLLBACK:
--   DROP INDEX IF EXISTS "ShopUser_shopId_idx", "Category_shopId_sortOrder_idx",
--     "Product_shopId_deletedAt_idx", "Product_categoryId_idx",
--     "Banner_shopId_sortOrder_idx", "Order_shopId_createdAt_idx";

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public;

CREATE INDEX IF NOT EXISTS "ShopUser_shopId_idx"           ON "ShopUser" ("shopId");
CREATE INDEX IF NOT EXISTS "Category_shopId_sortOrder_idx" ON "Category" ("shopId", "sortOrder");
CREATE INDEX IF NOT EXISTS "Product_shopId_deletedAt_idx"  ON "Product"  ("shopId", "deletedAt");
CREATE INDEX IF NOT EXISTS "Product_categoryId_idx"        ON "Product"  ("categoryId");
CREATE INDEX IF NOT EXISTS "Banner_shopId_sortOrder_idx"   ON "Banner"   ("shopId", "sortOrder");
CREATE INDEX IF NOT EXISTS "Order_shopId_createdAt_idx"    ON "Order"    ("shopId", "createdAt");

COMMIT;
