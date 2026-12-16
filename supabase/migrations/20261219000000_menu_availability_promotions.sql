-- ════════════════════════════════════════════════════════════════════════════
-- 6 · Menu options, station product management, Promotions & Specials
--
-- Additive and safe to re-run. Nothing is dropped; order, payment and menu
-- history are untouched. Requires migrations 1–5.
--
--   1. Staff permissions: can_manage_products (default on for station staff),
--      can_manage_promotions (default off; the Boss grants it).
--   2. Products remember who created / last changed them.
--   3. Optional groups can print a "none" line on tickets ("No protein").
--   4. Each product can leave out some of a group's options (per-drink milks).
--   5. promotions + promotion_products, with RLS (public sees only live ones).
--   6. order_items keep the promotion they were sold under (id + snapshot).
--   7. place_order v3 stores that snapshot.
--   8. Realtime for the new and option tables; promotion-flyers bucket.
--   9. Menu data: optional protein, potatoes/yogurt, regular/decaf, 4 milks.
-- ════════════════════════════════════════════════════════════════════════════

-- ───────────────────────────── 1. Permissions ───────────────────────────────
alter table employees add column if not exists can_manage_products boolean not null default true;
alter table employees add column if not exists can_manage_promotions boolean not null default false;

-- ───────────────────────────── 2. Product authorship ────────────────────────
alter table products add column if not exists created_by uuid references employees(id) on delete set null;
alter table products add column if not exists updated_by uuid references employees(id) on delete set null;

-- ───────────────────────────── 3. "None" ticket line ────────────────────────
alter table modifier_groups add column if not exists none_label_en text;
alter table modifier_groups add column if not exists none_label_es text;
do $$ begin
  alter table modifier_groups add constraint modifier_groups_none_label_len
    check (coalesce(length(none_label_en), 0) <= 60 and coalesce(length(none_label_es), 0) <= 60);
exception when duplicate_object then null; end $$;

-- ───────────────────────────── 4. Per-product options ───────────────────────
alter table product_modifier_groups add column if not exists excluded_option_ids uuid[] not null default '{}';

-- ───────────────────────────── 5. Promotions ────────────────────────────────
create table if not exists promotions (
  id              uuid primary key default gen_random_uuid(),
  internal_name   text not null check (length(internal_name) between 1 and 80),
  title_en        text not null check (length(title_en) between 1 and 80),
  title_es        text not null check (length(title_es) between 1 and 80),
  description_en  text check (length(description_en) <= 400),
  description_es  text check (length(description_es) <= 400),
  image_url       text,
  image_wide_url  text,
  -- PRICE: bundle price in cents · PERCENT: 1–100 · AMOUNT: cents off · NONE: featured, no discount
  pricing         text not null default 'NONE' check (pricing in ('PRICE', 'PERCENT', 'AMOUNT', 'NONE')),
  pricing_value   integer not null default 0 check (pricing_value >= 0),
  starts_at       timestamptz,
  ends_at         timestamptz,
  active          boolean not null default false,
  auto_popup      boolean not null default false,
  priority        integer not null default 0 check (priority between 0 and 1000),
  cta_en          text check (length(cta_en) <= 24),
  cta_es          text check (length(cta_es) <= 24),
  station         prep_station,
  created_by      uuid references employees(id) on delete set null,
  updated_by      uuid references employees(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  archived_at     timestamptz,
  constraint promotions_percent check (pricing <> 'PERCENT' or pricing_value between 1 and 100),
  constraint promotions_dates check (ends_at is null or starts_at is null or ends_at > starts_at)
);
create index if not exists promotions_live_idx on promotions (active, starts_at, ends_at) where archived_at is null;

create table if not exists promotion_products (
  id                 uuid primary key default gen_random_uuid(),
  promotion_id       uuid not null references promotions(id) on delete cascade,
  product_id         uuid not null references products(id) on delete restrict,
  sort               integer not null default 0,
  excluded_group_ids uuid[] not null default '{}'
);
create index if not exists promotion_products_promo_idx on promotion_products (promotion_id, sort);
create index if not exists promotion_products_product_idx on promotion_products (product_id);

alter table promotions enable row level security;
alter table promotion_products enable row level security;

-- Customers (anon) read only promotions that are live right now; staff read
-- all. Nobody but the server (service role) writes: no insert/update/delete
-- policies exist, so prices and discounts can't be changed from a browser.
drop policy if exists "promotions: public read live" on promotions;
create policy "promotions: public read live" on promotions for select
  using (archived_at is null and active
         and (starts_at is null or starts_at <= now())
         and (ends_at is null or ends_at > now()));
drop policy if exists "promotions: staff read" on promotions;
create policy "promotions: staff read" on promotions for select to authenticated
  using (current_staff_role() is not null);
drop policy if exists "promotion products: read with promotion" on promotion_products;
create policy "promotion products: read with promotion" on promotion_products for select
  using (exists (select 1 from promotions p where p.id = promotion_id));

-- ───────────────────────────── 6. Order item snapshot ───────────────────────
alter table order_items add column if not exists promotion_id uuid references promotions(id) on delete restrict;
alter table order_items add column if not exists promotion jsonb;
create index if not exists order_items_promotion_idx on order_items (promotion_id) where promotion_id is not null;

-- ───────────────────────────── 7. place_order v3 ────────────────────────────
-- Same as v2 plus promotion_id / promotion on each item. Prices are computed
-- by the server before this call; this function only stores them atomically.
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
                             unit_price_cents, line_total_cents, modifiers, extras, notes,
                             promotion_id, promotion)
    values (o.id, tid, nullif(it->>'product_id', '')::uuid, nullif(it->>'extra_id', '')::uuid,
            (it->>'station')::prep_station, it->>'name_en', it->>'name_es', (it->>'quantity')::int,
            (it->>'unit_price_cents')::int, (it->>'line_total_cents')::int,
            coalesce(it->'modifiers', '[]'::jsonb), coalesce(it->'extras', '[]'::jsonb),
            nullif(it->>'notes', ''),
            nullif(it->>'promotion_id', '')::uuid,
            case when jsonb_typeof(it->'promotion') = 'object' then it->'promotion' else null end);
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

-- ───────────────────────────── 8. Realtime & storage ────────────────────────
-- One table per statement so an already-published table doesn't skip the rest.
do $$ begin alter publication supabase_realtime add table promotions;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin alter publication supabase_realtime add table promotion_products;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin alter publication supabase_realtime add table modifier_groups;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin alter publication supabase_realtime add table product_modifier_groups;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin alter publication supabase_realtime add table extra_links;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- Flyers: public read (they're shown to customers), JPG/PNG/WebP up to 6 MB.
-- Uploads only through the server (service role), which also checks the bytes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('promotion-flyers', 'promotion-flyers', true, 6291456, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 6291456,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

insert into app_settings (key, value) values ('promo_popup', '{"mode": "once_per_session", "sequence": false}'::jsonb)
on conflict (key) do nothing;

-- ───────────────────────────── 9. Menu options ──────────────────────────────
-- Matched by name, so re-running never duplicates. Only for an already-seeded
-- menu; on a new database `npm run seed:supabase` creates the same data.
-- New options start at $0.00 (oat milk keeps its published +$0.50); the Boss
-- sets surcharges in Admin → Menu & products.
do $$
declare
  g_meat uuid; g_milk uuid; g_side uuid; g_coffee uuid; p record;
begin
  if not exists (select 1 from products where name_en = 'The Canuck') then
    return;
  end if;

  -- Protein: optional (nothing is added unless chosen); tickets say "No protein".
  select id into g_meat from modifier_groups where name_en in ('Protein', 'Meat', 'Bacon or sausage')
    order by (name_en = 'Protein') desc, (name_en = 'Meat') desc limit 1;
  if g_meat is not null then
    update modifier_groups set name_en = 'Protein', name_es = 'Proteína', min_select = 0, max_select = 1,
      none_label_en = 'No protein', none_label_es = 'Sin proteína' where id = g_meat;
    update modifier_options set sort = 0 where group_id = g_meat and name_en = 'Bacon';
    update modifier_options set sort = 1 where group_id = g_meat and name_en = 'Sausage';
    update modifier_options set sort = 2 where group_id = g_meat and name_en like 'Both%';
  end if;

  -- Milk: 3.25% (default), oat, almond, soy.
  select id into g_milk from modifier_groups where name_en = 'Milk' and kind = 'milk' limit 1;
  if g_milk is not null then
    update modifier_options set name_en = '3.25% Milk', name_es = 'Leche 3.25%', sort = 0
      where group_id = g_milk and name_en in ('Regular milk', '3.25% Milk');
    update modifier_options set name_en = 'Oat Milk', sort = 1 where group_id = g_milk and name_en in ('Oat milk', 'Oat Milk');
    if not exists (select 1 from modifier_options where group_id = g_milk and name_en = 'Almond Milk') then
      insert into modifier_options (group_id, name_en, name_es, sort) values (g_milk, 'Almond Milk', 'Leche de almendra', 2);
    end if;
    if not exists (select 1 from modifier_options where group_id = g_milk and name_en = 'Soy Milk') then
      insert into modifier_options (group_id, name_en, name_es, sort) values (g_milk, 'Soy Milk', 'Leche de soya', 3);
    end if;
  end if;

  -- Side: potatoes or yogurt — a substitution, exactly one (potatoes pre-selected).
  select id into g_side from modifier_groups where name_en = 'Side' limit 1;
  if g_side is null then
    insert into modifier_groups (name_en, name_es, kind, min_select, max_select, sort)
      values ('Side', 'Acompañante', 'choice', 1, 1, 40) returning id into g_side;
    insert into modifier_options (group_id, name_en, name_es, is_default, sort) values
      (g_side, 'Potatoes (home fries)', 'Papas caseras', true, 0),
      (g_side, 'Yogurt instead of potatoes', 'Yogur en lugar de papas', false, 1);
  end if;

  -- Coffee: regular or decaf (regular pre-selected).
  select id into g_coffee from modifier_groups where name_en = 'Coffee' limit 1;
  if g_coffee is null then
    insert into modifier_groups (name_en, name_es, kind, min_select, max_select, sort)
      values ('Coffee', 'Café', 'choice', 1, 1, 5) returning id into g_coffee;
    insert into modifier_options (group_id, name_en, name_es, is_default, sort) values
      (g_coffee, 'Regular (caffeinated)', 'Café regular (con cafeína)', true, 0),
      (g_coffee, 'Decaf (decaffeinated)', 'Descafeinado', false, 1);
  end if;

  -- Potatoes come with The Canuck and the French Omelette (per the menu text).
  for p in select id from products where name_en in ('The Canuck', 'French Omelette') loop
    insert into product_modifier_groups (product_id, group_id, sort) values (p.id, g_side, 4)
      on conflict (product_id, group_id) do nothing;
  end loop;
  -- Regular / decaf on the espresso-based coffees.
  for p in select id from products where name_en in
    ('Espresso', 'Canadiano', 'Cappuccino', 'Latte', 'Flat White', 'Macchiato', 'Cortado', 'Mocha', 'Frappe')
  loop
    insert into product_modifier_groups (product_id, group_id, sort) values (p.id, g_coffee, -1)
      on conflict (product_id, group_id) do nothing;
  end loop;
end $$;
