-- El Mercadito — upgrade 2: payments (cash/card, tips, cash rounding),
-- extras & add-ons, editable settings, cashier permission, menu corrections.
--
-- Backward compatible: every new column has a default or is nullable, so
-- existing orders, items and employees keep working unchanged. Existing
-- orders become payment_status = 'PENDING' with no tip and no rounding.

-- ───────────────────────────── Settings ────────────────────────────────────
create table if not exists app_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references employees(id)
);
insert into app_settings (key, value) values
  ('tax_rate_bps', '1300'::jsonb),          -- Ontario HST 13%
  ('tax_label', '"HST"'::jsonb)
on conflict (key) do nothing;

-- ───────────────────────────── Staff permission ────────────────────────────
alter table employees add column if not exists can_take_payments boolean not null default false;

-- ───────────────────────────── Extras & add-ons ────────────────────────────
create table if not exists extras (
  id                 uuid primary key default gen_random_uuid(),
  name_en            text not null,
  name_es            text not null,
  description_en     text,
  description_es     text,
  quantity_included  integer not null default 1 check (quantity_included between 1 and 100),
  unit_en            text,                      -- e.g. "arepas"
  unit_es            text,
  price_cents        integer not null check (price_cents >= 0),
  image_url          text,
  station            prep_station not null default 'KITCHEN',
  available          boolean not null default true,
  sold_standalone    boolean not null default true,
  sort               integer not null default 0,
  archived_at        timestamptz,
  created_at         timestamptz not null default now()
);

create table if not exists extra_links (
  id           uuid primary key default gen_random_uuid(),
  extra_id     uuid not null references extras(id) on delete cascade,
  product_id   uuid references products(id) on delete cascade,
  category_id  uuid references categories(id) on delete cascade,
  check ((product_id is null) <> (category_id is null))
);
create unique index if not exists extra_links_unique
  on extra_links(extra_id, coalesce(product_id, category_id));

-- ───────────────────────────── Orders: payment fields ──────────────────────
alter table orders add column if not exists payment_method_selected text check (payment_method_selected in ('CASH','CARD'));
alter table orders add column if not exists payment_status text not null default 'PENDING'
  check (payment_status in ('PENDING','PAID','REFUNDED','CANCELLED'));
alter table orders add column if not exists tax_rate_bps integer not null default 1300 check (tax_rate_bps between 0 and 5000);
alter table orders add column if not exists tip_percent integer check (tip_percent between 0 and 100);
alter table orders add column if not exists tip_cents integer not null default 0 check (tip_cents >= 0);
alter table orders add column if not exists rounding_cents integer not null default 0 check (rounding_cents between -2 and 2);
alter table orders add column if not exists paid_method text check (paid_method in ('CASH','CARD'));
alter table orders add column if not exists paid_amount_cents integer check (paid_amount_cents >= 0);
alter table orders add column if not exists paid_at timestamptz;
alter table orders add column if not exists paid_by uuid references employees(id);
alter table orders add column if not exists refunded_at timestamptz;
alter table orders add column if not exists refunded_by uuid references employees(id);
alter table orders add column if not exists refund_reason text;

-- Total now includes tip and cash rounding. (Old rows: tip = rounding = 0.)
-- The original check (total = subtotal + tax) spans several columns, so Postgres
-- named it "orders_check" rather than "orders_total_cents_check". Drop whichever
-- old total check exists, found by its definition.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.orders'::regclass and contype = 'c'
      and conname <> 'orders_total_breakdown_check'
      and pg_get_constraintdef(oid) ~ 'total_cents = \(?subtotal_cents \+ tax_cents\)?\)*$'
  loop
    execute format('alter table orders drop constraint %I', c.conname);
  end loop;
end $$;
alter table orders drop constraint if exists orders_total_cents_check;
alter table orders drop constraint if exists orders_total_breakdown_check;
alter table orders add constraint orders_total_breakdown_check
  check (total_cents = subtotal_cents + tax_cents + tip_cents + rounding_cents);
create index if not exists orders_payment_status_idx on orders(payment_status);
create index if not exists orders_paid_at_idx on orders(paid_at);

-- ───────────────────────────── Order items: extras ─────────────────────────
alter table order_items alter column product_id drop not null;
alter table order_items add column if not exists extra_id uuid references extras(id) on delete restrict;
alter table order_items add column if not exists extras jsonb not null default '[]'::jsonb; -- snapshot of attached extras
alter table order_items drop constraint if exists order_items_product_or_extra;
alter table order_items add constraint order_items_product_or_extra
  check (product_id is not null or extra_id is not null);

-- ───────────────────────────── Payments ledger (auditable) ─────────────────
-- One row per money movement. Confirmed revenue is computed from this table.
create table if not exists payments (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references orders(id) on delete restrict,
  kind            text not null check (kind in ('PAYMENT','REFUND')),
  method          text not null check (method in ('CASH','CARD')),
  amount_cents    integer not null check (amount_cents >= 0),   -- total moved (incl. tax, tip, rounding)
  subtotal_cents  integer not null default 0,
  tax_cents       integer not null default 0,
  tip_cents       integer not null default 0,
  rounding_cents  integer not null default 0,
  recorded_by     uuid not null references employees(id),
  note            text,
  created_at      timestamptz not null default now(),
  check (amount_cents = subtotal_cents + tax_cents + tip_cents + rounding_cents)
);
create index if not exists payments_created_idx on payments(created_at);
create index if not exists payments_order_idx on payments(order_id);
-- At most one payment and one refund per order: no double counting.
create unique index if not exists payments_one_per_kind on payments(order_id, kind);

-- ───────────────────────────── place_order v2 ──────────────────────────────
create or replace function place_order(payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o        orders;
  existing orders;
  st       text;
  tid      uuid;
  it       jsonb;
  n_items  int;
  po       jsonb := payload->'order';
begin
  select * into existing from orders where client_request_id = (po->>'client_request_id')::uuid;
  if found then
    return jsonb_build_object('order', to_jsonb(existing), 'duplicate', true);
  end if;

  insert into orders (table_id, table_name, customer_name, notes, language,
                      subtotal_cents, tax_cents, tip_cents, tip_percent, rounding_cents, total_cents,
                      tax_rate_bps, payment_method_selected, public_token, client_request_id)
  values ((po->>'table_id')::uuid, po->>'table_name',
          nullif(po->>'customer_name', ''), nullif(po->>'notes', ''),
          coalesce(po->>'language', 'en'),
          (po->>'subtotal_cents')::int, (po->>'tax_cents')::int,
          coalesce((po->>'tip_cents')::int, 0), (po->>'tip_percent')::int,
          coalesce((po->>'rounding_cents')::int, 0), (po->>'total_cents')::int,
          coalesce((po->>'tax_rate_bps')::int, 1300),
          po->>'payment_method_selected',
          po->>'public_token', (po->>'client_request_id')::uuid)
  returning * into o;

  for st in select distinct value->>'station' from jsonb_array_elements(payload->'items') loop
    insert into station_tickets (order_id, order_number, table_name, station)
    values (o.id, o.order_number, o.table_name, st::prep_station);
  end loop;

  n_items := 0;
  for it in select value from jsonb_array_elements(payload->'items') loop
    select id into tid from station_tickets where order_id = o.id and station = (it->>'station')::prep_station;
    insert into order_items (order_id, ticket_id, product_id, extra_id, station, name_en, name_es, quantity,
                             unit_price_cents, line_total_cents, modifiers, extras, notes)
    values (o.id, tid, nullif(it->>'product_id', '')::uuid, nullif(it->>'extra_id', '')::uuid,
            (it->>'station')::prep_station, it->>'name_en', it->>'name_es', (it->>'quantity')::int,
            (it->>'unit_price_cents')::int, (it->>'line_total_cents')::int,
            coalesce(it->'modifiers', '[]'::jsonb), coalesce(it->'extras', '[]'::jsonb),
            nullif(it->>'notes', ''));
    n_items := n_items + 1;
  end loop;

  insert into order_activity (order_id, action, to_status, details)
  values (o.id, 'ORDER_PLACED', 'NEW', n_items || ' line(s) · pay ' || coalesce(o.payment_method_selected, '?'));

  return jsonb_build_object('order', to_jsonb(o), 'duplicate', false);
exception when unique_violation then
  select * into existing from orders where client_request_id = (po->>'client_request_id')::uuid;
  return jsonb_build_object('order', to_jsonb(existing), 'duplicate', true);
end $$;
revoke all on function place_order(jsonb) from public, anon, authenticated;
grant execute on function place_order(jsonb) to service_role;

-- Payment confirmation: one transaction updates the order and writes the
-- ledger row; the WHERE clause makes double confirmation impossible.
create or replace function confirm_payment(p_order uuid, p_method text, p_tip int, p_rounding int,
                                           p_total int, p_employee uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  update orders set payment_status = 'PAID', paid_method = p_method, tip_cents = p_tip,
         rounding_cents = p_rounding, total_cents = p_total, paid_amount_cents = p_total,
         tip_percent = case when p_method = 'CASH' then null else tip_percent end,
         paid_at = now(), paid_by = p_employee
   where id = p_order and payment_status = 'PENDING' and status <> 'CANCELLED'
  returning * into o;
  if not found then raise exception 'NOT_PENDING'; end if;
  insert into payments (order_id, kind, method, amount_cents, subtotal_cents, tax_cents, tip_cents, rounding_cents, recorded_by, note)
  values (o.id, 'PAYMENT', p_method, o.total_cents, o.subtotal_cents, o.tax_cents, o.tip_cents, o.rounding_cents, p_employee, p_note);
  insert into order_activity (order_id, employee_id, action, details)
  values (o.id, p_employee, 'PAYMENT_CONFIRMED', p_method || ' ' || o.total_cents || '¢');
  return to_jsonb(o);
end $$;

create or replace function refund_payment(p_order uuid, p_employee uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  update orders set payment_status = 'REFUNDED', refunded_at = now(), refunded_by = p_employee, refund_reason = p_reason
   where id = p_order and payment_status = 'PAID'
  returning * into o;
  if not found then raise exception 'NOT_PAID'; end if;
  insert into payments (order_id, kind, method, amount_cents, subtotal_cents, tax_cents, tip_cents, rounding_cents, recorded_by, note)
  values (o.id, 'REFUND', o.paid_method, o.total_cents, o.subtotal_cents, o.tax_cents, o.tip_cents, o.rounding_cents, p_employee, p_reason);
  insert into order_activity (order_id, employee_id, action, details)
  values (o.id, p_employee, 'PAYMENT_REFUNDED', coalesce(p_reason, ''));
  return to_jsonb(o);
end $$;
revoke all on function confirm_payment(uuid, text, int, int, int, uuid, text) from public, anon, authenticated;
revoke all on function refund_payment(uuid, uuid, text) from public, anon, authenticated;
grant execute on function confirm_payment(uuid, text, int, int, int, uuid, text) to service_role;
grant execute on function refund_payment(uuid, uuid, text) to service_role;

-- ───────────────────────────── RLS for new tables ──────────────────────────
alter table app_settings enable row level security;
alter table extras       enable row level security;
alter table extra_links  enable row level security;
alter table payments     enable row level security;

drop policy if exists "settings: public read" on app_settings;
create policy "settings: public read" on app_settings for select using (true);
drop policy if exists "extras: public read" on extras;
create policy "extras: public read" on extras for select using (archived_at is null);
drop policy if exists "extra links: public read" on extra_links;
create policy "extra links: public read" on extra_links for select using (true);
drop policy if exists "payments: admin or cashier read" on payments;
create policy "payments: admin or cashier read" on payments for select to authenticated
  using (current_staff_role() = 'ADMIN'
         or exists (select 1 from employees e where e.auth_user_id = auth.uid() and e.active and e.can_take_payments));

do $$ begin
  alter publication supabase_realtime add table extras, payments, app_settings, categories, modifier_options;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- ───────────────────────────── Menu corrections ────────────────────────────
update products set name_en = 'Smashed Avocado', name_es = 'Smashed Avocado'
 where name_en = 'Smashed Avo';
update products set name_en = 'Shakshouka', name_es = 'Shakshouka'
 where name_en = 'Shakshuka';
-- Removed from the active menu; the row stays so past orders keep their link.
update products set archived_at = now(), available = false
 where name_en = 'Burrito Bowl' and archived_at is null;

-- ───────────────────────────── Initial extras ──────────────────────────────
-- Seeded once, for databases that already have the menu (upgrades). Fresh
-- projects get them from `npm run seed:supabase`. Editable in Admin → Extras.
do $$
declare a uuid; t uuid;
begin
  if exists (select 1 from extras) or not exists (select 1 from categories) then return; end if;
  insert into extras (name_en, name_es, description_en, description_es, quantity_included, unit_en, unit_es, price_cents, station, sort)
  values ('Arepas', 'Arepas', '1 order = 2 arepas', '1 orden = 2 arepas', 2, 'arepas', 'arepas', 1000, 'KITCHEN', 0)
  returning id into a;
  insert into extras (name_en, name_es, description_en, description_es, quantity_included, unit_en, unit_es, price_cents, station, sort)
  values ('Tortillas', 'Tortillas', '1 order = 3 tortillas', '1 orden = 3 tortillas', 3, 'tortillas', 'tortillas', 300, 'KITCHEN', 1)
  returning id into t;
  insert into extra_links (extra_id, category_id) select a, id from categories where slug in ('brunch', 'lunch');
  insert into extra_links (extra_id, product_id)
    select t, id from products where name_en in ('Huevos Rancheros', 'Carne Asada', 'Pechuga Asada');
end $$;
