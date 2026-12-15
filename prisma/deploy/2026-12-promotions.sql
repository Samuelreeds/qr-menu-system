-- Scandine: campaign deals / automatic promotions (2026-12)
-- ADDITIVE ONLY: creates 1 new table. No existing table, column or row is changed.
-- Safe to run more than once. Run in the Supabase SQL Editor AFTER a fresh backup,
-- and BEFORE the website version that uses it is promoted.
--
-- New table:
--   "Promotion"  a shop's deals (Buy X get Y free, Buy N get a discount, Spend $X get off)
--
-- Like the other new tables, it is closed to Supabase's public API roles (anon /
-- authenticated); the website reaches it only through its own server connection.
--
-- ROLLBACK (removes the feature's data only):
--   DROP TABLE IF EXISTS "Promotion";

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public;

CREATE TABLE IF NOT EXISTS "Promotion" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "scope" TEXT NOT NULL DEFAULT 'ALL',
    "targetIds" TEXT NOT NULL DEFAULT '[]',
    "buyQty" INTEGER NOT NULL DEFAULT 1,
    "getQty" INTEGER NOT NULL DEFAULT 1,
    "minQty" INTEGER NOT NULL DEFAULT 2,
    "discountType" TEXT NOT NULL DEFAULT 'PERCENT',
    "discountValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "minSpend" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "days" TEXT NOT NULL DEFAULT '[]',
    "startTime" TEXT,
    "endTime" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Promotion_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Promotion_shopId_idx" ON "Promotion"("shopId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Promotion_shopId_fkey') THEN
    ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Close the new table to the public API roles (they exist on Supabase; skipped elsewhere).
DO $$
DECLARE r text;
BEGIN
  EXECUTE 'ALTER TABLE "Promotion" ENABLE ROW LEVEL SECURITY';
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "Promotion" FROM %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;

-- CHECK (run after; expect 1 row, rls = true, anon_select = false):
-- SELECT c.relname, c.relrowsecurity AS rls,
--        CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN has_table_privilege('anon', c.oid, 'SELECT') END AS anon_select
-- FROM pg_class c WHERE c.relname = 'Promotion';
