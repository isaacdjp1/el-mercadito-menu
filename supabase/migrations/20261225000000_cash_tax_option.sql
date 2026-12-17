-- ═══════════════════════════════════════════════════════════════════════════
-- 12 · Optional HST on cash payments (counter, per transaction)
--
-- Additive and safe to re-run. Nothing is deleted; existing payments and
-- orders keep their values (every existing payment is marked tax_applied).
--
--  • Cash only: the cashier may record a single payment with "No tax (0%)".
--    Card always charges the configured HST (rejected by the database too).
--  • Tax is ON by default; removing it needs a reason and is attributed to the
--    employee. The order keeps its subtotal and items; its tax_cents becomes
--    the tax actually charged (0) and the HST that was removed is kept in
--    orders.tax_waived_cents / payments.tax_waived_cents, so receipts and
--    reports add up and the original amount is never lost.
--  • confirm_payment_v2 recomputes tax and cash rounding from the locked order
--    row and rejects any total that does not match (never trusts the client).
--    One payment per order stays enforced (row lock + PENDING check + unique
--    index payments_one_per_kind).
--  • A TAX_REMOVED activity row records employee, order, time, removed amount
--    and reason.
--  • The old confirm_payment(7 args) is kept unchanged for table settlements
--    and for the previously deployed version.
-- ═══════════════════════════════════════════════════════════════════════════

alter table orders add column if not exists tax_waived_cents int not null default 0;
alter table orders add column if not exists tax_waived_by uuid references employees(id);
alter table orders add column if not exists tax_waived_reason text;

alter table payments add column if not exists tax_applied boolean not null default true;
alter table payments add column if not exists tax_waived_cents int not null default 0;
alter table payments add column if not exists tax_waived_by uuid references employees(id);
alter table payments add column if not exists tax_waived_reason text;

do $$ begin
  alter table orders add constraint orders_tax_waived_valid
    check (tax_waived_cents >= 0 and (tax_waived_reason is null or char_length(tax_waived_reason) <= 200));
exception when duplicate_object then null; end $$;

do $$ begin
  -- A waiver only exists on a cash row with no tax, an employee and a reason.
  alter table payments add constraint payments_tax_waiver_valid
    check (tax_waived_cents >= 0
           and (tax_applied
                or (method = 'CASH' and tax_cents = 0 and tax_waived_by is not null
                    and char_length(coalesce(tax_waived_reason, '')) between 2 and 200)));
exception when duplicate_object then null; end $$;

create or replace function confirm_payment_v2(p_order uuid, p_method text, p_tip int, p_rounding int, p_total int,
                                              p_employee uuid, p_note text, p_apply_tax boolean, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o       orders;
  v_tax   int;
  v_waive int;
  v_exact int;
  v_round int;
  v_tip   int;
  v_total int;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_method not in ('CASH', 'CARD') then raise exception 'BAD_METHOD'; end if;

  -- Lock the order: concurrent confirmations wait here, the loser sees PAID.
  select * into o from orders where id = p_order for update;
  if not found or o.payment_status <> 'PENDING' or o.status = 'CANCELLED' then raise exception 'NOT_PENDING'; end if;

  if not coalesce(p_apply_tax, true) then
    if p_method <> 'CASH' then raise exception 'TAX_REQUIRED_CARD'; end if;
    if v_reason is null or char_length(v_reason) < 2 or char_length(v_reason) > 200 then raise exception 'TAX_REASON_REQUIRED'; end if;
    if o.tax_cents <= 0 then raise exception 'NO_TAX_TO_REMOVE'; end if;
  end if;

  v_tax   := case when coalesce(p_apply_tax, true) then o.tax_cents else 0 end;
  v_waive := o.tax_cents - v_tax;
  v_tip   := case when p_method = 'CARD' then greatest(coalesce(p_tip, 0), 0) else 0 end;
  v_exact := o.subtotal_cents + v_tax;
  v_round := case when p_method = 'CASH' then (round(v_exact / 5.0) * 5)::int - v_exact else 0 end;
  v_total := v_exact + v_tip + v_round;
  if coalesce(p_tip, 0) <> v_tip or p_rounding <> v_round or p_total <> v_total then raise exception 'BREAKDOWN_MISMATCH'; end if;

  update orders set payment_status = 'PAID', paid_method = p_method, tip_cents = v_tip,
         tax_cents = v_tax, tax_waived_cents = v_waive,
         tax_waived_by = case when v_waive > 0 then p_employee end,
         tax_waived_reason = case when v_waive > 0 then v_reason end,
         rounding_cents = v_round, total_cents = v_total, paid_amount_cents = v_total,
         tip_percent = case when p_method = 'CASH' then null else tip_percent end,
         paid_at = now(), paid_by = p_employee
   where id = o.id
  returning * into o;

  insert into payments (order_id, kind, method, amount_cents, subtotal_cents, tax_cents, tip_cents, rounding_cents,
                        recorded_by, note, tax_applied, tax_waived_cents, tax_waived_by, tax_waived_reason)
  values (o.id, 'PAYMENT', p_method, o.total_cents, o.subtotal_cents, o.tax_cents, o.tip_cents, o.rounding_cents,
          p_employee, p_note, v_waive = 0, v_waive,
          case when v_waive > 0 then p_employee end, case when v_waive > 0 then v_reason end);

  insert into order_activity (order_id, employee_id, action, details)
  values (o.id, p_employee, 'PAYMENT_CONFIRMED', p_method || ' ' || o.total_cents || '¢' || case when v_waive > 0 then ' · no tax' else '' end);
  if v_waive > 0 then
    insert into order_activity (order_id, employee_id, action, details)
    values (o.id, p_employee, 'TAX_REMOVED', 'HST ' || v_waive || '¢ removed (cash) · reason: ' || v_reason);
  end if;
  return to_jsonb(o);
end $$;
revoke all on function confirm_payment_v2(uuid, text, int, int, int, uuid, text, boolean, text) from public, anon, authenticated;
grant execute on function confirm_payment_v2(uuid, text, int, int, int, uuid, text, boolean, text) to service_role;
