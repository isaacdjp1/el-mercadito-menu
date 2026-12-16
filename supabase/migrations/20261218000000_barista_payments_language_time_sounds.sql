-- El Mercadito — final launch changes. Additive and safe to re-run.
--   1. No separate Cashier: the Barista takes counter payments.
--   2. Each employee's preferred interface language.
--   3. Clock in / clock out with Boss corrections (audit trail).
--   4. Breakfast modifiers: egg preparation, meat (incl. "Both"), bread.
--   5. Storage for the Boss's custom new-order sound.
-- Requires 20261215 → 20261217 migrations to have been applied first.

-- ───────────────────────────── 1. Roles ─────────────────────────────────────
-- Former Cashier accounts become Baristas. Payment history (payments.recorded_by),
-- activity and audit rows keep pointing at the same employee ids — nothing is deleted.
update employees set role = 'BARISTA', can_take_payments = true where role = 'CASHIER';
-- Payment management is a role rule now: Boss and Barista yes, Kitchen never.
update employees set can_take_payments = (role in ('ADMIN', 'BARISTA'));
-- Postgres cannot drop an enum value, so 'CASHIER' stays in the type for history,
-- but removing its roles row (employees.role references roles) and this check make
-- it impossible to assign again.
delete from roles where role = 'CASHIER'
  and not exists (select 1 from employees where role = 'CASHIER');
alter table employees drop constraint if exists employees_no_cashier;
alter table employees add constraint employees_no_cashier check (role::text <> 'CASHIER');
alter table employees drop constraint if exists employees_payments_by_role;
alter table employees add constraint employees_payments_by_role
  check (can_take_payments = (role in ('ADMIN', 'BARISTA')));
update roles set description = 'Barista dashboard (drink tickets) and the counter: records cash and card payments'
  where role = 'BARISTA';

drop policy if exists "payments: admin or cashier read" on payments;
drop policy if exists "payments: admin or barista read" on payments;
create policy "payments: admin or barista read" on payments for select to authenticated
  using (current_staff_role() in ('ADMIN', 'BARISTA'));

-- ───────────────────────────── 2. Language ──────────────────────────────────
alter table employees add column if not exists preferred_language text not null default 'en';
alter table employees drop constraint if exists employees_preferred_language;
alter table employees add constraint employees_preferred_language check (preferred_language in ('en', 'es'));

-- ───────────────────────────── 3. Time tracking ─────────────────────────────
-- employee_shifts already exists (one open shift per employee is enforced by
-- the unique index one_open_shift_per_employee). Corrections keep the original
-- times; every change is also written to staff_audit_log by the server.
alter table employee_shifts add column if not exists original_started_at timestamptz;
alter table employee_shifts add column if not exists original_ended_at   timestamptz;
alter table employee_shifts add column if not exists corrected_at        timestamptz;
alter table employee_shifts add column if not exists corrected_by        uuid references employees(id);
alter table employee_shifts add column if not exists correction_reason   text;
-- Who closed the shift: null = the employee (clock out), otherwise the Boss.
alter table employee_shifts add column if not exists ended_by            uuid references employees(id);
alter table employee_shifts drop constraint if exists employee_shifts_order;
alter table employee_shifts add constraint employee_shifts_order
  check (ended_at is null or ended_at >= started_at);
create index if not exists employee_shifts_started_idx on employee_shifts(started_at desc);
-- No insert/update/delete policies: employees can't touch their own hours;
-- the server records clock in/out for the signed-in employee only.

-- ───────────────────────────── 4. Modifiers ─────────────────────────────────
-- Configurable groups (Admin → Menu & products → Modifier groups). Matched by
-- name so re-running never duplicates; prices start at $0.00 and are editable.
-- Only for an already-seeded menu: on a new database `npm run seed:supabase`
-- creates the same groups from src/lib/seed/menu.ts.
do $$
declare
  g_egg uuid; g_bread uuid; g_meat uuid; p record;
begin
  if not exists (select 1 from products where name_en = 'The Canuck') then
    return;
  end if;
  -- Egg preparation (required, no default: the customer must choose)
  select id into g_egg from modifier_groups where name_en = 'Eggs' limit 1;
  if g_egg is null then
    insert into modifier_groups (name_en, name_es, kind, min_select, max_select, sort)
      values ('Eggs', 'Huevos', 'choice', 1, 1, 20) returning id into g_egg;
    insert into modifier_options (group_id, name_en, name_es, sort) values
      (g_egg, 'Over Easy', 'Volteados (yema líquida)', 1),
      (g_egg, 'Medium', 'Término medio (yema semilíquida)', 2),
      (g_egg, 'Well Done', 'Bien cocidos', 3),
      (g_egg, 'Scrambled', 'Revueltos', 4),
      (g_egg, 'Poached', 'Escalfados', 5);
  end if;

  -- Bread (required, no default)
  select id into g_bread from modifier_groups where name_en = 'Bread' limit 1;
  if g_bread is null then
    insert into modifier_groups (name_en, name_es, kind, min_select, max_select, sort)
      values ('Bread', 'Pan', 'choice', 1, 1, 30) returning id into g_bread;
    insert into modifier_options (group_id, name_en, name_es, sort) values
      (g_bread, 'Multigrain Bread', 'Pan multigrano', 1),
      (g_bread, 'White Bread', 'Pan blanco', 2);
  end if;

  -- Meat for The Canuck: the existing "Bacon or sausage" group becomes "Meat"
  -- with Sausage, Bacon and Both.
  select id into g_meat from modifier_groups where name_en in ('Bacon or sausage', 'Meat') order by name_en = 'Meat' desc limit 1;
  if g_meat is null then
    insert into modifier_groups (name_en, name_es, kind, min_select, max_select, sort)
      values ('Meat', 'Carne', 'choice', 1, 1, 10) returning id into g_meat;
  end if;
  update modifier_groups set name_en = 'Meat', name_es = 'Carne', min_select = 1, max_select = 1, sort = 10 where id = g_meat;
  if not exists (select 1 from modifier_options where group_id = g_meat and name_en = 'Sausage') then
    insert into modifier_options (group_id, name_en, name_es) values (g_meat, 'Sausage', 'Salchicha');
  end if;
  if not exists (select 1 from modifier_options where group_id = g_meat and name_en = 'Bacon') then
    insert into modifier_options (group_id, name_en, name_es) values (g_meat, 'Bacon', 'Tocino');
  end if;
  if not exists (select 1 from modifier_options where group_id = g_meat and name_en like 'Both%') then
    insert into modifier_options (group_id, name_en, name_es) values (g_meat, 'Both (bacon & sausage)', 'Ambos (tocino y salchicha)');
  end if;
  update modifier_options set sort = 1 where group_id = g_meat and name_en = 'Sausage';
  update modifier_options set sort = 2 where group_id = g_meat and name_en = 'Bacon';
  update modifier_options set sort = 3 where group_id = g_meat and name_en like 'Both%';

  -- Links. Egg preparation: dishes whose eggs are cooked to order.
  -- Bread: dishes served with sliced bread or toast (not buns, ciabatta or French toast).
  for p in select id, name_en from products where name_en in
    ('The Canuck', 'Smashed Avocado', 'French Omelette', 'Shakshouka',
     'BLT Sandwich', 'Deli Sandwich', 'Veggie Sandwich', 'Monte Cristo Sandwich')
  loop
    if p.name_en = 'The Canuck' then
      insert into product_modifier_groups (product_id, group_id, sort) values (p.id, g_meat, 1)
        on conflict (product_id, group_id) do update set sort = 1;
    end if;
    if p.name_en in ('The Canuck', 'Smashed Avocado') then
      insert into product_modifier_groups (product_id, group_id, sort) values (p.id, g_egg, 2)
        on conflict (product_id, group_id) do nothing;
    end if;
    insert into product_modifier_groups (product_id, group_id, sort) values (p.id, g_bread, 3)
      on conflict (product_id, group_id) do nothing;
  end loop;
end $$;

-- ───────────────────────────── 5. Notification sound ────────────────────────
-- Public-read bucket that only accepts MP3 up to 3 MB. Uploads happen only
-- through the server (service role) after it validates type, size and duration.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notification-sounds', 'notification-sounds', true, 3145728, array['audio/mpeg'])
on conflict (id) do update set public = true, file_size_limit = 3145728, allowed_mime_types = array['audio/mpeg'];
