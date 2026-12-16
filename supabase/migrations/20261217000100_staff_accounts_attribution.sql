-- El Mercadito — private staff accounts, login tracking, audit log and
-- employee sales attribution. Additive and safe to re-run; requires
-- 20261217000000_cashier_role.sql to have been applied first.

insert into roles (role, description) values
  ('CASHIER', 'Counter: confirms cash and card payments. No financial reports.')
on conflict (role) do nothing;

-- ───────────────────────────── Accounts ────────────────────────────────────
-- Staff sign in with their email or a username. Email becomes optional for
-- username-only accounts (their Supabase Auth login uses an internal address
-- that is never shown).
alter table employees alter column email drop not null;
alter table employees add column if not exists username text;
alter table employees add column if not exists created_by uuid references employees(id);
alter table employees add column if not exists last_login_at timestamptz;
alter table employees add column if not exists last_seen_at timestamptz;
alter table employees add column if not exists last_logout_at timestamptz;
alter table employees add column if not exists failed_login_count integer not null default 0;
alter table employees add column if not exists locked_until timestamptz;
-- Bumped to sign the employee out everywhere (deactivation, password reset, role change).
alter table employees add column if not exists session_version integer not null default 1;
alter table employees add column if not exists must_change_password boolean not null default false;
alter table employees add column if not exists password_changed_at timestamptz;
alter table employees add column if not exists reset_requested_at timestamptz;
alter table employees add column if not exists deactivated_at timestamptz;

create unique index if not exists employees_username_key on employees(username) where username is not null;
create unique index if not exists employees_email_lower_key on employees(lower(email)) where email is not null;
alter table employees drop constraint if exists employees_username_format;
alter table employees add constraint employees_username_format
  check (username is null or username ~ '^[a-z0-9][a-z0-9._-]{2,31}$');
alter table employees drop constraint if exists employees_login_identifier;
alter table employees add constraint employees_login_identifier
  check (email is not null or username is not null);

-- One-time links for private invitations and password resets. Only a SHA-256
-- of the token is stored; the link itself is shown once to the Boss.
create table if not exists account_tokens (
  id           uuid primary key default gen_random_uuid(),
  employee_id  uuid not null references employees(id) on delete cascade,
  kind         text not null check (kind in ('INVITE', 'RESET')),
  token_hash   text not null unique,
  expires_at   timestamptz not null,
  used_at      timestamptz,
  created_by   uuid references employees(id),
  created_at   timestamptz not null default now()
);
create index if not exists account_tokens_employee_idx on account_tokens(employee_id);

-- Account & sign-in audit trail (orders keep their own order_activity log).
create table if not exists staff_audit_log (
  id           uuid primary key default gen_random_uuid(),
  employee_id  uuid references employees(id) on delete set null,  -- whose account
  actor_id     uuid references employees(id) on delete set null,  -- who did it (null = system/anonymous)
  action       text not null,
  details      jsonb,
  created_at   timestamptz not null default now()
);
create index if not exists staff_audit_employee_idx on staff_audit_log(employee_id, created_at desc);
create index if not exists staff_audit_created_idx on staff_audit_log(created_at desc);

-- ───────────────────────────── Sales attribution ───────────────────────────
-- handled_by: the employee who owns the order for sales reporting — the first
-- person to accept any of its tickets (the Boss can change it). Preparation is
-- reported separately from order_items, payment confirmation from payments.
alter table orders add column if not exists handled_by uuid references employees(id);
alter table orders add column if not exists handled_at timestamptz;
create index if not exists orders_handled_by_idx on orders(handled_by);

update orders o set handled_by = first.accepted_by, handled_at = first.accepted_at
from (
  select distinct on (order_id) order_id, accepted_by, accepted_at
  from station_tickets
  where accepted_by is not null
  order by order_id, accepted_at
) first
where o.id = first.order_id and o.handled_by is null;

-- ───────────────────────────── Security ────────────────────────────────────
alter table account_tokens  enable row level security;
alter table staff_audit_log enable row level security;
-- account_tokens: no policies at all — server (service role) only.
drop policy if exists "audit: admin read" on staff_audit_log;
create policy "audit: admin read" on staff_audit_log for select to authenticated
  using (current_staff_role() = 'ADMIN');

-- Employees: the Boss reads everyone; other staff read only their own row.
drop policy if exists "employees: staff read" on employees;
drop policy if exists "employees: admin read" on employees;
drop policy if exists "employees: read self" on employees;
create policy "employees: admin read" on employees for select to authenticated
  using (current_staff_role() = 'ADMIN');
create policy "employees: read self" on employees for select to authenticated
  using (auth_user_id = auth.uid() and active);

-- Payments: Boss, the CASHIER role, or staff given the take-payments permission.
drop policy if exists "payments: admin or cashier read" on payments;
create policy "payments: admin or cashier read" on payments for select to authenticated
  using (current_staff_role() in ('ADMIN', 'CASHIER')
         or exists (select 1 from employees e where e.auth_user_id = auth.uid() and e.active and e.can_take_payments));

-- No insert/update/delete policies exist for anon or authenticated on any of
-- these tables: accounts are created and changed only by the server after it
-- has checked that the caller is an active ADMIN.
