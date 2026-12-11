-- Scandine: customer ordering from the gate QR (2026-12)
-- ADDITIVE ONLY: 4 new nullable/defaulted columns and 1 index. No existing column or row changes.
-- Safe to run more than once. Run in the Supabase SQL Editor BEFORE deploying the code that uses it.
--
--   ShopSettings."gateOrderEnabled"  the owner's on/off switch (default off)
--   Order."source"                   'GATE' for orders customers place from the gate QR; NULL for POS orders
--   Order."customerPhone"            the phone number the customer gives for pickup
--   Order."publicToken"              lets the customer's phone read that one order's status
--
-- Desktop POS installs (0.1.5 - 0.1.7) never read or write these columns, so they are unaffected.
-- Column and index names match schema.prisma, so `prisma db push` sees them as already in place.
--
-- ROLLBACK (only after rolling the website back to a version without gate ordering):
--   DROP INDEX IF EXISTS "Order_shopId_source_createdAt_idx";
--   ALTER TABLE "Order" DROP COLUMN IF EXISTS "publicToken", DROP COLUMN IF EXISTS "customerPhone", DROP COLUMN IF EXISTS "source";
--   ALTER TABLE "ShopSettings" DROP COLUMN IF EXISTS "gateOrderEnabled";

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public;

ALTER TABLE "ShopSettings" ADD COLUMN IF NOT EXISTS "gateOrderEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "source" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "customerPhone" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "publicToken" TEXT;

CREATE INDEX IF NOT EXISTS "Order_shopId_source_createdAt_idx" ON "Order" ("shopId", "source", "createdAt");

COMMIT;
