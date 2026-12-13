-- Scandine: Table List floor plan (2026-12)
-- ADDITIVE ONLY: 5 new columns on "Table" and 1 on "ShopSettings". No existing column or row changes.
-- Safe to run more than once. Run in the Supabase SQL Editor BEFORE deploying the code that uses it.
--
--   Table."area"          area of the floor plan, e.g. Indoor / Outdoor (default 'Indoor')
--   Table."seats"         number of seats, drawn as chairs (default 4)
--   Table."reservedAt"    set when staff mark the table reserved; NULL = not reserved
--   Table."reservedNote"  optional note for the reservation (name / time)
--   Table."clearedAt"     staff pressed "Clear table": orders before this time no longer fill it
--   ShopSettings."tableOrderEnabled"  owner's switch: customers can order from a table's QR (default off)
--
-- Desktop POS installs never read these columns, so they are unaffected.
--
-- ROLLBACK (only after rolling the website back to a version without the Table List):
--   ALTER TABLE "ShopSettings" DROP COLUMN IF EXISTS "tableOrderEnabled";
--   ALTER TABLE "Table" DROP COLUMN IF EXISTS "clearedAt", DROP COLUMN IF EXISTS "reservedNote",
--     DROP COLUMN IF EXISTS "reservedAt", DROP COLUMN IF EXISTS "seats", DROP COLUMN IF EXISTS "area";

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public;

ALTER TABLE "Table" ADD COLUMN IF NOT EXISTS "area" TEXT NOT NULL DEFAULT 'Indoor';
ALTER TABLE "Table" ADD COLUMN IF NOT EXISTS "seats" INTEGER NOT NULL DEFAULT 4;
ALTER TABLE "Table" ADD COLUMN IF NOT EXISTS "reservedAt" TIMESTAMP(3);
ALTER TABLE "Table" ADD COLUMN IF NOT EXISTS "reservedNote" TEXT;
ALTER TABLE "Table" ADD COLUMN IF NOT EXISTS "clearedAt" TIMESTAMP(3);

ALTER TABLE "ShopSettings" ADD COLUMN IF NOT EXISTS "tableOrderEnabled" BOOLEAN NOT NULL DEFAULT false;

COMMIT;
