-- ═══════════════════════════════════════════════════════════════════════════
-- 13 · Order type for the BAR QR code ("For Here" / "Takeaway")
--
-- Additive and safe to re-run. Nothing existing is changed or deleted.
--
--  • orders.order_type: 'DINE_IN' | 'TAKEAWAY', or NULL. Only orders placed
--    from the BAR QR code (the table named "BAR") carry one; every regular
--    table order and every historical order stays NULL.
--  • place_order: identical to migration 11, plus it stores
--    payload.order.order_type. The server decides it (BAR table only), never
--    the database. The order/session architecture, daily numbering, tickets,
--    totals, tax, payments and settlements are untouched.
--  • Why a migration: there was no existing column that could hold the order
--    type (notes are the customer's own text; payment_method is fixed).
--  • Rollout: the app ignores the column until it exists, so the code may be
--    deployed before or after this migration; BAR orders only remember their
--    type once it is applied.
-- ═══════════════════════════════════════════════════════════════════════════

alter table orders add column if not exists order_type text;
do $$ begin
  alter table orders add constraint orders_order_type_check check (order_type is null or order_type in ('DINE_IN', 'TAKEAWAY'));
exception when duplicate_object then null;
end $$;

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
                      order_number, business_date, order_type)
  values ((po->>'table_id')::uuid, po->>'table_name',
          nullif(po->>'customer_name', ''), nullif(po->>'notes', ''),
          coalesce(po->>'language', 'en'),
          (po->>'subtotal_cents')::int, (po->>'tax_cents')::int,
          coalesce((po->>'tip_cents')::int, 0), (po->>'tip_percent')::int,
          coalesce((po->>'rounding_cents')::int, 0), (po->>'total_cents')::int,
          coalesce((po->>'tax_rate_bps')::int, 1300),
          po->>'payment_method_selected',
          po->>'public_token', (po->>'client_request_id')::uuid,
          num, bd, nullif(po->>'order_type', ''))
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
