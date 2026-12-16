-- ════════════════════════════════════════════════════════════════════════════
-- 7 · Explicit API privileges
--
-- New Supabase projects can be created with "Grant API access to new tables
-- automatically" OFF, in which case tables made by migrations 1–6 have no
-- privileges for the API roles and every request fails with "permission
-- denied". This migration grants exactly what the app needs, whatever that
-- project setting is:
--
--   service_role   full access (the Next.js server; never sent to a browser)
--   anon,
--   authenticated  SELECT only: the customer menu and staff screens read
--                  through Supabase Realtime, filtered row by row by the RLS
--                  policies of migrations 1–6. No INSERT / UPDATE / DELETE:
--                  every write goes through the server.
--
-- This is tighter than Supabase's classic default (which grants all DML to
-- anon/authenticated and relies on RLS alone). Safe to re-run; changes no data.
-- Every table already has RLS enabled (checked by `npm run test:db`).
-- ════════════════════════════════════════════════════════════════════════════

grant usage on schema public to anon, authenticated, service_role;

-- Server
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- Browsers: read only, RLS decides which rows
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- RLS policies call this helper, so the API roles must be able to run it.
grant execute on function current_staff_role() to anon, authenticated, service_role;
-- Order and payment functions stay server-only (as set in migrations 1, 2 and 6).
revoke all on function place_order(jsonb) from public, anon, authenticated;
revoke all on function confirm_payment(uuid, text, int, int, int, uuid, text) from public, anon, authenticated;
revoke all on function refund_payment(uuid, uuid, text) from public, anon, authenticated;
grant execute on function place_order(jsonb) to service_role;
grant execute on function confirm_payment(uuid, text, int, int, int, uuid, text) to service_role;
grant execute on function refund_payment(uuid, uuid, text) to service_role;

-- Tables added by future migrations get the same privileges automatically.
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant select on tables to anon, authenticated;
