-- ════════════════════════════════════════════════════════════════════════════
-- 11 · Daily order numbers, table settlements, staff push, coffee options
--
-- Additive and safe to re-run. No order, payment, product, employee, QR code,
-- tracking reference, promotion, attendance or audit row is deleted.
--
--  1. Daily order numbers: the number customers see restarts at #101 every
--     business day (America/Toronto). `orders.business_date` is stored, filled
--     for existing orders from their creation time, and a per-day counter row
--     hands out numbers inside place_order's transaction (row lock → no
--     duplicates under concurrency). Existing numbers are never changed; the
--     uniqueness rule becomes (business_date, order_number). Primary keys stay.
--  2. Table settlements: several selected orders paid together at the counter.
--     Each order still gets its own payment row (its own totals and tax); the
--     settlement row groups them, records the money received and is
--     idempotent (client_request_id). Cash rounding is applied once to the
--     combined amount and allocated to one of the orders.
--  3. Staff push subscriptions (server only): Barista / Kitchen / Boss devices.
--  4. Modifier options can be archived and reactivated (archived_at).
--  5. employees.can_edit_prices: price changes by station staff need the Boss.
--  6. Coffee options (only once, and only on a database that has the menu):
--     optional coffee flavours, Regular Milk (no charge) with +$0.50 on every
--     other milk, option order Temperature → Flavour → Milk → Coffee.
-- ════════════════════════════════════════════════════════════════════════════

-- ───────────────────────────── 1. Daily order numbers ──────────────────────
alter table orders add column if not exists business_date date;
update orders set business_date = (created_at at time zone 'America/Toronto')::date where business_date is null;
alter table orders alter column business_date set default ((now() at time zone 'America/Toronto')::date);
alter table orders alter column business_date set not null;

-- The number is unique per business day (it was unique forever).
alter table orders drop constraint if exists orders_order_number_key;
create unique index if not exists orders_business_date_number_key on orders (business_date, order_number);
create index if not exists orders_business_date_idx on orders (business_date desc);

create table if not exists daily_order_counters (
  business_date date primary key,
  last_number   int  not null check (last_number >= 100),
  updated_at    timestamptz not null default now()
);
-- Days that already have orders continue after their highest number.
insert into daily_order_counters (business_date, last_number)
select business_date, greatest(max(order_number), 100) from orders group by business_date
on conflict (business_date) do update set last_number = greatest(daily_order_counters.last_number, excluded.last_number);

alter table daily_order_counters enable row level security;
revoke all on daily_order_counters from public, anon, authenticated;
grant all on daily_order_counters to service_role;

-- place_order v4: v3 + business date and the daily number, in the same transaction.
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
  bd       date := (now() at time zone 'America/Toronto')::date;
  num      int;
begin
  select * into existing from orders where client_request_id = (po->>'client_request_id')::uuid;
  if found then
    return jsonb_build_object('order', to_jsonb(existing), 'duplicate', true);
  end if;

  -- First order of the day → 101. The row lock serializes concurrent orders.
  insert into daily_order_counters as c (business_date, last_number) values (bd, 101)
  on conflict (business_date) do update set last_number = c.last_number + 1, updated_at = now()
  returning c.last_number into num;

  insert into orders (table_id, table_name, customer_name, notes, language,
                      subtotal_cents, tax_cents, tip_cents, tip_percent, rounding_cents, total_cents,
                      tax_rate_bps, payment_method_selected, public_token, client_request_id,
                      order_number, business_date)
  values ((po->>'table_id')::uuid, po->>'table_name',
          nullif(po->>'customer_name', ''), nullif(po->>'notes', ''),
          coalesce(po->>'language', 'en'),
          (po->>'subtotal_cents')::int, (po->>'tax_cents')::int,
          coalesce((po->>'tip_cents')::int, 0), (po->>'tip_percent')::int,
          coalesce((po->>'rounding_cents')::int, 0), (po->>'total_cents')::int,
          coalesce((po->>'tax_rate_bps')::int, 1300),
          po->>'payment_method_selected',
          po->>'public_token', (po->>'client_request_id')::uuid,
          num, bd)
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
  values (o.id, 'ORDER_PLACED', 'NEW', n_items || ' line(s) · ' || to_char(bd, 'YYYY-MM-DD') || ' #' || num);

  return jsonb_build_object('order', to_jsonb(o), 'duplicate', false);
exception when unique_violation then
  select * into existing from orders where client_request_id = (po->>'client_request_id')::uuid;
  return jsonb_build_object('order', to_jsonb(existing), 'duplicate', true);
end $$;
revoke all on function place_order(jsonb) from public, anon, authenticated;
grant execute on function place_order(jsonb) to service_role;

-- ───────────────────────────── 2. Table settlements ────────────────────────
create table if not exists payment_settlements (
  id                uuid primary key default gen_random_uuid(),
  client_request_id uuid not null unique,
  method            text not null check (method in ('CASH', 'CARD')),
  order_ids         uuid[] not null check (cardinality(order_ids) between 1 and 30),
  subtotal_cents    int not null check (subtotal_cents >= 0),
  tax_cents         int not null check (tax_cents >= 0),
  rounding_cents    int not null default 0 check (rounding_cents between -2 and 2),
  total_cents       int not null check (total_cents >= 0),
  received_cents    int not null check (received_cents >= total_cents),
  recorded_by       uuid not null references employees(id),
  note              text check (note is null or char_length(note) <= 200),
  created_at        timestamptz not null default now()
);
alter table payments add column if not exists settlement_id uuid references payment_settlements(id);
create index if not exists payments_settlement_idx on payments (settlement_id) where settlement_id is not null;

alter table payment_settlements enable row level security;
revoke all on payment_settlements from public, anon, authenticated;
grant all on payment_settlements to service_role;

-- One transaction: every selected order is still unpaid (locked), each gets its
-- own payment row through confirm_payment, the settlement groups them. If any
-- order was paid meanwhile, nothing is recorded. A repeated request returns
-- the first settlement (idempotent).
create or replace function settle_orders(p_request uuid, p_orders uuid[], p_method text, p_received int,
                                         p_employee uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s        payment_settlements;
  r        record;
  n        int;
  v_sub    int;
  v_tax    int;
  v_exact  int;
  v_total  int;
  v_round  int;
  v_last   uuid;
  v_rec    int;
begin
  select * into s from payment_settlements where client_request_id = p_request;
  if found then return jsonb_build_object('settlement', to_jsonb(s), 'duplicate', true); end if;
  if p_method not in ('CASH', 'CARD') then raise exception 'BAD_METHOD'; end if;
  if p_orders is null or cardinality(p_orders) = 0 then raise exception 'NO_ORDERS'; end if;

  select count(*), coalesce(sum(subtotal_cents), 0), coalesce(sum(tax_cents), 0)
    into n, v_sub, v_tax
    from (select subtotal_cents, tax_cents from orders
           where id = any(p_orders) and payment_status = 'PENDING' and status <> 'CANCELLED'
           for update) x;
  if n <> cardinality(array(select distinct unnest(p_orders))) then raise exception 'NOT_PENDING'; end if;

  v_exact := v_sub + v_tax;
  v_total := case when p_method = 'CASH' then (round(v_exact / 5.0) * 5)::int else v_exact end;
  v_round := v_total - v_exact;
  v_rec   := case when p_method = 'CASH' then coalesce(p_received, v_total) else v_total end;
  if v_rec < v_total then raise exception 'RECEIVED_TOO_LOW'; end if;

  insert into payment_settlements (client_request_id, method, order_ids, subtotal_cents, tax_cents, rounding_cents,
                                   total_cents, received_cents, recorded_by, note)
  values (p_request, p_method, p_orders, v_sub, v_tax, v_round, v_total, v_rec, p_employee, nullif(p_note, ''))
  returning * into s;

  -- The cash rounding goes on the highest-numbered order; the others are exact.
  select id into v_last from orders where id = any(p_orders) order by business_date desc, order_number desc limit 1;
  for r in select id, subtotal_cents, tax_cents from orders where id = any(p_orders) order by business_date, order_number loop
    perform confirm_payment(r.id, p_method, 0,
                            case when r.id = v_last then v_round else 0 end,
                            r.subtotal_cents + r.tax_cents + case when r.id = v_last then v_round else 0 end,
                            p_employee, coalesce(nullif(p_note, ''), 'Table settlement'));
    update payments set settlement_id = s.id,
           received_cents = r.subtotal_cents + r.tax_cents + case when r.id = v_last then v_round else 0 end
     where order_id = r.id and kind = 'PAYMENT';
    insert into order_activity (order_id, employee_id, action, details)
    values (r.id, p_employee, 'TABLE_SETTLEMENT', s.id::text || ' · ' || cardinality(p_orders) || ' orders · '
            || p_method || ' ' || v_total || '¢ · received ' || v_rec || '¢');
  end loop;
  return jsonb_build_object('settlement', to_jsonb(s), 'duplicate', false);
end $$;
revoke all on function settle_orders(uuid, uuid[], text, int, uuid, text) from public, anon, authenticated;
grant execute on function settle_orders(uuid, uuid[], text, int, uuid, text) to service_role;

-- ───────────────────────────── 3. Staff push subscriptions ─────────────────
create table if not exists staff_push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  employee_id  uuid not null references employees(id) on delete cascade,
  station      text not null check (station in ('KITCHEN', 'BARISTA')),
  endpoint     text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 2048),
  p256dh       text not null check (char_length(p256dh) between 20 and 200),
  auth         text not null check (char_length(auth) between 8 and 100),
  lang         text not null default 'en' check (lang in ('en', 'es')),
  created_at   timestamptz not null default now(),
  last_sent_at timestamptz,
  failures     int not null default 0
);
create index if not exists staff_push_station_idx on staff_push_subscriptions (station);
alter table staff_push_subscriptions enable row level security;
revoke all on staff_push_subscriptions from public, anon, authenticated;
grant all on staff_push_subscriptions to service_role;

-- ───────────────────────────── 4–5. Options archive, price permission ──────
alter table modifier_options add column if not exists archived_at timestamptz;
alter table employees add column if not exists can_edit_prices boolean not null default false;

-- ───────────────────────────── 6. Coffee options (once) ────────────────────
do $$
declare
  milk uuid;
  flav uuid;
  pid  uuid;
begin
  if not exists (select 1 from products) then return; end if;

  -- Milk: Regular Milk at no charge (default); every other milk +$0.50.
  select id into milk from modifier_groups where kind = 'milk' order by sort limit 1;
  if milk is not null and not exists (select 1 from modifier_options where group_id = milk and lower(name_en) like 'regular%') then
    update modifier_options set sort = sort + 1, is_default = false where group_id = milk;
    insert into modifier_options (group_id, name_en, name_es, price_delta_cents, is_default, available, sort)
    values (milk, 'Regular Milk', 'Leche regular', 0, true, true, 0);
    update modifier_options set price_delta_cents = 50
     where group_id = milk and (name_en like '%3.25%' or lower(name_en) like 'oat%' or lower(name_en) like 'almond%' or lower(name_en) like 'soy%');
    update modifier_options set name_es = 'Leche entera 3.25%' where group_id = milk and name_en like '%3.25%' and name_es in ('Leche 3.25%', '3.25%', 'Leche 3,25%');
    update categories set subtitle_en = 'Hot or iced, same price. Milk other than regular +$0.50',
                          subtitle_es = 'Caliente o frío, mismo precio. Leche distinta a la regular +$0.50'
     where slug = 'coffee' and subtitle_en = 'Hot or iced, same price. Oat milk +$0.50';
  end if;

  -- Coffee flavours: optional, one at most, no charge until the Boss sets one.
  if not exists (select 1 from modifier_groups where name_en = 'Coffee flavour') then
    insert into modifier_groups (name_en, name_es, kind, min_select, max_select, sort)
    values ('Coffee flavour', 'Sabor del café', 'choice', 0, 1, coalesce((select max(sort) + 1 from modifier_groups), 0))
    returning id into flav;
    insert into modifier_options (group_id, name_en, name_es, price_delta_cents, is_default, available, sort) values
      (flav, 'Hazelnut', 'Avellana', 0, false, true, 0),
      (flav, 'Vanilla', 'Vainilla', 0, false, true, 1),
      (flav, 'Caramel', 'Caramelo', 0, false, true, 2),
      (flav, 'Pistachio', 'Pistacho', 0, false, true, 3),
      (flav, 'Banana', 'Banano', 0, false, true, 4),
      (flav, 'Sugar-Free Caramel', 'Caramelo sin azúcar', 0, false, true, 5),
      (flav, 'Salted Caramel', 'Caramelo salado', 0, false, true, 6);
    for pid in select id from products
                where station = 'BARISTA' and archived_at is null
                  and name_en in ('Latte', 'Cappuccino', 'Flat White', 'Mocha', 'Macchiato', 'Cortado') loop
      insert into product_modifier_groups (product_id, group_id, sort, excluded_option_ids)
      values (pid, flav, 1, '{}') on conflict do nothing;
    end loop;
    -- Order shown to every drink: Temperature → Flavour → Milk → Coffee (regular/decaf).
    update product_modifier_groups l
       set sort = case when g.kind = 'temperature' then 0 when g.kind = 'milk' then 2 when g.name_en = 'Coffee' then 3 else 1 end
      from modifier_groups g, products p
     where g.id = l.group_id and p.id = l.product_id and p.station = 'BARISTA';
  end if;
end $$;

-- Realtime: settlements are read through the server; options already publish.

-- ───────────────────────────── 7. Spanish wording (translation audit) ──────
-- "Sourdough" is bread: "pan de masa madre" (not just "masa madre"); poached
-- eggs are "escalfados" in Latin America. Each update only applies while the
-- text is still the original, so later edits by the Boss are never overwritten.
update categories set subtitle_es = 'Sándwiches en pan de masa madre, y los platos'
 where slug = 'lunch' and subtitle_es = 'Sándwiches en masa madre, y los platos';
update products set description_es = 'Dos huevos como los quieras, con pan tostado de masa madre, papas caseras y tocino o salchicha, a elegir.'
 where name_en = 'The Canuck' and description_es = 'Dos huevos como los quieras, con pan de masa madre, papas caseras y tocino o salchicha, a elegir.';
update products set description_es = 'Aguacate machacado y dos huevos sobre pan de masa madre, con tomate, queso de cabra, balsámico y germinados.'
 where name_en = 'Smashed Avocado' and description_es = 'Aguacate machacado y dos huevos sobre masa madre, con tomate, queso de cabra, balsámico y germinados.';
update products set description_es = 'Omelette clásico y cremoso relleno de pavo y mozzarella, con papas caseras y pan de masa madre.'
 where name_en = 'French Omelette' and description_es = 'Omelette clásico y cremoso relleno de pavo y mozzarella, con papas caseras y masa madre.';
update products set description_es = 'Dos huevos escalfados en una salsa espesa de tomate y pimiento, con especias cálidas. Con pan tostado.'
 where name_en = 'Shakshouka' and description_es = 'Dos huevos pochados en una salsa espesa de tomate y pimiento, con especias cálidas. Con pan tostado.';
update products set description_es = 'Tocino crujiente, lechuga fresca y tomate jugoso en pan de masa madre tostado, con mayonesa.'
 where name_en = 'BLT Sandwich' and description_es = 'Tocino crujiente, lechuga fresca y tomate jugoso en masa madre tostada, con mayonesa.';
update products set description_es = 'Pavo al horno y jamón ahumado con lechuga, tomate, queso y mayonesa o mostaza, a elegir, en pan de masa madre.'
 where name_en = 'Deli Sandwich' and description_es = 'Pavo al horno y jamón ahumado con lechuga, tomate, queso y mayonesa o mostaza, a elegir, en masa madre.';
update products set description_es = 'Para los veganos de la casa. Pimiento, cebolla y champiñón a la parrilla, con tomate y aguacate en pan de masa madre.'
 where name_en = 'Veggie Sandwich' and description_es = 'Para los veganos de la casa. Pimiento, cebolla y champiñón a la parrilla, con tomate y aguacate en masa madre.';
-- Dish names that read as English on the Spanish menu (only while unchanged).
update products set name_es = 'Colombiano' where name_en = 'Colombian' and name_es = 'Colombian';
update products set name_es = 'Tostada de aguacate' where name_en = 'Smashed Avocado' and name_es = 'Smashed Avocado';
update products set name_es = 'Omelette francés' where name_en = 'French Omelette' and name_es = 'French Omelette';
update products set name_es = 'Pan francés' where name_en = 'French Toast' and name_es = 'French Toast';
update products set name_es = 'Hotcakes' where name_en = 'Pancakes' and name_es = 'Pancakes';
