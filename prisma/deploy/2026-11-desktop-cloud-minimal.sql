-- Scandine desktop cloud: MINIMAL production database change for the desktop API release
-- (docs/DESKTOP_CLOUD_PRODUCTION_DEPLOYMENT_CHECKLIST.md, section C).
--
-- Adds ONE new table, "DesktopDevice", that only the new /api/desktop/* routes use. Nothing existing is
-- altered, dropped, renamed or rewritten; no existing row is touched. Idempotent: a second run is a no-op.
-- It is the exact delta between the production schema (commit 437b2b2) and the release schema
-- (production schema + model DesktopDevice), verified with `prisma migrate diff` on a disposable
-- PostgreSQL 17 database on 2026-11-09.
--
-- NOT included (deliberately): PrintJob."retryCount" / PrintJob."target". They are used only by the
-- full standalone branch (prisma/deploy/2026-11-desktop-cloud.sql), not by the desktop API.
--
-- Run ONCE, by the owner, after a verified backup, with the DIRECT (non-pooled) connection.
-- NEVER run `prisma migrate deploy` / `migrate dev` / `db push` against production.
--
-- Rollback (only if no desktop has been connected yet, or reconnecting all desktops is acceptable):
--   DROP TABLE IF EXISTS "DesktopDevice";
-- This touches no other table. Uploaded desktop orders stay (they live in "Order").

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public;

CREATE TABLE IF NOT EXISTS "DesktopDevice" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "DesktopDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DesktopDevice_tokenHash_key" ON "DesktopDevice"("tokenHash");
CREATE INDEX IF NOT EXISTS "DesktopDevice_shopId_idx" ON "DesktopDevice"("shopId");
CREATE INDEX IF NOT EXISTS "DesktopDevice_userId_idx" ON "DesktopDevice"("userId");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DesktopDevice_shopId_fkey' AND conrelid = 'public."DesktopDevice"'::regclass) THEN
    ALTER TABLE "DesktopDevice" ADD CONSTRAINT "DesktopDevice_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DesktopDevice_userId_fkey' AND conrelid = 'public."DesktopDevice"'::regclass) THEN
    ALTER TABLE "DesktopDevice" ADD CONSTRAINT "DesktopDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Supabase hardening (REQUIRED): Supabase grants every new public table to the "anon" and
-- "authenticated" roles and exposes it through its REST API, and a table created with SQL has row-level
-- security OFF. The anon key is public (web bundle, desktop installers), so without these lines anyone
-- could INSERT a DesktopDevice row with a token hash of their choice and act as any shop's device.
-- The app (Prisma) connects as the table owner, which bypasses RLS, so it is unaffected.
-- No policies are created on purpose: only the server may read or write this table.
ALTER TABLE "DesktopDevice" ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON TABLE "DesktopDevice" FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON TABLE "DesktopDevice" FROM authenticated; END IF;
END $$;

COMMIT;
