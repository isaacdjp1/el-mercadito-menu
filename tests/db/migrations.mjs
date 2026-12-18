// Migration + RLS test on PGlite (Postgres in WASM) — never touches a real database.
// One-time:  npm i --no-save @electric-sql/pglite
// Run:       npm run test:db
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const [init, pay, cashier, staff, final, promos, grants, setup, flow, sounds, daily, cashTax, barType, printing] = process.argv.slice(2).map((f) => fs.readFileSync(f, "utf8"));
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };
const throws = async (fn) => { try { await fn(); return false; } catch { return true; } };
const db = new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role;
  create schema auth; create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.uid', true),'')::uuid $$;
  create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create publication supabase_realtime;`);
await db.exec(init);
ok(true, "1/6 init applied");
const t = (await db.query(`insert into dining_tables(number,name,code) values (1,'Table 1','abc') returning id`)).rows[0].id;
await db.query(`insert into categories(slug,name_en,name_es) values ('brunch','Brunch','Brunch'),('lunch','Lunch','Almuerzo')`);
await db.exec(pay);
ok(true, "2/6 payments/extras/analytics applied");
// Legacy staff + an order whose kitchen ticket was accepted (before attribution existed).
const legacyAdmin = (await db.query(`insert into employees(full_name,email,role) values ('Old Boss','boss@x','ADMIN') returning id`)).rows[0].id;
const cook = (await db.query(`insert into employees(full_name,email,role) values ('Cook','cook@x','KITCHEN') returning id`)).rows[0].id;
const barista = (await db.query(`insert into employees(full_name,email,role) values ('Bar','bar@x','BARISTA') returning id`)).rows[0].id;
const cat = (await db.query(`select id from categories limit 1`)).rows[0].id;
const pk = (await db.query(`insert into products(category_id,name_en,name_es,price_cents,station) values ($1,'Eggs','Huevos',1000,'KITCHEN') returning id`, [cat])).rows[0].id;
const pb = (await db.query(`insert into products(category_id,name_en,name_es,price_cents,station) values ($1,'Latte','Latte',500,'BARISTA') returning id`, [cat])).rows[0].id;
const payload = (n) => JSON.stringify({ order: { table_id: t, table_name: "Table 1", subtotal_cents: 1500, tax_cents: 195, tip_cents: 0, rounding_cents: 0, total_cents: 1695, tax_rate_bps: 1300, payment_method_selected: null, public_token: "tok" + n, client_request_id: crypto.randomUUID() },
  items: [{ product_id: pk, station: "KITCHEN", name_en: "Eggs", name_es: "Huevos", quantity: 1, unit_price_cents: 1000, line_total_cents: 1000 }, { product_id: pb, station: "BARISTA", name_en: "Latte", name_es: "Latte", quantity: 1, unit_price_cents: 500, line_total_cents: 500 }] });
await db.query(`select place_order($1::jsonb)`, [payload(1)]);
await db.query(`select place_order($1::jsonb)`, [payload(2)]);
const [oA] = (await db.query(`select id from orders order by order_number`)).rows.map((r) => r.id);
// Order A: barista accepted at 10:00, kitchen at 10:05 → owner = barista. Order B: never accepted.
await db.query(`update station_tickets set accepted_by=$2, accepted_at='2026-12-01T10:05:00Z', status='ACCEPTED' where order_id=$1 and station='KITCHEN'`, [oA, cook]);
await db.query(`update station_tickets set accepted_by=$2, accepted_at='2026-12-01T10:00:00Z', status='ACCEPTED' where order_id=$1 and station='BARISTA'`, [oA, barista]);

// (The enum value from 3/5 is used by 4/5, which is why they are separate files:
// Postgres can't use a new enum value inside the transaction that added it.)
await db.exec(cashier);
ok(true, "3/5 cashier enum value applied (historical)");
await db.exec(staff);
ok(true, "4/5 staff accounts & attribution applied");
await db.exec(cashier); await db.exec(staff);
ok(true, "3/5 + 4/5 re-run safely (idempotent)");

section("Backfill & schema");
function section(s) { console.log("\n■ " + s); }
const owners = (await db.query(`select id, handled_by, handled_at from orders order by order_number`)).rows;
ok(owners[0].handled_by === barista && new Date(owners[0].handled_at).toISOString() === "2026-12-01T10:00:00.000Z", "handled_by backfilled with the FIRST acceptor (barista at 10:00, not kitchen at 10:05)", owners[0]);
ok(owners[1].handled_by === null, "never-accepted order stays unattributed");
const emp = (await db.query(`select session_version, failed_login_count, must_change_password, username from employees where id=$1`, [legacyAdmin])).rows[0];
ok(emp.session_version === 1 && emp.failed_login_count === 0 && emp.must_change_password === false && emp.username === null, "existing employees get safe defaults", emp);
ok((await db.query(`select 1 from roles where role='CASHIER'`)).rows.length === 1, "before 5/5: CASHIER role row present");
await db.query(`insert into employees(full_name,username,role,can_take_payments) values ('Carla','carla','CASHIER',true)`);
ok(true, "before 5/5: username-only CASHIER account (email optional)");
ok(await throws(() => db.query(`insert into employees(full_name,role) values ('Nobody','KITCHEN')`)), "account without email AND username rejected");
ok(await throws(() => db.query(`insert into employees(full_name,username,role) values ('X','Bad Name','KITCHEN')`)), "invalid username format rejected");
ok(await throws(() => db.query(`insert into employees(full_name,username,role) values ('X','carla','KITCHEN')`)), "duplicate username rejected");
ok(await throws(() => db.query(`insert into employees(full_name,email,role) values ('X','BOSS@x','KITCHEN')`)), "duplicate email rejected case-insensitively");
const tok = { e: legacyAdmin, h: "a".repeat(64) };
await db.query(`insert into account_tokens(employee_id,kind,token_hash,expires_at) values ($1,'INVITE',$2, now() + interval '72 hours')`, [tok.e, tok.h]);
ok(await throws(() => db.query(`insert into account_tokens(employee_id,kind,token_hash,expires_at) values ($1,'INVITE',$2, now())`, [tok.e, tok.h])), "token hashes are unique");
ok(await throws(() => db.query(`insert into account_tokens(employee_id,kind,token_hash,expires_at) values ($1,'MAGIC','b', now())`, [tok.e])), "token kind restricted to INVITE/RESET");
await db.query(`insert into staff_audit_log(employee_id,actor_id,action,details) values ($1,$1,'LOGIN',null)`, [legacyAdmin]);
// A payment recorded by the cashier before the change: its history must survive.
const carlaId = (await db.query(`select id from employees where username='carla'`)).rows[0].id;
await db.query(`update employees set can_take_payments=true where id=$1`, [cook]); // legacy toggle on a cook

section("5/5 Barista payments, language, time clock, breakfast modifiers, sounds");
// Legacy menu as seeded before: "Bacon or sausage" on The Canuck, no eggs/bread groups.
const brunch = (await db.query(`select id from categories where slug='brunch'`)).rows[0].id;
const prod = async (name) => (await db.query(`insert into products(category_id,name_en,name_es,price_cents,station) values ($1,$2,$2,1500,'KITCHEN') returning id`, [brunch, name])).rows[0].id;
const P = {};
for (const n of ["The Canuck", "Smashed Avocado", "French Omelette", "Shakshouka", "BLT Sandwich", "Deli Sandwich", "Veggie Sandwich", "Monte Cristo Sandwich", "Steak Sandwich", "French Toast", "Colombian"]) P[n] = await prod(n);
const legacyMeat = (await db.query(`insert into modifier_groups(name_en,name_es,kind,min_select,max_select) values ('Bacon or sausage','Tocino o salchicha','choice',1,1) returning id`)).rows[0].id;
await db.query(`insert into modifier_options(group_id,name_en,name_es) values ($1,'Bacon','Tocino'),($1,'Sausage','Salchicha')`, [legacyMeat]);
await db.query(`insert into product_modifier_groups(product_id,group_id,sort) values ($1,$2,0)`, [P["The Canuck"], legacyMeat]);
await db.query(`insert into employee_shifts(employee_id,station,started_at,ended_at) values ($1,'KITCHEN','2026-12-01T13:00:00Z','2026-12-01T21:00:00Z')`, [cook]);
await db.query(`select confirm_payment($1,'CASH',0,0,1695,$2,null)`, [oA, carlaId]); // paid at the counter by the cashier
const paysBefore = (await db.query(`select count(*)::int c from payments`)).rows[0].c;
const auditBefore = (await db.query(`select count(*)::int c from staff_audit_log`)).rows[0].c;

await db.exec(final);
ok(true, "5/5 applied");
await db.exec(final);
ok(true, "5/5 re-run safely (idempotent)");

const roleOf = async (id) => (await db.query(`select role::text, can_take_payments, preferred_language from employees where id=$1`, [id])).rows[0];
const carla = await roleOf(carlaId);
ok(carla.role === "BARISTA" && carla.can_take_payments === true, "former CASHIER account is now a BARISTA who takes payments", carla);
ok((await roleOf(cook)).can_take_payments === false, "Kitchen loses any payment permission (legacy toggle cleared)");
ok((await roleOf(barista)).can_take_payments === true && (await roleOf(legacyAdmin)).can_take_payments === true, "every Barista and Boss takes payments");
ok((await db.query(`select 1 from roles where role='CASHIER'`)).rows.length === 0, "CASHIER removed from the roles table");
ok(await throws(() => db.query(`insert into employees(full_name,username,role) values ('New','newcash','CASHIER')`)), "a CASHIER account can no longer be created");
ok(await throws(() => db.query(`update employees set role='CASHIER' where id=$1`, [barista])), "nobody can be switched back to CASHIER");
ok(await throws(() => db.query(`update employees set can_take_payments=true where id=$1`, [cook])), "Kitchen can't be given payment permission (check constraint)");
ok(paysBefore === 1 && (await db.query(`select count(*)::int c from payments where recorded_by=$1`, [carlaId])).rows[0].c === 1, "payment history preserved: the cashier's payment still credits the same person");
ok((await db.query(`select count(*)::int c from staff_audit_log`)).rows[0].c === auditBefore, "audit history preserved");
ok(carla.preferred_language === "en", "preferred_language defaults to en");
await db.query(`update employees set preferred_language='es' where id=$1`, [carlaId]);
ok(await throws(() => db.query(`update employees set preferred_language='fr' where id=$1`, [carlaId])), "only en / es languages allowed");

// time clock
await db.query(`insert into employee_shifts(employee_id,station,started_at) values ($1,'KITCHEN',now())`, [cook]);
ok(await throws(() => db.query(`insert into employee_shifts(employee_id,station,started_at) values ($1,'KITCHEN',now())`, [cook])), "second open shift for the same employee rejected (no duplicate clock-in)");
ok(await throws(() => db.query(`insert into employee_shifts(employee_id,started_at,ended_at) values ($1,'2026-12-02T10:00:00Z','2026-12-02T09:00:00Z')`, [barista])), "clock-out before clock-in rejected");
const cols = (await db.query(`select column_name from information_schema.columns where table_name='employee_shifts'`)).rows.map((r) => r.column_name);
ok(["original_started_at", "original_ended_at", "corrected_at", "corrected_by", "correction_reason", "ended_by"].every((c) => cols.includes(c)), "correction columns present", cols);
ok((await db.query(`select count(*)::int c from employee_shifts where employee_id=$1 and ended_at is not null`, [cook])).rows[0].c === 1, "existing shift history preserved");

// modifiers
const grp = async (name) => (await db.query(`select g.id, g.name_es, g.min_select, g.max_select, array_agg(o.name_en order by o.sort) opts from modifier_groups g join modifier_options o on o.group_id=g.id where g.name_en=$1 group by g.id`, [name])).rows;
const meat = await grp("Meat"), eggs = await grp("Eggs"), bread = await grp("Bread");
ok(meat.length === 1 && meat[0].id === legacyMeat && JSON.stringify(meat[0].opts) === JSON.stringify(["Sausage", "Bacon", "Both (bacon & sausage)"]), "existing meat group renamed Meat with Sausage / Bacon / Both", meat);
ok(eggs.length === 1 && eggs[0].min_select === 1 && eggs[0].max_select === 1 && JSON.stringify(eggs[0].opts) === JSON.stringify(["Over Easy", "Medium", "Well Done", "Scrambled", "Poached"]), "Eggs group: required, single choice, 5 preparations", eggs);
ok(bread.length === 1 && bread[0].min_select === 1 && JSON.stringify(bread[0].opts) === JSON.stringify(["Multigrain Bread", "White Bread"]), "Bread group: required, Multigrain / White", bread);
ok((await db.query(`select count(*)::int c from modifier_groups where name_en in ('Eggs','Bread','Meat')`)).rows[0].c === 3, "re-run created no duplicate groups");
const linked = async (p) => (await db.query(`select g.name_en from product_modifier_groups l join modifier_groups g on g.id=l.group_id where l.product_id=$1 order by l.sort`, [P[p]])).rows.map((r) => r.name_en).join(",");
ok((await linked("The Canuck")) === "Meat,Eggs,Bread", "The Canuck: Meat, Eggs, Bread (in that order)", await linked("The Canuck"));
ok((await linked("Smashed Avocado")) === "Eggs,Bread", "Smashed Avocado: Eggs, Bread");
for (const p of ["French Omelette", "Shakshouka", "BLT Sandwich", "Deli Sandwich", "Veggie Sandwich", "Monte Cristo Sandwich"]) ok((await linked(p)).includes("Bread"), `${p} offers the bread choice`);
for (const p of ["Steak Sandwich", "French Toast", "Colombian"]) ok((await linked(p)) === "", `${p} (no sliced bread / fixed eggs) has no new groups`);
const bucket = (await db.query(`select public, file_size_limit, allowed_mime_types from storage.buckets where id='notification-sounds'`)).rows[0];
ok(bucket && bucket.file_size_limit === 3145728n || bucket?.file_size_limit == 3145728, "notification-sounds bucket limited to 3 MB", bucket);
ok(bucket && JSON.stringify(bucket.allowed_mime_types) === '["audio/mpeg"]', "notification-sounds bucket accepts audio/mpeg only", bucket);

section("RLS");
const users = { admin: crypto.randomUUID(), cook: crypto.randomUUID(), carla: crypto.randomUUID(), flagged: crypto.randomUUID(), gone: crypto.randomUUID() };
for (const id of Object.values(users)) await db.query(`insert into auth.users values ($1)`, [id]);
await db.query(`update employees set auth_user_id=$1 where id=$2`, [users.admin, legacyAdmin]);
await db.query(`update employees set auth_user_id=$1 where id=$2`, [users.cook, cook]);
await db.query(`update employees set auth_user_id=$1 where username='carla'`, [users.carla]);
await db.query(`update employees set auth_user_id=$1 where id=$2`, [users.flagged, barista]);
await db.query(`insert into employees(full_name,email,role,auth_user_id,active) values ('Gone','gone@x','KITCHEN',$1,false)`, [users.gone]);
await db.exec(`grant usage on schema public to anon, authenticated; grant select, insert, update, delete on all tables in schema public to anon, authenticated;`);
async function as(role, uid, sql) {
  await db.exec(`set role ${role}; select set_config('request.jwt.uid', '${uid ?? ""}', false);`);
  try { return (await db.query(sql)).rows; } catch { return "ERR"; } finally { await db.exec("reset role"); }
}
const n = (r) => (Array.isArray(r) ? r.length : r);
ok(n(await as("anon", null, "select * from account_tokens")) === 0, "anon cannot read account_tokens");
ok(n(await as("authenticated", users.admin, "select * from account_tokens")) === 0, "even the Boss cannot read account_tokens through the API (server only)");
ok(n(await as("anon", null, "select * from staff_audit_log")) === 0, "anon cannot read the audit log");
ok(n(await as("authenticated", users.cook, "select * from staff_audit_log")) === 0, "kitchen cannot read the audit log");
ok(n(await as("authenticated", users.admin, "select * from staff_audit_log")) === 1, "Boss reads the audit log");
ok(n(await as("anon", null, "select * from employees")) === 0, "anon cannot read employees");
const cookSees = await as("authenticated", users.cook, "select id from employees");
ok(Array.isArray(cookSees) && cookSees.length === 1 && cookSees[0].id === cook, "staff read only their own employee row", cookSees);
ok(n(await as("authenticated", users.gone, "select id from employees")) === 0, "deactivated staff read nothing");
ok(n(await as("authenticated", users.admin, "select id from employees")) >= 5, "Boss reads every employee");
ok(n(await as("authenticated", users.cook, "select * from payments")) === 0, "kitchen cannot read payments");
ok(n(await as("authenticated", users.carla, "select * from payments")) >= 1, "former cashier (now Barista) reads payments");
ok(n(await as("authenticated", users.flagged, "select * from payments")) >= 1, "Barista reads payments");
ok(n(await as("authenticated", users.cook, "select * from employee_shifts")) === 2 && n(await as("authenticated", users.flagged, "select * from employee_shifts")) === 0, "staff read only their own shifts");
ok(n(await as("authenticated", users.admin, "select * from employee_shifts")) >= 2, "Boss reads every shift");
ok(n(await as("authenticated", users.gone, "select * from payments")) === 0, "deactivated staff cannot read payments");
for (const [label, sql] of [
  ["cook promotes self to ADMIN", `update employees set role='ADMIN' where auth_user_id='${users.cook}' returning id`],
  ["cook resets own lockout", `update employees set failed_login_count=0, locked_until=null where auth_user_id='${users.cook}' returning id`],
  ["barista creates an account", `insert into employees(full_name,username,role) values ('Evil','evil','ADMIN') returning id`],
  ["cook edits own hours", `update employee_shifts set started_at=started_at - interval '3 hours' returning id`],
  ["cook clocks in through the API", `insert into employee_shifts(employee_id,started_at) values ('${cook}',now()) returning id`],
  ["cook deletes a shift", `delete from employee_shifts returning id`],
  ["cook changes own language through the API", `update employees set preferred_language='es' where auth_user_id='${users.cook}' returning id`],
  ["cook gives self payment permission", `update employees set can_take_payments=true where auth_user_id='${users.cook}' returning id`],
  ["Boss inserts a token directly", `insert into account_tokens(employee_id,kind,token_hash,expires_at) values ('${legacyAdmin}','RESET','zz',now()) returning id`],
  ["cook writes the audit log", `insert into staff_audit_log(action) values ('FAKE') returning id`],
  ["cook deletes audit entries", `delete from staff_audit_log returning id`],
  ["cook re-assigns order ownership", `update orders set handled_by='${cook}' returning id`],
]) {
  const r = await as("authenticated", label.startsWith("Boss") ? users.admin : label.startsWith("barista") ? users.flagged : users.cook, sql);
  ok(r === "ERR" || (Array.isArray(r) && r.length === 0), `blocked: ${label}`, r);
}
ok((await db.query(`select role from employees where id=$1`, [cook])).rows[0].role === "KITCHEN", "cook is still KITCHEN");
ok((await db.query(`select count(*)::int c from staff_audit_log`)).rows[0].c === auditBefore, "audit log untouched");

section("6/6 Menu options, station products, Promotions & Specials");
// Legacy milk group (before 6/6): "Regular milk" / "Oat milk" on the Latte.
const milkG = (await db.query(`insert into modifier_groups(name_en,name_es,kind,min_select,max_select) values ('Milk','Leche','milk',1,1) returning id`)).rows[0].id;
await db.query(`insert into modifier_options(group_id,name_en,name_es,price_delta_cents,is_default,sort) values ($1,'Regular milk','Leche regular',0,true,0),($1,'Oat milk','Leche de avena',50,false,1)`, [milkG]);
await db.query(`insert into product_modifier_groups(product_id,group_id,sort) values ($1,$2,2)`, [pb, milkG]);
await db.query(`update products set name_en='Latte' where id=$1`, [pb]);
const ordersBefore6 = (await db.query(`select count(*)::int c from orders`)).rows[0].c;
const itemsBefore6 = (await db.query(`select count(*)::int c from order_items`)).rows[0].c;
const paysBefore6 = (await db.query(`select count(*)::int c from payments`)).rows[0].c;
await db.exec(promos);
ok(true, "6/6 applied");
await db.exec(promos);
ok(true, "6/6 re-run safely (idempotent)");
ok((await db.query(`select count(*)::int c from orders`)).rows[0].c === ordersBefore6
  && (await db.query(`select count(*)::int c from order_items`)).rows[0].c === itemsBefore6
  && (await db.query(`select count(*)::int c from payments`)).rows[0].c === paysBefore6, "order, item and payment history untouched");
const perms = (await db.query(`select can_manage_products, can_manage_promotions from employees where id=$1`, [cook])).rows[0];
ok(perms.can_manage_products === true && perms.can_manage_promotions === false, "staff: may manage station products, promotions off until the Boss grants it", perms);
const prot = (await db.query(`select g.id, g.name_es, g.min_select, g.max_select, g.none_label_en, g.none_label_es, array_agg(o.name_en order by o.sort) opts from modifier_groups g join modifier_options o on o.group_id=g.id where g.name_en='Protein' group by g.id`)).rows;
ok(prot.length === 1 && prot[0].id === legacyMeat && prot[0].min_select === 0 && prot[0].max_select === 1, "Meat became the optional Protein group (same row, min 0, max 1)", prot);
ok(prot[0]?.none_label_en === "No protein" && prot[0]?.none_label_es === "Sin proteína", "Protein prints No protein / Sin proteína when nothing is chosen");
ok(JSON.stringify(prot[0]?.opts) === JSON.stringify(["Bacon", "Sausage", "Both (bacon & sausage)"]), "Protein options: Bacon, Sausage, Both", prot[0]?.opts);
const milks = (await db.query(`select name_en, name_es, price_delta_cents, is_default from modifier_options where group_id=$1 order by sort`, [milkG])).rows;
ok(JSON.stringify(milks.map((m) => m.name_en)) === JSON.stringify(["3.25% Milk", "Oat Milk", "Almond Milk", "Soy Milk"]), "milks: 3.25%, oat, almond, soy (renamed in place, not duplicated)", milks);
ok(milks[0].is_default && milks[1].price_delta_cents === 50 && milks[2].price_delta_cents === 0, "existing prices and default kept; new milks start at $0.00", milks);
const side = (await db.query(`select g.min_select, array_agg(o.name_en order by o.sort) opts, bool_or(o.is_default and o.name_en like 'Potatoes%') pdef from modifier_groups g join modifier_options o on o.group_id=g.id where g.name_en='Side' group by g.id`)).rows;
ok(side.length === 1 && side[0].min_select === 1 && side[0].pdef && side[0].opts[1] === "Yogurt instead of potatoes", "Side: potatoes (default) or yogurt instead — a substitution, exactly one", side);
const coffee = (await db.query(`select array_agg(o.name_en order by o.sort) opts from modifier_groups g join modifier_options o on o.group_id=g.id where g.name_en='Coffee' group by g.id`)).rows;
ok(coffee.length === 1 && coffee[0].opts.join("|") === "Regular (caffeinated)|Decaf (decaffeinated)", "Coffee: Regular / Decaf", coffee);
ok((await linked("The Canuck")) === "Protein,Eggs,Bread,Side", "The Canuck: Protein, Eggs, Bread, Side", await linked("The Canuck"));
ok((await linked("French Omelette")) === "Bread,Side", "French Omelette: Bread, Side", await linked("French Omelette"));
const latteGroups = (await db.query(`select g.name_en from product_modifier_groups l join modifier_groups g on g.id=l.group_id where l.product_id=$1 order by l.sort`, [pb])).rows.map((r) => r.name_en).join(",");
ok(latteGroups === "Coffee,Milk", "Latte: Coffee (first), Milk", latteGroups);
ok((await db.query(`select count(*)::int c from modifier_groups where name_en in ('Side','Coffee','Protein')`)).rows[0].c === 3, "re-run created no duplicate groups");
ok((await db.query(`select excluded_option_ids from product_modifier_groups limit 1`)).rows[0].excluded_option_ids.length === 0, "per-product option exclusions default to none");

// promotions: constraints
const promo = async (vals) => (await db.query(`insert into promotions(internal_name,title_en,title_es,pricing,pricing_value,active,starts_at,ends_at) values ($1,$1,$1,$2,$3,$4,$5,$6) returning id`, vals)).rows[0].id;
ok(await throws(() => promo(["bad", "PERCENT", 150, true, null, null])), "percent discount over 100 rejected");
ok(await throws(() => promo(["bad", "BOGUS", 0, true, null, null])), "unknown pricing kind rejected");
ok(await throws(() => promo(["bad", "AMOUNT", -5, true, null, null])), "negative discount rejected");
ok(await throws(() => promo(["bad", "PRICE", 1000, true, "2026-12-10T00:00:00Z", "2026-12-09T00:00:00Z"])), "end before start rejected");
const live = await promo(["Live", "PRICE", 1500, true, "2026-01-01T00:00:00Z", "2099-01-01T00:00:00Z"]);
const draft = await promo(["Draft", "PRICE", 1500, false, null, null]);
const expired = await promo(["Expired", "PERCENT", 10, true, "2025-01-01T00:00:00Z", "2025-02-01T00:00:00Z"]);
const later = await promo(["Scheduled", "AMOUNT", 100, true, "2098-01-01T00:00:00Z", null]);
for (const p of [live, draft, expired, later]) await db.query(`insert into promotion_products(promotion_id,product_id,sort) values ($1,$2,0),($1,$3,1)`, [p, pk, pb]);
ok(await throws(() => db.query(`delete from products where id=$1`, [pk])), "a product used by a promotion can't be hard-deleted");

// place_order v3 keeps the promotion snapshot
const snap = { id: live, bundle: crypto.randomUUID(), title_en: "Live", title_es: "Live", regular_cents: 1000, discount_cents: 143 };
const p3 = JSON.parse(payload(3)); p3.items[0].promotion_id = live; p3.items[0].promotion = snap; p3.items[0].unit_price_cents = 857; p3.items[0].line_total_cents = 857;
await db.query(`select place_order($1::jsonb)`, [JSON.stringify(p3)]);
const stored = (await db.query(`select promotion_id, promotion, unit_price_cents from order_items where promotion_id is not null`)).rows;
ok(stored.length === 1 && stored[0].promotion_id === live && stored[0].promotion.discount_cents === 143 && stored[0].unit_price_cents === 857, "place_order v3 stores promotion_id + snapshot with the sold price", stored);
ok((await db.query(`select count(*)::int c from order_items where promotion_id is null and order_id in (select id from orders where public_token='tok3')`)).rows[0].c === 1, "non-promo lines of the same order stay plain");
ok(await throws(() => db.query(`delete from promotions where id=$1`, [live])), "a promotion that was sold can't be hard-deleted (history)");

// RLS on promotions
await db.exec(`grant select, insert, update, delete on promotions, promotion_products to anon, authenticated;`);
const anonPromos = await as("anon", null, "select internal_name from promotions order by internal_name");
ok(Array.isArray(anonPromos) && anonPromos.length === 1 && anonPromos[0].internal_name === "Live", "customers see only the live promotion (no drafts, expired or scheduled)", anonPromos);
ok(n(await as("anon", null, "select * from promotion_products")) === 2, "customers see only the live promotion's products");
ok(n(await as("authenticated", users.cook, "select * from promotions")) === 4, "staff read every promotion");
for (const [label, who, sql] of [
  ["anon creates a promotion", null, `insert into promotions(internal_name,title_en,title_es) values ('x','x','x') returning id`],
  ["anon changes a promo price", null, `update promotions set pricing_value=1 returning id`],
  ["cook changes a promo price", users.cook, `update promotions set pricing_value=1 returning id`],
  ["cook activates a draft", users.cook, `update promotions set active=true where internal_name='Draft' returning id`],
  ["Boss writes promotions directly (server only)", users.admin, `insert into promotions(internal_name,title_en,title_es) values ('x','x','x') returning id`],
  ["cook adds a product to a promotion", users.cook, `insert into promotion_products(promotion_id,product_id) values ('${draft}','${pk}') returning id`],
  ["cook deletes a promotion", users.cook, `delete from promotions returning id`],
  ["cook grants self promotions permission", users.cook, `update employees set can_manage_promotions=true where auth_user_id='${users.cook}' returning id`],
]) {
  const r = await as(who ? "authenticated" : "anon", who, sql);
  ok(r === "ERR" || (Array.isArray(r) && r.length === 0), `blocked: ${label}`, r);
}
ok((await db.query(`select pricing_value from promotions where id=$1`, [live])).rows[0].pricing_value === 1500, "promo price unchanged after the blocked attempts");
const flyers = (await db.query(`select public, file_size_limit, allowed_mime_types from storage.buckets where id='promotion-flyers'`)).rows[0];
ok(flyers && Number(flyers.file_size_limit) === 6291456 && JSON.stringify(flyers.allowed_mime_types) === '["image/jpeg","image/png","image/webp"]', "promotion-flyers bucket: JPG/PNG/WebP up to 6 MB", flyers);
const pub = (await db.query(`select tablename from pg_publication_tables where pubname='supabase_realtime'`)).rows.map((r) => r.tablename);
ok(["promotions", "promotion_products", "modifier_groups", "product_modifier_groups", "modifier_options", "products"].every((t) => pub.includes(t)), "realtime publishes promotions and option tables", pub);
const popup = (await db.query(`select value from app_settings where key='promo_popup'`)).rows[0];
ok(popup && popup.value.mode === "once_per_session", "popup setting defaults to once per visit", popup);

section("7/7 Explicit API privileges");
await db.exec(grants); await db.exec(grants);
ok(true, "7/7 applied and re-run");
const priv = async (q, role, table, p) => (await q.query(`select has_table_privilege($1, $2, $3) v`, [role, "public." + table, p])).rows[0].v;
ok(await priv(db, "anon", "promotions", "SELECT") && !(await priv(db, "anon", "promotions", "INSERT")) && !(await priv(db, "authenticated", "orders", "UPDATE")), "browsers: read only (no insert/update), even after the broad test grant");
ok(await priv(db, "service_role", "orders", "INSERT") && await priv(db, "service_role", "promotions", "DELETE"), "server role: full access");
const noRls = (await db.query(`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity`)).rows;
ok(noRls.length === 0, "every public table has RLS enabled", noRls);
ok(n(await as("anon", null, "select internal_name from promotions")) === 1, "anon still reads the live promotion through RLS");

section("8/8 Initial setup: two primary Boss accounts");
await db.exec(setup); await db.exec(setup);
ok(true, "8/8 applied and re-run");
const st = (await db.query(`select * from initial_setup`)).rows;
ok(st.length === 1 && st[0].completed_at !== null && st[0].code_hash === null, "existing install with a Boss: setup is already closed", st[0]);
ok(!(await priv(db, "anon", "initial_setup", "SELECT")) && !(await priv(db, "authenticated", "initial_setup", "SELECT")) && !(await priv(db, "authenticated", "initial_setup", "UPDATE")), "browsers have no access to initial_setup");
ok(await priv(db, "service_role", "initial_setup", "UPDATE"), "the server can run the setup");
ok(await throws(() => db.query(`insert into initial_setup (id) values (2)`)), "initial_setup holds a single row");
ok(await throws(() => db.query(`update initial_setup set code_hash = 'plain-text-code'`)), "only a SHA-256 hex hash can be stored, never a plain code");
const boss1 = (await db.query(`insert into employees(full_name,email,username,role,can_take_payments,primary_admin_slot) values ('Boss One','b1@x','bossone','ADMIN',true,1) returning id`)).rows[0].id;
await db.query(`insert into employees(full_name,email,username,role,can_take_payments,primary_admin_slot) values ('Boss Two','b2@x','bosstwo','ADMIN',true,2)`);
ok(true, "two primary Boss accounts (slots 1 and 2)");
ok(await throws(() => db.query(`insert into employees(full_name,email,role,can_take_payments,primary_admin_slot) values ('Boss 3','b3@x','ADMIN',true,1)`)), "a second account in slot 1 is rejected (unique)");
ok(await throws(() => db.query(`insert into employees(full_name,email,role,can_take_payments,primary_admin_slot) values ('Boss 3','b3@x','ADMIN',true,3)`)), "slot 3 is rejected: exactly two primary Bosses");
ok(await throws(() => db.query(`insert into employees(full_name,email,role,primary_admin_slot) values ('Cook 2','c2@x','KITCHEN',1)`)), "only an ADMIN can hold a primary slot");
ok(await throws(() => db.query(`update employees set active = false where id = $1`, [boss1])), "a primary Boss can't be deactivated");
ok(await throws(() => db.query(`update employees set role = 'BARISTA' where id = $1`, [boss1])), "a primary Boss can't be demoted");
ok(n(await as("anon", null, "select id from employees")) === 0, "anon still can't read employees");
ok((await db.query(`select count(*)::int c from orders`)).rows[0].c > 0 && (await db.query(`select count(*)::int c from employees where primary_admin_slot is null`)).rows[0].c >= 3, "orders and existing staff untouched");

section("9/9 Order acceptance, cancellation review, preparation estimate, web push");
const accBefore = (await db.query(`select id from orders where id in (select order_id from station_tickets where accepted_at is not null) limit 1`)).rows;
const totalsBefore = (await db.query(`select sum(total_cents)::int s, count(*)::int c from orders`)).rows[0];
const paysBefore9 = (await db.query(`select count(*)::int c from payments`)).rows[0].c;
await db.exec(flow); await db.exec(flow);
ok(true, "9/9 applied and re-run");
const after9 = (await db.query(`select sum(total_cents)::int s, count(*)::int c from orders`)).rows[0];
ok(after9.s === totalsBefore.s && after9.c === totalsBefore.c && (await db.query(`select count(*)::int c from payments`)).rows[0].c === paysBefore9, "orders and payments untouched (count and totals)");
if (accBefore.length) {
  const acc = (await db.query(`select o.accepted_at, (select min(accepted_at) from station_tickets where order_id=o.id) t from orders o where o.id=$1`, [accBefore[0].id])).rows[0];
  ok(acc.accepted_at !== null && +acc.accepted_at === +acc.t, "backfill: acceptance = first ticket accepted", acc);
}
ok((await db.query(`select count(*)::int c from orders where refund_review`)).rows[0].c === 0, "no order flagged for refund review by the migration");
ok((await db.query(`select value from app_settings where key='default_prep_minutes'`)).rows[0]?.value === 15, "default preparation estimate: 15 minutes");
const o9 = (await db.query(`select id from orders limit 1`)).rows[0].id;
ok(await throws(() => db.query(`update orders set prep_minutes = 7 where id=$1`, [o9])), "estimate must be a multiple of 5");
ok(await throws(() => db.query(`update orders set prep_minutes = 0 where id=$1`, [o9])), "estimate can't be 0 or negative");
ok(await throws(() => db.query(`update orders set prep_minutes = 245 where id=$1`, [o9])), "estimate is capped at 240 minutes");
await db.query(`update orders set prep_minutes = 20 where id=$1`, [o9]);
ok(true, "a valid estimate (20 min) is accepted");
ok(await throws(() => db.query(`update orders set cancel_reason = repeat('x', 301) where id=$1`, [o9])), "cancellation reason is limited to 300 characters");
ok(await throws(() => db.query(`update payments set received_cents = -1`)), "cash received can't be negative");
await db.query(`insert into push_subscriptions(order_id, endpoint, p256dh, auth) values ($1, 'https://fcm.googleapis.com/fcm/send/x', $2, 'authauthauth')`, [o9, "p".repeat(40)]);
ok(await throws(() => db.query(`insert into push_subscriptions(order_id, endpoint, p256dh, auth) values ($1, 'https://fcm.googleapis.com/fcm/send/x', $2, 'authauthauth')`, [o9, "p".repeat(40)])), "one subscription per order and endpoint");
ok(await throws(() => db.query(`insert into push_subscriptions(order_id, endpoint, p256dh, auth) values ($1, 'http://evil.test/x', $2, 'authauthauth')`, [o9, "p".repeat(40)])), "push endpoints must be https");
await db.query(`insert into push_config(vapid_public_key, vapid_private_key) values ('pub','priv')`);
ok(await throws(() => db.query(`insert into push_config(id, vapid_public_key, vapid_private_key) values (2,'a','b')`)), "push_config holds a single key pair");
for (const tbl of ["push_subscriptions", "push_config"]) {
  ok(n(await as("anon", null, `select * from ${tbl}`)) === "ERR" || n(await as("anon", null, `select * from ${tbl}`)) === 0, `anon cannot read ${tbl}`);
  const bossRead = await as("authenticated", users.admin, `select * from ${tbl}`);
  ok(bossRead === "ERR" || bossRead.length === 0, `even the Boss cannot read ${tbl} through the API (server only)`);
  ok(!(await priv(db, "anon", tbl, "SELECT")) && !(await priv(db, "authenticated", tbl, "SELECT")) && !(await priv(db, "authenticated", tbl, "INSERT")), `browsers have no privileges on ${tbl}`);
}
ok(n(await as("anon", null, "select * from orders")) === 0, "anon still can't read orders (cancel reasons, estimates)");
const rr = await as("authenticated", users.cook, `update orders set refund_review=false, prep_minutes=60 returning id`);
ok(rr === "ERR" || rr.length === 0, "blocked: staff change estimate or refund review through the API (server only)", rr);

section("10/10 Personal notification sounds");
const settingsBefore = (await db.query(`select key, value::text v from app_settings order by key`)).rows;
await db.exec(sounds); await db.exec(sounds);
ok(true, "10/10 applied and re-run");
ok(JSON.stringify((await db.query(`select key, value::text v from app_settings order by key`)).rows) === JSON.stringify(settingsBefore), "restaurant settings (default sound included) untouched");
const sp = (id) => `staff/${id}/${crypto.randomUUID()}.mp3`;
await db.query(`insert into employee_sound_settings(employee_id) values ($1)`, [barista]);
const defRow = (await db.query(`select volume_pct, muted, sound_path from employee_sound_settings where employee_id=$1`, [barista])).rows[0];
ok(defRow.volume_pct === 80 && defRow.muted === false && defRow.sound_path === null, "defaults: volume 80 %, not muted, no personal sound (restaurant default plays)", defRow);
await db.query(`update employee_sound_settings set sound_path=$2, sound_name='bar.mp3', sound_bytes=32000, sound_duration_ms=2000 where employee_id=$1`, [barista, sp(barista)]);
await db.query(`insert into employee_sound_settings(employee_id, sound_path, sound_name, sound_bytes, sound_duration_ms, volume_pct) values ($1,$2,'cook.mp3',40000,3000,55)`, [cook, sp(cook)]);
const two = (await db.query(`select employee_id, sound_name from employee_sound_settings order by sound_name`)).rows;
ok(two.length === 2 && two[0].sound_name === "bar.mp3" && two[1].sound_name === "cook.mp3", "Barista and Kitchen each keep their own sound");
ok(await throws(() => db.query(`insert into employee_sound_settings(employee_id) values ($1)`, [cook])), "one settings row per employee");
ok(await throws(() => db.query(`update employee_sound_settings set sound_bytes = 3145729 where employee_id=$1`, [cook])), "a sound can't exceed 3 MB");
ok(await throws(() => db.query(`update employee_sound_settings set sound_duration_ms = 6000 where employee_id=$1`, [cook])), "a sound can't exceed 5 seconds");
ok(await throws(() => db.query(`update employee_sound_settings set volume_pct = 101 where employee_id=$1`, [cook])), "volume is 0–100");
ok(await throws(() => db.query(`update employee_sound_settings set sound_path = '../../etc/passwd' where employee_id=$1`, [cook])), "sound paths must be staff/<uuid>/<uuid>.mp3");
ok(await throws(() => db.query(`update employee_sound_settings set sound_name = null where employee_id=$1`, [cook])), "a sound is fully described or absent");
await db.query(`update employee_sound_settings set sound_path=null, sound_name=null, sound_bytes=null, sound_duration_ms=null where employee_id=$1`, [cook]);
ok(true, "restore default: clearing all sound fields is allowed");
const bk = (await db.query(`select public, file_size_limit::int l, allowed_mime_types m from storage.buckets where id='staff-sounds'`)).rows[0];
ok(bk && bk.public === false && bk.l === 3145728 && bk.m.join() === "audio/mpeg", "staff-sounds bucket is private, 3 MB, MP3 only", bk);
ok(n(await as("anon", null, `select * from employee_sound_settings`)) === "ERR" || n(await as("anon", null, `select * from employee_sound_settings`)) === 0, "anon cannot read personal sounds");
const ownRead = await as("authenticated", users.cook, `select * from employee_sound_settings`);
ok(ownRead === "ERR" || ownRead.length === 0, "no employee reads sound settings through the API (server only)");
const xw = await as("authenticated", users.cook, `update employee_sound_settings set volume_pct = 1 returning employee_id`);
ok(xw === "ERR" || xw.length === 0, "blocked: Kitchen changing anyone's sound through the API");
ok(!(await priv(db, "anon", "employee_sound_settings", "SELECT")) && !(await priv(db, "authenticated", "employee_sound_settings", "SELECT")) && !(await priv(db, "authenticated", "employee_sound_settings", "UPDATE")), "browsers have no privileges on employee_sound_settings");
const gone = (await db.query(`insert into employees(full_name,email,role) values ('Temp','temp@x','KITCHEN') returning id`)).rows[0].id;
await db.query(`insert into employee_sound_settings(employee_id, volume_pct) values ($1, 30)`, [gone]);
await db.query(`delete from employees where id=$1`, [gone]);
ok(n((await db.query(`select * from employee_sound_settings where employee_id=$1`, [gone])).rows) === 0, "settings follow the employee (cascade)");


section("11/11 Daily order numbers, table settlements, staff push, coffee options");
// Like production: milks 3.25% (default) / Oat +50 / Almond / Soy, no "Regular".
await db.query(`update modifier_options set name_en='3.25% Milk', name_es='Leche 3.25%' where group_id=$1 and name_en='Regular milk'`, [milkG]);
await db.query(`update modifier_options set name_en='Oat Milk' where group_id=$1 and name_en='Oat milk'`, [milkG]);
await db.query(`delete from modifier_options where group_id=$1 and name_en not in ('3.25% Milk','Oat Milk')`, [milkG]);
await db.query(`insert into modifier_options(group_id,name_en,name_es,price_delta_cents,sort) values ($1,'Almond Milk','Leche de almendra',0,2),($1,'Soy Milk','Leche de soya',0,3)`, [milkG]);
// Existing orders belong to an earlier day (Toronto), with their original numbers.
await db.query(`update orders set created_at = '2026-12-01T15:00:00Z'`);
const before11 = (await db.query(`select id, order_number, total_cents from orders order by id`)).rows;
const pays11 = (await db.query(`select count(*)::int c from payments`)).rows[0].c;
await db.exec(daily); await db.exec(daily);
ok(true, "11/11 applied and re-run");
const after11 = (await db.query(`select id, order_number, total_cents, business_date::text bd from orders order by id`)).rows;
ok(JSON.stringify(after11.map((o) => [o.id, o.order_number, o.total_cents])) === JSON.stringify(before11.map((o) => [o.id, o.order_number, o.total_cents])) && (await db.query(`select count(*)::int c from payments`)).rows[0].c === pays11, "existing orders keep their id, number and totals; payments untouched");
ok(after11.every((o) => o.bd === "2026-12-01"), "business_date backfilled from created_at in America/Toronto", after11.map((o) => o.bd));
const maxOld = Math.max(...before11.map((o) => o.order_number));
ok((await db.query(`select last_number from daily_order_counters where business_date='2026-12-01'`)).rows[0]?.last_number === maxOld, "counter seeded with the existing day's highest number");
ok((await db.query(`select count(*)::int c from pg_constraint where conname='orders_order_number_key'`)).rows[0].c === 0, "the old global unique number is gone");
const late = (await db.query(`select (('2026-12-17 04:30:00+00'::timestamptz) at time zone 'America/Toronto')::date::text d, (('2026-12-17 05:00:00+00'::timestamptz) at time zone 'America/Toronto')::date::text e`)).rows[0];
ok(late.d === "2026-12-16" && late.e === "2026-12-17", "Toronto midnight: 11:30 PM stays on the 16th, 12:00 AM is the 17th", late);
const today = (await db.query(`select ((now() at time zone 'America/Toronto')::date)::text d`)).rows[0].d;
const place = async (n) => (await db.query(`select place_order($1::jsonb) r`, [payload("d" + n)])).rows[0].r;
const placed = [];
for (let i = 0; i < 5; i++) placed.push(await place(i));
const nums = (await db.query(`select order_number, business_date::text bd from orders where business_date = $1::date order by order_number`, [today])).rows;
ok(nums.map((x) => x.order_number).join() === "101,102,103,104,105", "today starts at #101 and counts up with no gaps or repeats", nums);
ok(nums.every((x) => x.bd === today), "new orders store today's business date");
ok(await throws(() => db.query(`update orders set order_number = 101 where business_date = $1::date and order_number = 102`, [today])), "a number can't repeat within a business day");
ok((await db.query(`select count(*)::int c from orders where order_number = 101`)).rows[0].c === 2, "#101 exists on both days (numbers reset daily, history kept)");
const dupPayload = payload("dup");
const r1 = (await db.query(`select place_order($1::jsonb) r`, [dupPayload])).rows[0].r;
const r2 = (await db.query(`select place_order($1::jsonb) r`, [dupPayload])).rows[0].r;
ok(JSON.stringify(r1).includes("106") && (await db.query(`select last_number from daily_order_counters where business_date=$1::date`, [today])).rows[0].last_number === 106 && r2.duplicate === true, "a retried order (same request id) gets no second number", { r1, r2 });
await db.query(`delete from daily_order_counters where business_date = $1::date`, [today]);
await db.query(`insert into daily_order_counters(business_date,last_number) values ($1::date, 106)`, [today]);
ok(await throws(() => db.query(`insert into daily_order_counters(business_date,last_number) values ('2026-12-02', 5)`)), "counters can't go below 100");
ok((await db.query(`select details from order_activity where action='ORDER_PLACED' order by created_at desc limit 1`)).rows[0]?.details?.includes(today), "activity log records the business date and number");

// Settlements
const ids = (await db.query(`select id, order_number, subtotal_cents, tax_cents from orders where business_date=$1::date order by order_number`, [today])).rows;
const [s1, s2, s3] = ids;
const req = crypto.randomUUID();
const settle = (r, os, m, rec) => db.query(`select settle_orders($1::uuid, $2::uuid[], $3, $4, $5, 'test') r`, [r, os.map((o) => o.id), m, rec, barista]);
const exact = s1.subtotal_cents + s1.tax_cents + s2.subtotal_cents + s2.tax_cents;
const cash = Math.round(exact / 5) * 5;
const res = (await settle(req, [s1, s2], "CASH", 5000)).rows[0].r;
ok(res.duplicate === false && res.settlement.total_cents === cash && res.settlement.rounding_cents === cash - exact && res.settlement.received_cents === 5000, "cash settlement: combined amount rounded once to 5¢, received recorded", res.settlement);
const sp11 = (await db.query(`select o.order_number, o.payment_status, p.amount_cents, p.rounding_cents, p.settlement_id, p.tax_cents, p.recorded_by from orders o left join payments p on p.order_id=o.id and p.kind='PAYMENT' where o.id = any($1::uuid[]) order by o.order_number`, [[s1.id, s2.id, s3.id]])).rows;
ok(sp11[0].payment_status === "PAID" && sp11[1].payment_status === "PAID" && sp11[2].payment_status === "PENDING", "selected orders paid; the unselected one stays unpaid", sp11);
ok(sp11[0].settlement_id === res.settlement.id && sp11[1].settlement_id === res.settlement.id && sp11[0].recorded_by === barista, "each order has its own payment row, linked to the settlement, attributed to the employee");
ok(sp11[0].amount_cents + sp11[1].amount_cents === cash && sp11[0].rounding_cents === 0 && sp11[1].rounding_cents === cash - exact, "allocation adds up; rounding only on the highest number");
ok(sp11[0].tax_cents === s1.tax_cents && sp11[1].tax_cents === s2.tax_cents, "HST kept on cash payments");
const again = (await settle(req, [s1, s2], "CASH", 5000)).rows[0].r;
ok(again.duplicate === true && (await db.query(`select count(*)::int c from payments where order_id = any($1::uuid[])`, [[s1.id, s2.id]])).rows[0].c === 2, "retrying the same settlement never pays twice");
ok(await throws(() => settle(crypto.randomUUID(), [s2, s3], "CARD", null)), "a settlement including an already-paid order is refused");
ok((await db.query(`select payment_status from orders where id=$1`, [s3.id])).rows[0].payment_status === "PENDING" && (await db.query(`select count(*)::int c from payment_settlements`)).rows[0].c === 1, "…and records nothing at all (atomic)");
ok(await throws(() => settle(crypto.randomUUID(), [s3], "CASH", 1)), "cash received below the amount due is refused");
const card = (await settle(crypto.randomUUID(), [s3], "CARD", null)).rows[0].r;
ok(card.settlement.total_cents === s3.subtotal_cents + s3.tax_cents && card.settlement.rounding_cents === 0, "card settlement: exact cents");
ok((await db.query(`select count(*)::int c from order_activity where action='TABLE_SETTLEMENT'`)).rows[0].c === 3, "every settled order logs TABLE_SETTLEMENT");
ok(await throws(() => db.query(`insert into payment_settlements(client_request_id,method,order_ids,subtotal_cents,tax_cents,rounding_cents,total_cents,received_cents) values (gen_random_uuid(),'CASH','{}',0,0,0,0,0)`)), "a settlement needs at least one order");

// Staff push
const ep = "https://fcm.googleapis.com/fcm/send/staff1";
await db.query(`insert into staff_push_subscriptions(employee_id,station,endpoint,p256dh,auth) values ($1,'BARISTA',$2,$3,'authauthauth')`, [barista, ep, "p".repeat(40)]);
ok(await throws(() => db.query(`insert into staff_push_subscriptions(employee_id,station,endpoint,p256dh,auth) values ($1,'KITCHEN',$2,$3,'authauthauth')`, [cook, ep, "p".repeat(40)])), "a device belongs to one employee (unique endpoint)");
ok(await throws(() => db.query(`insert into staff_push_subscriptions(employee_id,station,endpoint,p256dh,auth) values ($1,'KITCHEN','http://x.test/a',$2,'authauthauth')`, [cook, "p".repeat(40)])), "staff push endpoints must be https");
ok(await throws(() => db.query(`insert into staff_push_subscriptions(employee_id,station,endpoint,p256dh,auth) values ($1,'CASHIER','https://fcm.googleapis.com/x2',$2,'authauthauth')`, [cook, "p".repeat(40)])), "station must be KITCHEN or BARISTA");
for (const tbl of ["payment_settlements", "staff_push_subscriptions", "daily_order_counters"]) {
  const bossRead = await as("authenticated", users.admin, `select * from ${tbl}`);
  ok((bossRead === "ERR" || bossRead.length === 0) && !(await priv(db, "anon", tbl, "SELECT")) && !(await priv(db, "authenticated", tbl, "SELECT")) && await priv(db, "service_role", tbl, "INSERT"), `${tbl}: server only (no browser access, even for the Boss)`);
}
ok(!(await db.query(`select has_function_privilege('anon','settle_orders(uuid,uuid[],text,int,uuid,text)','EXECUTE') v`)).rows[0].v && !(await db.query(`select has_function_privilege('authenticated','settle_orders(uuid,uuid[],text,int,uuid,text)','EXECUTE') v`)).rows[0].v, "browsers can't call settle_orders");

// Coffee options
const milk11 = (await db.query(`select name_en, name_es, price_delta_cents, is_default from modifier_options where group_id=$1 order by sort`, [milkG])).rows;
ok(milk11[0].name_en === "Regular Milk" && milk11[0].price_delta_cents === 0 && milk11[0].is_default && milk11.filter((m) => m.is_default).length === 1, "Regular Milk added first, free, the only default", milk11);
ok(milk11.filter((m) => m.name_en !== "Regular Milk").every((m) => m.price_delta_cents === 50) && milk11.length === 5, "3.25%, Oat, Almond and Soy are +$0.50", milk11);
ok(milk11.find((m) => m.name_en === "3.25% Milk").name_es === "Leche entera 3.25%", "3.25% reads naturally in Spanish");
const flav = (await db.query(`select g.min_select, g.max_select, g.name_es, array_agg(o.name_en order by o.sort) opts, sum(o.price_delta_cents)::int p from modifier_groups g join modifier_options o on o.group_id=g.id where g.name_en='Coffee flavour' group by g.id`)).rows;
ok(flav.length === 1 && flav[0].min_select === 0 && flav[0].max_select === 1 && flav[0].opts.join() === "Hazelnut,Vanilla,Caramel,Pistachio,Banana,Sugar-Free Caramel,Salted Caramel" && flav[0].p === 0, "one optional coffee flavour group, 7 flavours, no charge yet", flav);
const latte11 = (await db.query(`select g.name_en, l.sort from product_modifier_groups l join modifier_groups g on g.id=l.group_id where l.product_id=$1 order by l.sort`, [pb])).rows;
ok(latte11.some((g) => g.name_en === "Coffee flavour"), "Latte offers the flavours", latte11);
ok(latte11.findIndex((g) => g.name_en === "Coffee flavour") < latte11.findIndex((g) => g.name_en === "Milk"), "flavour comes before milk", latte11);
ok((await db.query(`select count(*)::int c from modifier_options where name_en='Regular Milk'`)).rows[0].c === 1, "re-run added no second Regular Milk");
ok((await db.query(`select count(*)::int c from modifier_options where archived_at is not null`)).rows[0].c === 0 && (await db.query(`select count(*)::int c from employees where can_edit_prices`)).rows[0].c === 0, "no option archived; nobody can change prices until the Boss allows it");

section("12/12 Optional HST on cash payments");
const pays12 = (await db.query(`select id, kind, method, amount_cents, subtotal_cents, tax_cents, rounding_cents, recorded_by from payments order by id`)).rows;
const paid12 = (await db.query(`select id, subtotal_cents, tax_cents, total_cents, paid_amount_cents, payment_status from orders where payment_status <> 'PENDING' order by id`)).rows;
const act12 = (await db.query(`select count(*)::int c from order_activity`)).rows[0].c;
await db.exec(cashTax);
await db.exec(cashTax); // re-runnable
const pays12b = (await db.query(`select id, kind, method, amount_cents, subtotal_cents, tax_cents, rounding_cents, recorded_by, tax_applied, tax_waived_cents, tax_waived_by, tax_waived_reason from payments order by id`)).rows;
ok(pays12.length > 0 && JSON.stringify(pays12b.map(({ tax_applied, tax_waived_cents, tax_waived_by, tax_waived_reason, ...r }) => r)) === JSON.stringify(pays12), `existing payments untouched (${pays12.length} rows)`);
ok(pays12b.every((p) => p.tax_applied === true && p.tax_waived_cents === 0 && p.tax_waived_by === null && p.tax_waived_reason === null), "existing payments are marked as taxed, nothing waived");
ok(JSON.stringify((await db.query(`select id, subtotal_cents, tax_cents, total_cents, paid_amount_cents, payment_status from orders where payment_status <> 'PENDING' order by id`)).rows) === JSON.stringify(paid12), "historical paid orders unchanged");
ok((await db.query(`select count(*)::int c from order_activity`)).rows[0].c === act12, "migration writes no activity");
ok((await db.query(`select count(*)::int c from orders where tax_waived_cents <> 0`)).rows[0].c === 0, "no order has tax removed by the migration");

// An order like the brief's example: $3.75 + $0.49 HST.
const newOrder12 = async (n, sub = 375, tax = 49) => {
  const id = (await db.query(`select (place_order($1::jsonb)->'order'->>'id') id`, [payload(n)])).rows[0].id;
  await db.query(`update orders set subtotal_cents=$2::int, tax_cents=$3::int, total_cents=$2::int+$3::int where id=$1`, [id, sub, tax]);
  return id;
};
const v2 = (o, m, tip, rnd, tot, apply, reason, emp = barista) =>
  db.query(`select confirm_payment_v2($1::uuid, $2, $3, $4, $5, $6, 'n', $7, $8) r`, [o, m, tip, rnd, tot, emp, apply, reason]);
const ord12 = async (id) => (await db.query(`select subtotal_cents, tax_cents, tax_waived_cents, tax_waived_by, tax_waived_reason, rounding_cents, total_cents, paid_amount_cents, payment_status, paid_method from orders where id=$1`, [id])).rows[0];
const pay12 = async (id) => (await db.query(`select * from payments where order_id=$1 and kind='PAYMENT'`, [id])).rows;

const cw = await newOrder12(1201);
ok(await throws(() => v2(cw, "CASH", 0, 0, 424, true, null)), "cash with tax: an unrounded total is rejected (server recomputes)");
ok(await throws(() => v2(cw, "CASH", 0, 1, 375, true, null)), "cash with tax: a total without the tax is rejected");
ok((await ord12(cw)).payment_status === "PENDING", "rejected attempts change nothing");
await v2(cw, "CASH", 0, 1, 425, true, null);
let r12 = await ord12(cw), p12 = await pay12(cw);
ok(r12.tax_cents === 49 && r12.rounding_cents === 1 && r12.total_cents === 425 && r12.tax_waived_cents === 0 && r12.payment_status === "PAID", "cash with HST: $3.75 + $0.49 = $4.24 → $4.25 (rounding +1¢)", r12);
ok(p12.length === 1 && p12[0].tax_applied && p12[0].tax_cents === 49 && p12[0].amount_cents === 425, "payment row: tax applied, $0.49 HST, $4.25 collected", p12[0]);

const cn = await newOrder12(1202);
ok(await throws(() => v2(cn, "CASH", 0, 0, 375, false, null)), "no tax without a reason is rejected");
ok(await throws(() => v2(cn, "CASH", 0, 0, 375, false, " ")), "a blank reason is rejected");
ok(await throws(() => v2(cn, "CASH", 0, 1, 425, false, "Exempt customer")), "no tax with the taxed total is rejected");
await v2(cn, "CASH", 0, 0, 375, false, "Exempt customer");
r12 = await ord12(cn); p12 = await pay12(cn);
ok(r12.subtotal_cents === 375 && r12.tax_cents === 0 && r12.tax_waived_cents === 49 && r12.rounding_cents === 0 && r12.total_cents === 375, "cash without HST: subtotal kept $3.75, HST $0.00, total $3.75, $0.49 recorded as removed", r12);
ok(r12.tax_waived_by === barista && r12.tax_waived_reason === "Exempt customer", "order records who removed the tax and why");
ok(p12[0].tax_applied === false && p12[0].tax_cents === 0 && p12[0].tax_waived_cents === 49 && p12[0].tax_waived_by === barista && p12[0].amount_cents === 375 && p12[0].subtotal_cents === 375, "payment row: no tax, $0.49 waived, employee, $3.75 collected", p12[0]);
const taxAct = (await db.query(`select employee_id, details, created_at from order_activity where order_id=$1 and action='TAX_REMOVED'`, [cn])).rows;
ok(taxAct.length === 1 && taxAct[0].employee_id === barista && /49¢/.test(taxAct[0].details) && /Exempt customer/.test(taxAct[0].details) && taxAct[0].created_at, "audit: TAX_REMOVED with employee, order, time, amount and reason", taxAct);
ok((await db.query(`select count(*)::int c from order_activity where order_id=$1 and action='TAX_REMOVED'`, [cw])).rows[0].c === 0, "no TAX_REMOVED event when tax was charged");

const cr = await newOrder12(1203, 377, 49); // 4.26 with tax → 4.25 ; 3.77 without → 3.75
await v2(cr, "CASH", 0, -2, 375, false, "Exempt");
r12 = await ord12(cr);
ok(r12.total_cents === 375 && r12.rounding_cents === -2, "no tax still uses cash rounding: $3.77 → $3.75", r12);

const cc = await newOrder12(1204);
ok(await throws(() => v2(cc, "CARD", 0, 0, 375, false, "Try")), "card with no tax is rejected by the database");
ok(await throws(() => v2(cc, "CARD", 0, 1, 425, true, null)), "card never gets cash rounding");
await v2(cc, "CARD", 100, 0, 524, true, null);
r12 = await ord12(cc); p12 = await pay12(cc);
ok(r12.tax_cents === 49 && r12.total_cents === 524 && p12[0].tax_applied && p12[0].tip_cents === 100, "card: HST always charged, exact cents + terminal tip", r12);

ok(await throws(() => v2(cn, "CASH", 0, 0, 375, false, "again")), "duplicate confirmation of the same order is refused");
ok(await throws(() => v2(cw, "CASH", 0, 1, 425, true, null)), "duplicate (taxed) confirmation is refused");
const cd = await newOrder12(1205);
await db.query(`select confirm_payment($1::uuid, 'CASH', 0, 1, 425, $2, 'old path')`, [cd, barista]);
ok(await throws(() => v2(cd, "CASH", 0, 0, 375, false, "late")), "an order paid through the old function can't be paid again with no tax");
ok((await pay12(cd)).length === 1 && (await pay12(cn)).length === 1 && (await pay12(cw)).length === 1, "still exactly one payment per order");
ok(await throws(() => db.query(`insert into payments (order_id, kind, method, amount_cents, subtotal_cents, tax_cents, tip_cents, rounding_cents, recorded_by, tax_applied) values ($1,'REFUND','CARD',375,375,0,0,0,$2,false)`, [cc, barista])), "a card row can't be marked tax-free (constraint)");

// Refund of a no-tax payment mirrors what was collected.
await db.query(`select refund_payment($1::uuid, $2, 'test refund')`, [cn, legacyAdmin]);
const ref12 = (await db.query(`select amount_cents, tax_cents from payments where order_id=$1 and kind='REFUND'`, [cn])).rows[0];
ok(ref12.amount_cents === 375 && ref12.tax_cents === 0, "refund of a no-tax payment returns $3.75 with no HST", ref12);

const ct = await newOrder12(1206, 500, 0);
ok(await throws(() => v2(ct, "CASH", 0, 0, 500, false, "nothing")), "an order without tax has nothing to remove");
ok(!(await db.query(`select has_function_privilege('anon','confirm_payment_v2(uuid,text,int,int,int,uuid,text,boolean,text)','EXECUTE') v`)).rows[0].v && !(await db.query(`select has_function_privilege('authenticated','confirm_payment_v2(uuid,text,int,int,int,uuid,text,boolean,text)','EXECUTE') v`)).rows[0].v, "browsers can't call confirm_payment_v2");
ok(await priv(db, "service_role", "payments", "SELECT") && (await db.query(`select has_function_privilege('service_role','confirm_payment_v2(uuid,text,int,int,int,uuid,text,boolean,text)','EXECUTE') v`)).rows[0].v, "the server can call it");

section("13/13 Order type for the BAR QR code");
const ord13 = (await db.query(`select id, order_number, table_name, status, subtotal_cents, tax_cents, total_cents, payment_status from orders order by id`)).rows;
const tk13 = (await db.query(`select count(*)::int c from station_tickets`)).rows[0].c;
await db.exec(barType);
await db.exec(barType); // re-runnable
ok(JSON.stringify((await db.query(`select id, order_number, table_name, status, subtotal_cents, tax_cents, total_cents, payment_status from orders order by id`)).rows) === JSON.stringify(ord13), `existing orders unchanged (${ord13.length} rows)`);
ok((await db.query(`select count(*)::int c from orders where order_type is not null`)).rows[0].c === 0, "historical orders keep order_type = null");
const barTable = (await db.query(`insert into dining_tables(number,name,code) values (90,'BAR','barqr1') returning id`)).rows[0].id;
const barPayload = (n, type) => { const p = JSON.parse(payload(n)); p.order.table_id = barTable; p.order.table_name = "BAR"; if (type !== undefined) p.order.order_type = type; return JSON.stringify(p); };
const placed13 = async (pl) => (await db.query(`select place_order($1::jsonb) r`, [pl])).rows[0].r.order;
const take = await placed13(barPayload(1301, "TAKEAWAY"));
const here = await placed13(barPayload(1302, "DINE_IN"));
ok(take.order_type === "TAKEAWAY" && here.order_type === "DINE_IN", "place_order stores TAKEAWAY and DINE_IN", [take.order_type, here.order_type]);
ok(take.id !== here.id && take.order_number !== here.order_number && take.table_name === "BAR", "two BAR customers → two independent orders, both on BAR (no merge)");
ok((await db.query(`select count(*)::int c from station_tickets where order_id in ($1,$2)`, [take.id, here.id])).rows[0].c === 4, "each BAR order gets its own station tickets");
const reg = await placed13(payload(1303));
ok(reg.order_type === null && reg.table_name === "Table 1", "regular table order → order_type null");
ok(await throws(() => placed13(barPayload(1304, "DELIVERY"))), "anything but DINE_IN / TAKEAWAY is rejected by the database");
ok((await placed13(barPayload(1305, ""))).order_type === null, "empty value stored as null");
ok((await db.query(`select count(*)::int c from station_tickets`)).rows[0].c === tk13 + 8, "only the 4 new orders added tickets (2 stations each); nothing else touched");
ok(!(await db.query(`select has_function_privilege('anon','place_order(jsonb)','EXECUTE') v`)).rows[0].v && (await db.query(`select has_function_privilege('service_role','place_order(jsonb)','EXECUTE') v`)).rows[0].v, "place_order stays server-only");

section("14/14 Kitchen printing (devices + print queue)");
const ord14 = JSON.stringify((await db.query(`select * from orders order by id`)).rows);
const tk14 = JSON.stringify((await db.query(`select * from station_tickets order by id`)).rows);
const it14 = JSON.stringify((await db.query(`select * from order_items order by id`)).rows);
const pay14 = JSON.stringify((await db.query(`select * from payments order by id`)).rows);
await db.exec(printing);
await db.exec(printing); // re-runnable
ok(JSON.stringify((await db.query(`select * from orders order by id`)).rows) === ord14 && JSON.stringify((await db.query(`select * from station_tickets order by id`)).rows) === tk14 && JSON.stringify((await db.query(`select * from order_items order by id`)).rows) === it14 && JSON.stringify((await db.query(`select * from payments order by id`)).rows) === pay14, "orders, tickets, items and payments unchanged");
const dev = (await db.query(`insert into print_devices(name) values ('Kitchen printer') returning *`)).rows[0];
ok(dev.station === "KITCHEN" && dev.paper_width_mm === 80 && dev.auto_print === true && dev.encoding === "PC850" && dev.language === "en", "device defaults: KITCHEN, 80 mm, auto print, PC850, English");
ok(await throws(() => db.query(`insert into print_devices(name, station) values ('Bar printer','BARISTA')`)), "a device can only be a KITCHEN printer");
ok(await throws(() => db.query(`insert into print_devices(name, paper_width_mm) values ('x', 70)`)), "paper width is 58 or 80 mm");
const pOrd = (await db.query(`select place_order($1::jsonb) r`, [payload(1401)])).rows[0].r.order;
const kT = (await db.query(`select id from station_tickets where order_id=$1 and station='KITCHEN'`, [pOrd.id])).rows[0].id;
const bT = (await db.query(`select id from station_tickets where order_id=$1 and station='BARISTA'`, [pOrd.id])).rows[0].id;
const kp = (items) => JSON.stringify({ version: 1, kind: "ORIGINAL", items });
const job = async (ticket, key, items = [{ station: "KITCHEN", quantity: 1, name: "Eggs" }], order = pOrd.id, kind = "ORIGINAL") =>
  db.query(`insert into print_jobs(device_id, ticket_id, order_id, kind, idempotency_key, payload) values ($1,$2,$3,$4,$5,$6::jsonb) returning *`, [dev.id, ticket, order, kind, key, kp(items)]);
const j1 = (await job(kT, `orig:${kT}:${dev.id}`)).rows[0];
ok(j1.status === "PENDING" && j1.attempts === 0, "a kitchen ticket can be queued (PENDING)");
ok(await throws(() => job(kT, `orig:${kT}:${dev.id}`)), "the same ticket can't be queued twice for a printer (idempotency key)");
ok(await throws(() => job(bT, `orig:${bT}:${dev.id}`)), "a Barista ticket can never be queued for printing");
ok(await throws(() => job(kT, `x1`, [{ station: "KITCHEN", name: "Eggs" }, { station: "BARISTA", name: "Latte" }])), "a payload with a Barista item is refused");
ok(await throws(() => job(kT, `x2`, [{ name: "no station" }])), "a payload item without station KITCHEN is refused");
const otherOrder = (await db.query(`select place_order($1::jsonb) r`, [payload(1402)])).rows[0].r.order;
ok(await throws(() => job(kT, `x3`, undefined, otherOrder.id)), "ticket and order must match");
ok(await throws(() => db.query(`update print_jobs set ticket_id=$1 where id=$2`, [bT, j1.id])), "an existing job can't be switched to a Barista ticket");
ok(await throws(() => db.query(`insert into print_jobs(device_id, ticket_id, order_id, kind, idempotency_key, payload) values ($1,null,null,'ORIGINAL','x4','{}')`, [dev.id])), "a ticket job needs its ticket (only TEST jobs have none)");
ok((await db.query(`insert into print_jobs(device_id, kind, idempotency_key, payload) values ($1,'TEST','t1','{"items":[]}') returning kind`, [dev.id])).rows[0].kind === "TEST", "test prints need no ticket");
ok(await throws(() => db.query(`insert into print_jobs(device_id, kind, idempotency_key, payload, status) values ($1,'TEST','t2','{}','LOST')`, [dev.id])), "unknown job status refused");
ok((await db.query(`select relrowsecurity r from pg_class where relname in ('print_devices','print_jobs')`)).rows.every((r) => r.r), "RLS on for both tables");
ok(!(await priv(db, "anon", "print_devices", "SELECT")) && !(await priv(db, "authenticated", "print_jobs", "SELECT")) && !(await priv(db, "anon", "print_jobs", "INSERT")) && await priv(db, "service_role", "print_jobs", "INSERT"), "server only: browsers can't read or write printers or jobs");
ok(!(await priv(db, "authenticated", "print_devices", "UPDATE")), "browsers can't change printers or tokens");

section("Fresh database: all 14 before the menu is seeded");
const fresh = new PGlite();
await fresh.exec(`create role anon; create role authenticated; create role service_role;
  create schema auth; create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.uid', true),'')::uuid $$;
  create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create publication supabase_realtime;`);
for (const m of [init, pay, cashier, staff, final, promos, grants, setup, flow, sounds, daily, cashTax, barType, printing]) await fresh.exec(m);
// Like a Supabase project created with "Grant API access to new tables automatically" OFF: no grants but ours.
ok(await priv(fresh, "anon", "products", "SELECT") && await priv(fresh, "authenticated", "station_tickets", "SELECT") && !(await priv(fresh, "anon", "products", "INSERT")), "fresh project: browsers can read (RLS applies) but not write");
ok(await priv(fresh, "service_role", "products", "INSERT") && (await fresh.query(`select has_sequence_privilege('service_role','public.order_number_seq','USAGE') v`)).rows[0].v, "fresh project: the server can write and number orders");
ok(!(await fresh.query(`select has_function_privilege('anon','place_order(jsonb)','EXECUTE') v`)).rows[0].v && (await fresh.query(`select has_function_privilege('anon','current_staff_role()','EXECUTE') v`)).rows[0].v, "fresh project: anon can't call place_order but can evaluate RLS");
ok((await fresh.query(`select count(*)::int c from modifier_groups`)).rows[0].c === 0, "all 14 apply on an empty database; modifiers come from the seed script, not the migration");
ok((await fresh.query(`select count(*)::int c from roles`)).rows[0].c === 3, "roles: ADMIN, KITCHEN, BARISTA");
const fst = (await fresh.query(`select completed_at, claimed_at, failed_attempts from initial_setup`)).rows;
ok(fst.length === 1 && fst[0].completed_at === null && fst[0].claimed_at === null && fst[0].failed_attempts === 0, "empty database: initial setup is open (no Boss yet)", fst);
ok(!(await priv(fresh, "anon", "initial_setup", "SELECT")) && await priv(fresh, "anon", "products", "SELECT"), "fresh project: initial_setup stays private even with default grants");
ok(!(await priv(fresh, "anon", "push_subscriptions", "SELECT")) && !(await priv(fresh, "authenticated", "push_config", "SELECT")) && await priv(fresh, "service_role", "push_subscriptions", "INSERT"), "fresh project: push tables are server only");
ok(!(await priv(fresh, "anon", "payment_settlements", "SELECT")) && !(await priv(fresh, "anon", "staff_push_subscriptions", "SELECT")) && !(await priv(fresh, "anon", "daily_order_counters", "SELECT")), "fresh project: settlements, staff push and counters are server only");
ok(!(await priv(fresh, "anon", "employee_sound_settings", "SELECT")) && await priv(fresh, "service_role", "employee_sound_settings", "INSERT") && (await fresh.query(`select public from storage.buckets where id='staff-sounds'`)).rows[0]?.public === false, "fresh project: personal sounds are server only, bucket private");
ok(!(await priv(fresh, "anon", "print_devices", "SELECT")) && !(await priv(fresh, "anon", "print_jobs", "SELECT")) && await priv(fresh, "service_role", "print_devices", "INSERT"), "fresh project: printers and print jobs are server only");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
