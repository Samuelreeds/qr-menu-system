-- Scandine Phase 1A: close the public tables to the Supabase public (anon) key.
--
-- Problem (read-only check, 2026-12-02): 19 tables in "public" have row-level security OFF and grant
-- ALL privileges to "anon" and "authenticated". The anon key ships in the website bundle, so anyone could
-- read, change, delete or TRUNCATE these tables through Supabase's REST API.
--
-- Fix: turn row-level security ON (no policies) and revoke the anon/authenticated grants.
-- Who is affected:
--   - The website and desktop API: NOT affected. They use Prisma as "postgres", the table owner, which
--     bypasses RLS and keeps its own privileges. The web code uses the Supabase client only for Storage.
--   - Supabase Storage (images): NOT affected (storage.objects is a different schema; not touched here).
--   - service_role: keeps access (it bypasses RLS); the leaked key must still be rotated separately.
--   - Anyone using the anon key to read/write these tables: blocked. That is the point.
--
-- Data: no row is read, changed or deleted. Only permissions change.
-- Rollback (restores today's open state; do NOT use unless something real broke):
--   for each table: ALTER TABLE "<t>" DISABLE ROW LEVEL SECURITY; GRANT ALL ON TABLE "<t>" TO anon, authenticated;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL search_path = public;

DO $$
DECLARE
  t text;
  tables text[] := ARRAY['ActivityLog','Banner','Category','Ingredient','Invite','Order','OrderItem','Plan',
                         'PosShift','PrintJob','Product','ProductIngredient','ProductVariant','Shop','ShopSettings',
                         'ShopUser','StaffCallRequest','StockLog','Table','Topping','User','DesktopDevice'];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
      END IF;
    END IF;
  END LOOP;
END $$;

COMMIT;
