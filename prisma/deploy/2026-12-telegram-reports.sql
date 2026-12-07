-- Scandine: Telegram business reports (2026-12)
-- ADDITIVE ONLY: creates 3 new tables. No existing table, column or row is changed.
-- Safe to run more than once. Run in the Supabase SQL Editor AFTER a fresh backup.
--
-- New tables:
--   "TelegramAccount"         an owner/admin's personal Telegram chat id (one per user)
--   "TelegramLinkCode"        one-time 15-minute codes for "Connect my Telegram" (hash only)
--   "TelegramReportDelivery"  one row per scheduled report sent, so a report is never sent twice
--
-- Like the Phase 1A fix, the new tables are closed to Supabase's public API roles
-- (anon / authenticated); the website reaches them only through its own server connection.
--
-- ROLLBACK (removes the feature's data only):
--   DROP TABLE IF EXISTS "TelegramReportDelivery", "TelegramLinkCode", "TelegramAccount";

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public;

CREATE TABLE IF NOT EXISTS "TelegramAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "username" TEXT,
    "firstName" TEXT,
    "reportsEnabled" BOOLEAN NOT NULL DEFAULT true,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TelegramAccount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "TelegramLinkCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TelegramLinkCode_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "TelegramReportDelivery" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TelegramReportDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TelegramAccount_userId_key" ON "TelegramAccount"("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramAccount_chatId_key" ON "TelegramAccount"("chatId");
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramLinkCode_codeHash_key" ON "TelegramLinkCode"("codeHash");
CREATE INDEX IF NOT EXISTS "TelegramLinkCode_userId_idx" ON "TelegramLinkCode"("userId");
CREATE INDEX IF NOT EXISTS "TelegramReportDelivery_shopId_idx" ON "TelegramReportDelivery"("shopId");
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramReportDelivery_shopId_userId_kind_periodKey_key" ON "TelegramReportDelivery"("shopId", "userId", "kind", "periodKey");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TelegramAccount_userId_fkey') THEN
    ALTER TABLE "TelegramAccount" ADD CONSTRAINT "TelegramAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TelegramLinkCode_userId_fkey') THEN
    ALTER TABLE "TelegramLinkCode" ADD CONSTRAINT "TelegramLinkCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TelegramReportDelivery_shopId_fkey') THEN
    ALTER TABLE "TelegramReportDelivery" ADD CONSTRAINT "TelegramReportDelivery_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Close the new tables to the public API roles (they exist on Supabase; skipped elsewhere).
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['TelegramAccount', 'TelegramLinkCode', 'TelegramReportDelivery'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;

-- CHECK (run after; expect 3 rows, rls = true, anon_select = false):
-- SELECT c.relname, c.relrowsecurity AS rls,
--        CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN has_table_privilege('anon', c.oid, 'SELECT') END AS anon_select
-- FROM pg_class c WHERE c.relname IN ('TelegramAccount','TelegramLinkCode','TelegramReportDelivery') ORDER BY 1;
