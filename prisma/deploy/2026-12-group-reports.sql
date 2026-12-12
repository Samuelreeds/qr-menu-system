-- Scandine: daily/monthly Telegram reports to the shop group (2026-12)
-- ADDITIVE ONLY: 2 new columns on "Shop". No existing column or row changes.
-- Safe to run more than once. Run in the Supabase SQL Editor BEFORE deploying the code that uses it.
--
--   Shop."groupReportsEnabled"  owner's switch: scheduled reports go to the shop group only (default off)
--   Shop."reportTopicId"        optional topic (message thread) in that group for the reports
--
-- Delivery records reuse "TelegramReportDelivery" with userId = 'GROUP' (no change to that table).
-- Desktop POS installs never read these columns, so they are unaffected.
--
-- ROLLBACK (only after rolling the website back to a version without group reports):
--   ALTER TABLE "Shop" DROP COLUMN IF EXISTS "reportTopicId", DROP COLUMN IF EXISTS "groupReportsEnabled";

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public;

ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "groupReportsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "reportTopicId" TEXT;

COMMIT;
