-- El Mercadito — QR ordering & restaurant management schema
-- PostgreSQL / Supabase. Money is always integer cents (CAD).
--
-- Security model:
--   * All writes go through the Next.js server using the service-role key,
--     after server-side validation, price calculation and role checks.
--   * RLS is enabled on every table. Anonymous clients may read only the
--     public menu. Authenticated staff may read what their role needs (this is
--     what Supabase Realtime uses to filter change events). No table grants
--     insert/update/delete to anon or authenticated.

-- gen_random_uuid() is built into PostgreSQL 13+ (Supabase), no extension needed.

-- ───────────────────────────── Enums ───────────────────────────────────────
do $$ begin
  create type staff_role as enum ('ADMIN', 'KITCHEN', 'BARISTA');
exception when duplicate_object then null; end $$;
do $$ begin
  create type prep_station as enum ('KITCHEN', 'BARISTA');
exception when duplicate_object then null; end $$;
do $$ begin
  create type order_status as enum ('NEW', 'ACCEPTED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED');
exception when duplicate_object then null; end $$;
do $$ begin
  create type modifier_kind as enum ('size', 'milk', 'temperature', 'extra', 'choice');
exception when duplicate_object then null; end $$;

-- ───────────────────────────── Roles reference ─────────────────────────────
create table if not exists roles (
  role staff_role primary key,
  description text not null
);
insert into roles (role, description) values
  ('ADMIN',   'Full system access: staff, tables, products, prices, stations, all orders'),
  ('KITCHEN', 'Kitchen dashboard: accept, prepare, mark ready and complete food tickets'),
  ('BARISTA', 'Barista dashboard: accept, prepare, mark ready and complete drink tickets')
on conflict (role) do nothing;

-- ───────────────────────────── Staff ───────────────────────────────────────
create table if not exists employees (
  id            uuid primary key default gen_random_uuid(),
  auth_user_id  uuid unique references auth.users(id) on delete set null,
  full_name     text not null,
  email         text not null unique,
  role          staff_role not null references roles(role),
  can_reassign  boolean not null default false,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists employee_shifts (
  id           uuid primary key default gen_random_uuid(),
  employee_id  uuid not null references employees(id) on delete restrict,
  station      prep_station,
  started_at   timestamptz not null default now(),
  ended_at     timestamptz,
  created_at   timestamptz not null default now()
);
create unique index if not exists one_open_shift_per_employee
  on employee_shifts(employee_id) where ended_at is null;

-- ───────────────────────────── Tables (dining) ─────────────────────────────
create table if not exists dining_tables (
  id           uuid primary key default gen_random_uuid(),
  number       integer not null unique,          -- never reused
  name         text not null,
  code         text not null unique,             -- permanent QR id
  active       boolean not null default true,
  archived_at  timestamptz,                      -- soft delete, history kept
  created_at   timestamptz not null default now()
);

-- ───────────────────────────── Menu ────────────────────────────────────────
create table if not exists categories (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique,
  name_en      text not null,
  name_es      text not null,
  subtitle_en  text,
  subtitle_es  text,
  sort         integer not null default 0,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists products (
  id              uuid primary key default gen_random_uuid(),
  category_id     uuid not null references categories(id) on delete restrict,
  name_en         text not null,
  name_es         text not null,
  description_en  text,
  description_es  text,
  price_cents     integer not null check (price_cents >= 0),
  image_url       text,
  station         prep_station not null,
  available       boolean not null default true,
  popular         boolean not null default false,
  sort            integer not null default 0,
  archived_at     timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists products_category_idx on products(category_id);

create table if not exists modifier_groups (
  id          uuid primary key default gen_random_uuid(),
  name_en     text not null,
  name_es     text not null,
  kind        modifier_kind not null default 'choice',
  min_select  integer not null default 0 check (min_select >= 0),
  max_select  integer not null default 1 check (max_select >= 1),
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  check (min_select <= max_select)
);

create table if not exists modifier_options (
  id                 uuid primary key default gen_random_uuid(),
  group_id           uuid not null references modifier_groups(id) on delete restrict,
  name_en            text not null,
  name_es            text not null,
  price_delta_cents  integer not null default 0 check (price_delta_cents >= 0),
  is_default         boolean not null default false,
  available          boolean not null default true,
  sort               integer not null default 0,
  created_at         timestamptz not null default now()
);

create table if not exists product_modifier_groups (
  product_id  uuid not null references products(id) on delete cascade,
  group_id    uuid not null references modifier_groups(id) on delete cascade,
  sort        integer not null default 0,
  primary key (product_id, group_id)
);

-- ───────────────────────────── Orders ──────────────────────────────────────
create sequence if not exists order_number_seq start 101;

create table if not exists orders (
  id                 uuid primary key default gen_random_uuid(),
  order_number       integer not null unique default nextval('order_number_seq'),
  table_id           uuid not null references dining_tables(id) on delete restrict,
  table_name         text not null,                       -- snapshot
  status             order_status not null default 'NEW',
  customer_name      text,
  notes              text,
  language           text not null default 'en' check (language in ('en','es')),
  subtotal_cents     integer not null check (subtotal_cents >= 0),
  tax_cents          integer not null check (tax_cents >= 0),
  total_cents        integer not null check (total_cents = subtotal_cents + tax_cents),
  payment_method     text not null default 'PAY_AT_COUNTER',
  public_token       text not null,
  client_request_id  uuid not null unique,                -- duplicate-order guard
  created_at         timestamptz not null default now(),
  ready_at           timestamptz,
  completed_at       timestamptz,
  cancelled_at       timestamptz,
  cancelled_by       uuid references employees(id)
);
create index if not exists orders_created_idx on orders(created_at desc);
create index if not exists orders_table_idx on orders(table_id);
create index if not exists orders_status_idx on orders(status);

create table if not exists station_tickets (
  id                    uuid primary key default gen_random_uuid(),
  order_id              uuid not null references orders(id) on delete restrict,
  order_number          integer not null,
  table_name            text not null,
  station               prep_station not null,
  status                order_status not null default 'NEW',
  assigned_employee_id  uuid references employees(id),
  accepted_by           uuid references employees(id),
  accepted_at           timestamptz,
  started_by            uuid references employees(id),
  started_at            timestamptz,
  ready_at              timestamptz,
  completed_by          uuid references employees(id),
  completed_at          timestamptz,
  created_at            timestamptz not null default now(),
  unique (order_id, station)
);
create index if not exists tickets_station_status_idx on station_tickets(station, status);

create table if not exists order_items (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references orders(id) on delete restrict,
  ticket_id         uuid not null references station_tickets(id) on delete restrict,
  product_id        uuid not null references products(id) on delete restrict,
  station           prep_station not null,
  name_en           text not null,                 -- snapshot
  name_es           text not null,
  quantity          integer not null check (quantity between 1 and 20),
  unit_price_cents  integer not null check (unit_price_cents >= 0),
  line_total_cents  integer not null check (line_total_cents = unit_price_cents * quantity),
  modifiers         jsonb not null default '[]'::jsonb,  -- snapshot of chosen options
  notes             text,
  status            order_status not null default 'NEW',
  accepted_by       uuid references employees(id),
  accepted_at       timestamptz,
  prepared_by       uuid references employees(id),
  started_at        timestamptz,
  ready_by          uuid references employees(id),
  ready_at          timestamptz,
  completed_by      uuid references employees(id),
  completed_at      timestamptz,
  created_at        timestamptz not null default now()
);
create index if not exists items_ticket_idx on order_items(ticket_id);
create index if not exists items_order_idx on order_items(order_id);

create table if not exists order_activity (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references orders(id) on delete restrict,
  ticket_id    uuid references station_tickets(id),
  item_id      uuid references order_items(id),
  employee_id  uuid references employees(id),
  action       text not null,
  from_status  order_status,
  to_status    order_status,
  details      text,
  created_at   timestamptz not null default now()
);
create index if not exists activity_order_idx on order_activity(order_id, created_at);
create index if not exists activity_employee_idx on order_activity(employee_id, created_at desc);

-- Employee assignments are recorded on station_tickets.assigned_employee_id
-- and, historically, as TICKET_ACCEPTED / TICKET_REASSIGNED activity rows.
create or replace view employee_assignments as
  select t.id as ticket_id, t.order_id, t.order_number, t.table_name, t.station,
         t.status, t.assigned_employee_id as employee_id, t.accepted_at, t.completed_at
  from station_tickets t where t.assigned_employee_id is not null;

-- ───────────────────────────── Helpers ─────────────────────────────────────
create or replace function current_staff_role() returns staff_role
language sql stable security definer set search_path = public as $$
  select role from employees where auth_user_id = auth.uid() and active limit 1
$$;

-- Atomic order placement. Called only by the server (service role) with
-- prices already computed and validated there.
create or replace function place_order(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o        orders;
  existing orders;
  st       text;
  tid      uuid;
  it       jsonb;
  n_items  int;
begin
  select * into existing from orders
   where client_request_id = (payload->'order'->>'client_request_id')::uuid;
  if found then
    return jsonb_build_object('order', to_jsonb(existing), 'duplicate', true);
  end if;

  insert into orders (table_id, table_name, customer_name, notes, language,
                      subtotal_cents, tax_cents, total_cents, public_token, client_request_id)
  values ((payload->'order'->>'table_id')::uuid,
          payload->'order'->>'table_name',
          nullif(payload->'order'->>'customer_name', ''),
          nullif(payload->'order'->>'notes', ''),
          coalesce(payload->'order'->>'language', 'en'),
          (payload->'order'->>'subtotal_cents')::int,
          (payload->'order'->>'tax_cents')::int,
          (payload->'order'->>'total_cents')::int,
          payload->'order'->>'public_token',
          (payload->'order'->>'client_request_id')::uuid)
  returning * into o;

  for st in select distinct value->>'station' from jsonb_array_elements(payload->'items') loop
    insert into station_tickets (order_id, order_number, table_name, station)
    values (o.id, o.order_number, o.table_name, st::prep_station);
  end loop;

  n_items := 0;
  for it in select value from jsonb_array_elements(payload->'items') loop
    select id into tid from station_tickets where order_id = o.id and station = (it->>'station')::prep_station;
    insert into order_items (order_id, ticket_id, product_id, station, name_en, name_es, quantity,
                             unit_price_cents, line_total_cents, modifiers, notes)
    values (o.id, tid, (it->>'product_id')::uuid, (it->>'station')::prep_station,
            it->>'name_en', it->>'name_es', (it->>'quantity')::int,
            (it->>'unit_price_cents')::int, (it->>'line_total_cents')::int,
            coalesce(it->'modifiers', '[]'::jsonb), nullif(it->>'notes', ''));
    n_items := n_items + 1;
  end loop;

  insert into order_activity (order_id, action, to_status, details)
  values (o.id, 'ORDER_PLACED', 'NEW', n_items || ' line(s)');

  return jsonb_build_object('order', to_jsonb(o), 'duplicate', false);
exception when unique_violation then
  -- Two identical submissions raced: return the one that won.
  select * into existing from orders
   where client_request_id = (payload->'order'->>'client_request_id')::uuid;
  return jsonb_build_object('order', to_jsonb(existing), 'duplicate', true);
end $$;

revoke all on function place_order(jsonb) from public, anon, authenticated;
grant execute on function place_order(jsonb) to service_role;

-- ───────────────────────────── Row Level Security ──────────────────────────
alter table roles                    enable row level security;
alter table employees                enable row level security;
alter table employee_shifts          enable row level security;
alter table dining_tables            enable row level security;
alter table categories               enable row level security;
alter table products                 enable row level security;
alter table modifier_groups          enable row level security;
alter table modifier_options         enable row level security;
alter table product_modifier_groups  enable row level security;
alter table orders                   enable row level security;
alter table station_tickets          enable row level security;
alter table order_items              enable row level security;
alter table order_activity           enable row level security;

-- Public menu (read only)
create policy "menu: public read categories" on categories for select using (active);
create policy "menu: public read products" on products for select using (archived_at is null);
create policy "menu: public read groups" on modifier_groups for select using (true);
create policy "menu: public read options" on modifier_options for select using (true);
create policy "menu: public read links" on product_modifier_groups for select using (true);
create policy "roles: staff read" on roles for select to authenticated using (current_staff_role() is not null);

-- Staff
create policy "employees: staff read" on employees for select to authenticated
  using (current_staff_role() is not null);
create policy "shifts: admin or own" on employee_shifts for select to authenticated
  using (current_staff_role() = 'ADMIN'
         or employee_id in (select id from employees where auth_user_id = auth.uid()));
create policy "tables: staff read" on dining_tables for select to authenticated
  using (current_staff_role() is not null);

-- Orders: any active staff sees orders; station data is filtered by role.
create policy "orders: staff read" on orders for select to authenticated
  using (current_staff_role() is not null);
create policy "tickets: own station or admin" on station_tickets for select to authenticated
  using (current_staff_role() = 'ADMIN' or station::text = current_staff_role()::text);
create policy "items: own station or admin" on order_items for select to authenticated
  using (current_staff_role() = 'ADMIN' or station::text = current_staff_role()::text);
create policy "activity: admin read" on order_activity for select to authenticated
  using (current_staff_role() = 'ADMIN');

-- No insert/update/delete policies: anon and authenticated cannot write.

-- ───────────────────────────── Realtime ────────────────────────────────────
do $$ begin
  alter publication supabase_realtime add table orders, station_tickets, order_items, employee_shifts, dining_tables, products;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- ───────────────────────────── Storage ─────────────────────────────────────
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do nothing;
