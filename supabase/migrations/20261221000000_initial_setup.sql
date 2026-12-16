-- ════════════════════════════════════════════════════════════════════════════
-- 8 · Self-service initial setup: exactly two primary Boss accounts
--
-- Additive and safe to re-run. Nothing is dropped; no existing row changes
-- except marking setup as already done where a Boss account exists.
-- Requires migrations 1–7.
--
--   1. employees.primary_admin_slot: 1 or 2 for the two Boss accounts created
--      by the initial setup. A unique index allows at most one account per
--      slot, so a third primary Boss can't exist even under simultaneous
--      requests. A primary Boss must stay an active ADMIN.
--   2. initial_setup: a single-row table the server uses to run the first-time
--      setup once. It holds only the SHA-256 hash of the one-time setup code
--      (never the code), a lock against simultaneous attempts, a failed-attempt
--      counter and the completion time. Browsers can't read or write it: RLS is
--      on with no policies and the API roles have no privileges.
-- ════════════════════════════════════════════════════════════════════════════

-- ───────────────────────────── 1. Primary Boss slots ────────────────────────
alter table employees add column if not exists primary_admin_slot smallint;
do $$ begin
  alter table employees add constraint employees_primary_admin_slot
    check (primary_admin_slot is null or (primary_admin_slot in (1, 2) and role = 'ADMIN' and active));
exception when duplicate_object then null; end $$;
create unique index if not exists employees_primary_admin_slot_key
  on employees (primary_admin_slot) where primary_admin_slot is not null;

-- ───────────────────────────── 2. Setup state ───────────────────────────────
create table if not exists initial_setup (
  id               smallint primary key default 1 check (id = 1),
  code_hash        text check (code_hash is null or code_hash ~ '^[0-9a-f]{64}$'),
  code_expires_at  timestamptz,
  failed_attempts  integer not null default 0 check (failed_attempts >= 0),
  locked_until     timestamptz,
  claimed_at       timestamptz,
  claim_id         uuid,
  completed_at     timestamptz,
  updated_at       timestamptz not null default now()
);
insert into initial_setup (id) values (1) on conflict (id) do nothing;

-- Installations that already have a Boss account were set up before this
-- migration (for example with `npm run seed:supabase`): close the setup there.
update initial_setup
   set completed_at = coalesce(completed_at, now()), code_hash = null, code_expires_at = null, updated_at = now()
 where id = 1 and completed_at is null
   and exists (select 1 from employees where role = 'ADMIN');

alter table initial_setup enable row level security;
revoke all on initial_setup from public, anon, authenticated;
grant all on initial_setup to service_role;
