// Final launch features: no Cashier role, per-employee language, breakfast
// modifiers, clock in/out, performance attribution, notification sounds and
// realtime order alerts. Demo mode only (resets the demo database).
//   node tests/e2e/final-features.mjs        (dev server on BASE_URL, default :3000)
import { mp3Bytes, framesFor } from "../fixtures/mp3.mjs";

const B = process.env.BASE_URL ?? "http://localhost:3000";
let pass = 0, fail = 0;
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log("  ✓", msg); }
  else { fail++; console.log("  ✗", msg, extra !== undefined ? JSON.stringify(extra)?.slice(0, 600) : ""); }
};
const section = (t) => console.log(`\n■ ${t}`);
const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(/,(?=\s*\w+=)/).map((c) => c.split(";")[0].trim()).find((c) => c.startsWith("em_session=") && c.length > 12) ?? null;
async function call(cookie, path, opts = {}) {
  const res = await fetch(B + path, {
    method: opts.method ?? (opts.json || opts.form ? "POST" : "GET"),
    redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(opts.json ? { "content-type": "application/json" } : {}) },
    body: opts.json ? JSON.stringify(opts.json) : opts.form,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}
async function login(identifier, password = "demo1234") {
  const r = await fetch(B + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier, password }) });
  const c = cookieOf(r);
  const data = await r.json();
  return Object.assign((path, opts) => call(c, path, opts), { cookie: c, data });
}
const anon = (path, opts) => call(null, path, opts);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date());

section("Setup");
let A = await login("boss");
ok((await A("/api/admin/demo-reset", { method: "POST" })).status === 200, "demo reset to the documented clean state");
A = await login("boss"); // the reset recreates every account
const K = await login("ana"), L = await login("luis"), S = await login("sofia"), M = await login("mateo"), C = await login("carla");
const emps = (await A("/api/admin/employees")).data.employees;
const id = (u) => emps.find((e) => e.username === u).id;
ok(emps.every((e) => e.role !== "CASHIER"), "no account has the Cashier role");
ok(emps.filter((e) => e.role === "BARISTA").every((e) => e.can_take_payments) && emps.filter((e) => e.role === "KITCHEN").every((e) => !e.can_take_payments), "Baristas take payments; Kitchen never");

section("1. Per-employee language");
ok(K.data.staff.preferred_language === "en" && L.data.staff.preferred_language === "es", "Ana (kitchen) works in English, Luis (kitchen) in Spanish — saved on their accounts");
ok((await K("/api/account/preferences", { json: { language: "es" } })).status === 200, "an employee switches their own language");
ok((await login("ana")).data.staff.preferred_language === "es", "the choice is saved on the account (applies on any device)");
await K("/api/account/preferences", { json: { language: "en" } });
ok((await K("/api/account/preferences", { json: { language: "fr" } })).status === 400, "only EN / ES accepted");
ok((await anon("/api/account/preferences", { json: { language: "es" } })).status === 401, "signed-out → 401");
ok((await A(`/api/admin/employees/${id("mateo")}`, { method: "PATCH", json: { preferred_language: "es" } })).status === 200 && (await login("mateo")).data.staff.preferred_language === "es", "the Boss sets an employee's language");
await A(`/api/admin/employees/${id("mateo")}`, { method: "PATCH", json: { preferred_language: "en" } });

section("2. Breakfast modifiers (stored in the database, checked by the server)");
const tables = (await A("/api/admin/tables")).data.tables;
const T1 = tables[0];
const menu = (await anon(`/api/menu?table=${T1.code}`)).data.menu;
const all = menu.categories.flatMap((c) => c.products);
const P = (n) => all.find((p) => p.name_en === n);
const can = P("The Canuck");
const G = (p, n) => p.groups.find((g) => g.name_en === n);
ok(can.groups.map((g) => g.name_en).join(",") === "Protein,Eggs,Bread,Side", "The Canuck asks Protein → Eggs → Bread → Side", can.groups.map((g) => g.name_en));
ok(G(can, "Protein").options.map((o) => o.name_en).join("|") === "Bacon|Sausage|Both (bacon & sausage)", "Protein: Bacon / Sausage / Both");
ok(G(can, "Protein").min_select === 0 && G(can, "Protein").max_select === 1 && G(can, "Protein").none_label_en === "No protein" && G(can, "Protein").none_label_es === "Sin proteína", "Protein is optional, one choice; none prints No protein / Sin proteína");
ok(G(can, "Side").min_select === 1 && G(can, "Side").options.map((o) => `${o.name_en}${o.is_default ? "*" : ""}`).join("|") === "Potatoes (home fries)*|Yogurt instead of potatoes", "Side: potatoes (pre-selected) or yogurt instead — a substitution");
ok(G(can, "Eggs").options.map((o) => `${o.name_en}=${o.name_es}`).join("|") === "Over Easy=Volteados (yema líquida)|Medium=Término medio (yema semilíquida)|Well Done=Bien cocidos|Scrambled=Revueltos|Poached=Escalfados", "Eggs: 5 preparations, bilingual");
ok(G(can, "Bread").options.map((o) => `${o.name_en}=${o.name_es}`).join("|") === "Multigrain Bread=Pan multigrano|White Bread=Pan blanco", "Bread: Multigrain / White, bilingual");
ok(["Eggs", "Bread"].every((n) => G(can, n).min_select === 1 && G(can, n).max_select === 1 && !G(can, n).options.some((o) => o.is_default)), "eggs and bread are required, single choice, no pre-selected default");
const breadProducts = ["The Canuck", "Smashed Avocado", "French Omelette", "Shakshouka", "BLT Sandwich", "Deli Sandwich", "Veggie Sandwich", "Monte Cristo Sandwich"];
ok(breadProducts.every((n) => P(n) && G(P(n), "Bread")), "every product served with sliced bread offers Multigrain / White", breadProducts.filter((n) => !P(n) || !G(P(n), "Bread")));
const withBread = all.filter((p) => G(p, "Bread")).map((p) => p.name_en).sort();
ok(JSON.stringify(withBread) === JSON.stringify([...breadProducts].sort()), "no product without bread got the bread choice", withBread);
ok(G(P("Smashed Avocado"), "Eggs") && !G(P("Huevos Rancheros"), "Eggs") && !G(P("Shakshouka"), "Eggs"), "egg preparation on cooked-to-order dishes only (not rancheros / shakshouka)");

const order = (items, extra = {}) => anon("/api/orders", { json: { tableCode: T1.code, clientRequestId: crypto.randomUUID(), items, ...extra } });
const opt = (p, g, n) => G(p, g).options.find((o) => o.name_en.startsWith(n)).id;
// All 40 Canuck combinations in one order (no protein included).
const combos = [];
for (const meat of [null, "Sausage", "Bacon", "Both"]) for (const egg of ["Over Easy", "Medium", "Well Done", "Scrambled", "Poached"]) for (const bread of ["Multigrain", "White"])
  combos.push({ meat, egg, bread, item: { productId: can.id, quantity: 1, optionIds: [...(meat ? [opt(can, "Protein", meat)] : []), opt(can, "Eggs", egg), opt(can, "Bread", bread), opt(can, "Side", "Potatoes")] } });
let r = await order(combos.map((c) => c.item), { language: "es" });
ok(r.status === 200, "all 40 Canuck combinations accepted ((none + 3 proteins) × 5 eggs × 2 breads)", r.data);
const comboOrder = r.data;
const od = (await A(`/api/admin/orders/${comboOrder.orderId}`)).data;
ok(od.order.subtotal_cents === can.price_cents * 40, `server price: 40 × ${can.price_cents}¢ (options are $0.00)`, od.order.subtotal_cents);
const sig = (i) => i.modifiers.map((m) => `${m.group_name_en}:${m.name_en}`).join("|");
const want = (c) => `Protein:${c.meat ? G(can, "Protein").options.find((o) => o.name_en.startsWith(c.meat)).name_en : "No protein"}|Eggs:${c.egg}|Bread:${c.bread} Bread|Side:Potatoes (home fries)`;
ok(combos.every((c) => od.items.some((i) => sig(i) === want(c))), "each line keeps its exact Protein / Eggs / Bread / Side snapshot", od.items.slice(0, 2).map(sig));
const keySet = new Set(od.items.map(sig));
ok(keySet.size === 40, "40 distinct combinations stored", keySet.size);
const noneLines = od.items.filter((i) => i.modifiers.some((m) => m.none));
ok(noneLines.length === 10 && noneLines.every((i) => i.modifiers.filter((m) => m.group_name_en === "Protein").length === 1 && i.modifiers.find((m) => m.none).name_es === "Sin proteína"), "no protein → exactly one “No protein / Sin proteína” line, never a contradiction", noneLines.length);
ok(od.items.filter((i) => !i.modifiers.some((m) => m.none)).every((i) => !sig(i).includes("No protein")), "lines with bacon/sausage never also say No protein");
ok(od.items.every((i) => i.modifiers.every((m) => m.group_name_es && m.name_es && m.option_id)), "snapshots keep canonical ids and both languages");

const kt = (await K("/api/station/kitchen")).data.tickets.find((t) => t.order_number === comboOrder.orderNumber);
ok(kt && kt.items.length === 40 && !(await S("/api/station/barista")).data.tickets.some((t) => t.order_number === comboOrder.orderNumber), "the Canucks go to the kitchen only, none to the barista");
const ltk = (await L("/api/station/kitchen")).data.tickets.find((t) => t.order_number === comboOrder.orderNumber);
ok(JSON.stringify(ltk.items.map((i) => i.modifiers)) === JSON.stringify(kt.items.map((i) => i.modifiers)), "English (Ana) and Spanish (Luis) cooks receive the same ticket data; each screen renders its own language");

ok((await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Side", "Potatoes"), opt(can, "Protein", "Bacon"), opt(can, "Bread", "White")] }])).status === 400, "Canuck without an egg choice → 400");
ok((await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Side", "Potatoes"), opt(can, "Protein", "Bacon"), opt(can, "Eggs", "Poached")] }])).status === 400, "Canuck without a bread choice → 400");
ok((await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Eggs", "Poached"), opt(can, "Bread", "White")] }])).status === 400, "Canuck without a side (potatoes / yogurt) → 400");
ok((await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Protein", "Bacon"), opt(can, "Protein", "Sausage"), opt(can, "Eggs", "Poached"), opt(can, "Bread", "White"), opt(can, "Side", "Potatoes")] }])).status === 400, "Bacon + Sausage as two picks → 400 (use “Both”)");
ok((await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Side", "Potatoes"), opt(can, "Side", "Yogurt"), opt(can, "Eggs", "Poached"), opt(can, "Bread", "White")] }])).status === 400, "potatoes AND yogurt → 400 (it's a substitution)");
ok((await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Side", "Potatoes"), opt(can, "Protein", "Bacon"), opt(can, "Eggs", "Poached"), opt(can, "Eggs", "Scrambled"), opt(can, "Bread", "White")] }])).status === 400, "two egg preparations → 400");
const blt = P("BLT Sandwich");
ok((await order([{ productId: blt.id, quantity: 1, optionIds: blt.groups.filter((g) => g.name_en !== "Bread").map((g) => g.options[0].id) }])).status === 400, "BLT without a bread choice → 400");
ok((await order([{ productId: blt.id, quantity: 1, optionIds: [...blt.groups.filter((g) => g.name_en !== "Bread").map((g) => g.options[0].id), opt(can, "Eggs", "Poached")] }])).status === 400, "an option from another product's group → 400");

// Boss manages options: price, availability, required.
const eggs = G(can, "Eggs"), meatG = G(can, "Protein");
const patchGroup = (g, change) => A(`/api/admin/groups/${g.id}`, { method: "PATCH", json: { name_en: g.name_en, name_es: g.name_es, kind: g.kind, min_select: g.min_select, max_select: g.max_select, options: g.options.map((o) => ({ id: o.id, name_en: o.name_en, name_es: o.name_es, price_delta_cents: o.price_delta_cents, is_default: o.is_default, available: o.available, ...(change[o.name_en] ?? {}) })) } });
ok((await patchGroup(meatG, { "Both (bacon & sausage)": { price_delta_cents: 250 } })).status === 200, "Boss prices “Both” at +$2.50");
r = await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Side", "Potatoes"), opt(can, "Protein", "Both"), opt(can, "Eggs", "Medium"), opt(can, "Bread", "Multigrain")] }]);
ok((await A(`/api/admin/orders/${r.data.orderId}`)).data.order.subtotal_cents === can.price_cents + 250, "server adds the +$2.50 (client prices are never trusted)");
await patchGroup(meatG, {});
ok((await patchGroup(eggs, { Poached: { available: false } })).status === 200, "Boss marks Poached unavailable");
r = await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Side", "Potatoes"), opt(can, "Protein", "Bacon"), opt(can, "Eggs", "Poached"), opt(can, "Bread", "White")] }]);
ok(r.status === 409 && r.data.code === "OPTION_UNAVAILABLE", "ordering Poached is refused while unavailable", r.data);
await patchGroup(eggs, {});
ok((await K(`/api/admin/groups/${eggs.id}`, { method: "PATCH", json: {} })).status === 403 && (await S(`/api/admin/groups/${eggs.id}`, { method: "PATCH", json: {} })).status === 403, "only the Boss edits modifiers");

section("3. Payments: Barista yes, Kitchen no");
r = await order([{ productId: P("Cappuccino").id, quantity: 1, optionIds: P("Cappuccino").groups.map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id) }]);
const capOrder = r.data;
ok((await K(`/api/payments/${capOrder.orderId}`, { json: { action: "confirm", method: "CASH" } })).status === 403, "Kitchen cannot record a payment");
ok((await L("/api/cashier")).status === 403, "Kitchen cannot open the counter");
r = await M(`/api/payments/${capOrder.orderId}`, { json: { action: "confirm", method: "CARD", tipCents: 100 } });
ok(r.status === 200 && r.data.order.paid_by === id("mateo"), "Barista records a card payment with tip at the counter", r.data);

section("4. Performance: owner ≠ preparer ≠ payment processor, no double counting");
r = await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Side", "Potatoes"), opt(can, "Protein", "Bacon"), opt(can, "Eggs", "Scrambled"), opt(can, "Bread", "White")] }, { productId: P("Cappuccino").id, quantity: 2, optionIds: P("Cappuccino").groups.map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id) }]);
const perf = r.data;
let tks = (await A(`/api/admin/orders/${perf.orderId}`)).data.tickets;
const kT = tks.find((t) => t.station === "KITCHEN"), bT = tks.find((t) => t.station === "BARISTA");
await S(`/api/tickets/${bT.id}`, { json: { action: "accept" } }); // Sofía first → owner
// Kitchen: no Accept — Luis presses READY, then "Picked up".
for (const a of ["ready", "complete"]) await L(`/api/tickets/${kT.id}`, { json: { action: a } });
for (const a of ["start", "ready_all", "complete"]) await S(`/api/tickets/${bT.id}`, { json: { action: a } });
r = await C(`/api/payments/${perf.orderId}`, { json: { action: "confirm", method: "CASH" } });
const perfPaid = r.data.order;
ok(r.status === 200 && perfPaid.paid_by === id("carla"), "Carla (Barista) takes the payment");
const es = (await A(`/api/admin/analytics/employees?from=${today}&to=${today}`)).data;
const row = (u) => es.employees.find((e) => e.id === id(u));
ok(row("sofia").sales === perfPaid.subtotal_cents && row("sofia").ticketsAccepted === 1, "sale credited once, to the owner (Sofía)", row("sofia"));
ok(row("luis").sales === 0 && row("luis").itemsPrepared === 1 && row("luis").ticketsAccepted === 0 && row("luis").ticketsCompleted === 1, "Luis: prepared 1 item and completed 1 ticket — no sales credited (kitchen tickets are received automatically, so none accepted)", row("luis"));
ok(row("sofia").itemsPrepared === 2, "Sofía also prepared 2 drinks (activity, separate from sales)");
ok(row("carla").sales === 0 && row("carla").paymentsConfirmed === 1 && row("carla").amountConfirmed === perfPaid.total_cents, "Carla: 1 payment handled, 0 sales", row("carla"));
ok(row("mateo").paymentsConfirmed === 1 && row("mateo").sales === 0, "Mateo: 1 payment handled");
ok(es.reconciles && es.employees.reduce((n, e) => n + e.sales, 0) + es.unattributed.sales === es.totals.sales, "per-employee sales + unattributed = total (no double counting)");
const det = (await A(`/api/admin/analytics/employees/${id("luis")}?from=${today}&to=${today}`)).data;
ok(det.preparedProducts.some((p) => p.name_en === "The Canuck" && p.qty === 1), "Luis's profile lists what he prepared");
ok((await A(`/api/admin/analytics/employees/${id("carla")}?from=${today}&to=${today}`)).data.paymentsHandled.length === 1, "Carla's profile lists the payment she handled");
for (const [who, n] of [[K, "kitchen"], [S, "barista"]]) ok((await who(`/api/admin/analytics/employees/${id("luis")}?from=${today}&to=${today}`)).status === 403, `${n} cannot open another employee's profile`);

section("5. Clock in / clock out");
r = await K("/api/time", { json: { action: "in", station: "KITCHEN" } });
ok(r.status === 200 && r.data.current && r.data.current.employee_id === id("ana"), "Ana clocks in (server time)");
const t0 = Date.parse(r.data.current.started_at);
ok(Math.abs(t0 - Date.now()) < 60_000, "exact clock-in time recorded by the server");
r = await K("/api/time", { json: { action: "in" } });
ok(r.status === 409 && r.data.code === "ALREADY_CLOCKED_IN", "duplicate clock-in blocked", r.data);
const both = await Promise.all([L("/api/time", { json: { action: "in" } }), L("/api/time", { json: { action: "in" } })]);
ok(both.filter((x) => x.status === 200).length === 1 && both.filter((x) => x.status === 409).length === 1, "two devices clocking in at once → exactly one shift", both.map((x) => x.status));
ok((await S("/api/time", { json: { action: "out" } })).status === 409, "clock-out without an active shift blocked");
await new Promise((res) => setTimeout(res, 1200));
r = await K("/api/time");
ok(r.data.todayMs >= 1000 && r.data.weekMs >= r.data.todayMs && r.data.monthMs >= r.data.weekMs, "today ≤ week ≤ month totals include the running session", { today: r.data.todayMs, week: r.data.weekMs });
r = await K("/api/time", { json: { action: "out" } });
ok(r.status === 200 && !r.data.current && r.data.shifts[0].ended_at && r.data.shifts[0].duration_ms >= 1000, "Ana clocks out; the shift and its duration are kept");
ok((await K("/api/time", { json: { action: "out" } })).status === 409, "second clock-out blocked");
await L("/api/auth/logout", { method: "POST" });
const L2 = await login("luis");
ok((await L2("/api/time")).data.current !== null, "signing out does NOT clock the employee out (shared tablets)");
ok((await K("/api/admin/time?from=" + today + "&to=" + today)).status === 403, "employees cannot see the attendance report");
const anaShift = (await K("/api/time")).data.shifts[0];
ok((await K(`/api/admin/time/${anaShift.id}`, { method: "PATCH", json: { started_at: new Date(Date.now() - 8 * 3600e3).toISOString(), ended_at: new Date().toISOString(), reason: "more hours" } })).status === 403, "an employee cannot edit their own hours");
ok((await S(`/api/admin/time/${anaShift.id}`, { method: "PATCH", json: { started_at: new Date().toISOString(), ended_at: null, reason: "x" } })).status === 403, "...or anyone else's");
ok((await K("/api/time", { json: { action: "in", employeeId: id("luis") } })).status === 400, "cannot clock someone else in (unknown fields rejected)");

section("6. Boss attendance, corrections and audit trail");
let att = (await A(`/api/admin/time?from=${today}&to=${today}`)).data;
const luisRow = att.employees.find((e) => e.id === id("luis"));
ok(luisRow.clockedIn && !luisRow.clockedIn.needs_review, "Boss sees Luis clocked in, with his start time");
ok(att.employees.find((e) => e.id === id("ana")).todayMs >= 1000 && !att.employees.find((e) => e.id === id("ana")).clockedIn, "Boss sees Ana's hours today and that she clocked out");
// Correct Ana's shift to 09:00–17:00 Toronto yesterday.
const yest = new Date(Date.now() - 86400e3);
const yYmd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(yest);
const torontoIso = (ymd, hh) => { // Toronto wall time → ISO (EST/EDT aware)
  for (const off of ["-05:00", "-04:00"]) { const d = new Date(`${ymd}T${hh}:00${off}`); if (new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "2-digit", hourCycle: "h23" }).format(d) === hh.slice(0, 2)) return d.toISOString(); }
};
r = await A(`/api/admin/time/${anaShift.id}`, { method: "PATCH", json: { started_at: torontoIso(yYmd, "09:00"), ended_at: torontoIso(yYmd, "17:00") } });
ok(r.status === 400, "a correction without a reason is rejected");
r = await A(`/api/admin/time/${anaShift.id}`, { method: "PATCH", json: { started_at: torontoIso(yYmd, "17:00"), ended_at: torontoIso(yYmd, "09:00"), reason: "test" } });
ok(r.status === 400 && r.data.code === "BAD_RANGE", "clock-out before clock-in rejected");
r = await A(`/api/admin/time/${anaShift.id}`, { method: "PATCH", json: { started_at: new Date(Date.now() + 3600e3).toISOString(), ended_at: null, reason: "test" } });
ok(r.status === 400 && r.data.code === "FUTURE_TIME", "future times rejected");
r = await A(`/api/admin/time/${anaShift.id}`, { method: "PATCH", json: { started_at: torontoIso(yYmd, "09:00"), ended_at: torontoIso(yYmd, "17:00"), reason: "Forgot to clock in at opening" } });
ok(r.status === 200 && r.data.shift.correction_reason === "Forgot to clock in at opening" && r.data.shift.original_started_at === anaShift.started_at && r.data.shift.original_ended_at === anaShift.ended_at, "Boss corrects the entry; original times are kept", r.data);
att = (await A(`/api/admin/time?from=${yYmd}&to=${yYmd}&employeeId=${id("ana")}`)).data;
ok(att.employees[0].rangeMs === 8 * 3600e3, "Ana: exactly 8h 00m that day (Toronto time)", att.employees[0].rangeMs);
r = await A("/api/admin/time", { json: { employeeId: id("ana"), started_at: torontoIso(yYmd, "16:00"), ended_at: torontoIso(yYmd, "18:00"), reason: "double entry" } });
ok(r.status === 409 && r.data.code === "OVERLAP", "overlapping entries rejected", r.data);
r = await A("/api/admin/time", { json: { employeeId: id("ana"), started_at: torontoIso(yYmd, "18:00"), ended_at: torontoIso(yYmd, "20:30"), reason: "Evening event, tablet was off" } });
ok(r.status === 200, "Boss adds a missing entry (with reason)");
att = (await A(`/api/admin/time?from=${yYmd}&to=${today}&employeeId=${id("ana")}`)).data;
const anaDay = att.employees[0].daily.find((d) => d.date === yYmd);
ok(anaDay.ms === 10.5 * 3600e3 && att.employees[0].rangeMs === 10.5 * 3600e3, "daily total 10h 30m; range total matches (no double counting)", anaDay);
// Interrupted session: an open shift older than 16 h needs review and is not counted.
const mShift = await M("/api/time", { json: { action: "in" } });
r = await A(`/api/admin/time/${mShift.data.current.id}`, { method: "PATCH", json: { started_at: new Date(Date.now() - 20 * 3600e3).toISOString(), ended_at: null, reason: "simulate a tablet that died without clocking out" } });
ok(r.status === 200, "simulated forgotten clock-out (open 20 h)");
att = (await A(`/api/admin/time?from=${today}&to=${today}`)).data;
ok(att.needsReview.some((x) => x.employee_id === id("mateo")), "Boss sees it under “Needs review”");
ok((await M("/api/time")).data.current.needs_review === true, "Mateo is told it needs review");
const mRow = att.employees.find((e) => e.id === id("mateo"));
ok(mRow.todayMs === 0 && mRow.weekMs === 0, "the unreviewed shift is not counted in totals", mRow);
r = await A(`/api/admin/time/${mShift.data.current.id}`, { method: "PATCH", json: { started_at: new Date(Date.now() - 20 * 3600e3).toISOString(), ended_at: new Date(Date.now() - 12 * 3600e3).toISOString(), reason: "Confirmed 8 h with Mateo" } });
ok(r.status === 200 && r.data.shift.ended_by === id("boss"), "Boss closes it; the record shows who closed it");
const audit = (await A(`/api/admin/employees/${id("ana")}`)).data;
const auditRows = audit.audit ?? audit.activity ?? [];
ok(auditRows.some((a) => a.action === "SHIFT_CORRECTED" && a.details?.reason && a.details?.before && a.details?.after) && auditRows.some((a) => a.action === "SHIFT_ADDED") && auditRows.some((a) => a.action === "CLOCK_IN"), "audit log: clock in/out, correction (before / after / reason) and the added entry", auditRows.map((a) => a.action));
ok((await A(`/api/admin/analytics/employees/${id("ana")}?from=${yYmd}&to=${yYmd}`)).data.employee.hoursMs === 10.5 * 3600e3, "hours appear on the employee's profile");

section("7. Custom notification sound (MP3 ≤ 3 MB, ≤ 5 s)");
const up = (who, bytes, name = "ding.mp3", type = "audio/mpeg") => { const f = new FormData(); f.append("file", new Blob([bytes], { type }), name); return who("/api/admin/sound", { form: f }); };
ok((await A("/api/sound")).data.sound === null, "default chime when no custom sound is set");
r = await up(A, mp3Bytes(framesFor(2)));
ok(r.status === 200 && r.data.sound.duration_ms > 1900 && r.data.sound.duration_ms < 2100 && /^\/uploads\/sounds\/[0-9a-f-]{36}\.mp3$/.test(r.data.sound.url), "valid 2 s MP3 accepted; stored under a random server-chosen name", r.data);
const firstUrl = r.data.sound.url;
const fileRes = await fetch(B + firstUrl);
ok(fileRes.status === 200 && (await fileRes.arrayBuffer()).byteLength === mp3Bytes(framesFor(2)).length, "stored file is served for playback");
r = await K("/api/sound");
ok(r.status === 200 && r.data.sound.url === firstUrl, "stations (any employee) receive the sound to play");
ok((await anon("/api/sound")).status === 401, "not public to signed-out visitors");
r = await up(A, mp3Bytes(framesFor(6)));
ok(r.status === 400 && r.data.code === "SOUND_TOO_LONG", "6 s MP3 rejected: longer than 5 seconds", r.data);
r = await up(A, new Uint8Array(3 * 1024 * 1024 + 10));
ok(r.status === 400 && r.data.code === "SOUND_TOO_LARGE", "file over 3 MB rejected", r.data);
r = await up(A, new TextEncoder().encode("RIFF....WAVEfmt " + "x".repeat(5000)), "fake.mp3");
ok(r.status === 400 && r.data.code === "SOUND_NOT_MP3", "WAV renamed to .mp3 rejected (content checked)", r.data);
r = await up(A, mp3Bytes(framesFor(1)), "sound.wav", "audio/wav");
ok(r.status === 400 && r.data.code === "SOUND_NOT_MP3", "non-MP3 type / extension rejected", r.data);
r = await up(A, new TextEncoder().encode("<script>alert(1)</script>"), "x.mp3");
ok(r.status === 400, "script disguised as MP3 rejected");
ok((await up(S, mp3Bytes(framesFor(1)))).status === 403 && (await up(K, mp3Bytes(framesFor(1)))).status === 403, "only the Boss can upload");
ok((await S("/api/admin/sound", { method: "DELETE" })).status === 403, "only the Boss can remove");
ok((await A("/api/sound")).data.sound.url === firstUrl, "rejected uploads leave the current sound unchanged");
r = await up(A, mp3Bytes(framesFor(4.9)), "new-order.mp3");
ok(r.status === 200 && r.data.sound.url !== firstUrl, "Boss replaces the sound (4.9 s)");
ok((await fetch(B + firstUrl)).status === 404, "the replaced file is deleted");
r = await A("/api/admin/sound", { method: "DELETE" });
ok(r.status === 200 && (await A("/api/sound")).data.sound === null, "Boss removes it → back to the default chime");
const bossAudit = ((await A(`/api/admin/employees/${id("boss")}`)).data.audit ?? []).map((a) => a.action);
ok(["SOUND_UPLOADED", "SOUND_REPLACED", "SOUND_REMOVED"].every((a) => bossAudit.includes(a)), "sound changes are audited", bossAudit);

section("8. Realtime new-order alerts (demo SSE; Supabase Realtime in production)");
async function listen(cookie, ms) {
  const ctrl = new AbortController();
  const events = [];
  const res = await fetch(B + "/api/events", { headers: cookie ? { cookie } : {}, signal: ctrl.signal });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const done = (async () => {
    let buf = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        for (const part of buf.split("\n\n").slice(0, -1)) { try { events.push(JSON.parse(part.replace(/^data: /, ""))); } catch {} }
        buf = buf.split("\n\n").pop();
      }
    } catch {}
  })();
  return { events, stop: async () => { await new Promise((r) => setTimeout(r, ms)); ctrl.abort(); await done; } };
}
const kitchenStream = await listen(K.cookie, 1500);
const publicStream = await listen(null, 1500);
await new Promise((r) => setTimeout(r, 300));
const before = new Set((await K("/api/station/kitchen")).data.tickets.map((t) => t.id));
r = await order([{ productId: can.id, quantity: 1, optionIds: [opt(can, "Side", "Potatoes"), opt(can, "Protein", "Sausage"), opt(can, "Eggs", "Over Easy"), opt(can, "Bread", "Multigrain")] }]);
const live = r.data;
await kitchenStream.stop(); await publicStream.stop();
// Boards subscribe to orders, station_tickets and order_items; placing an order is one atomic change.
ok(kitchenStream.events.some((e) => ["orders", "station_tickets", "order_items"].includes(e.table)), "kitchen screen is pinged the moment the order is placed", kitchenStream.events.slice(0, 5));
ok(publicStream.events.length > 0 && !publicStream.events.some((e) => ["station_tickets", "orders", "order_items"].includes(e.table)), "signed-out listeners never hear about orders");
ok(kitchenStream.events.every((e) => !("data" in e) && !("row" in e)), "pings carry no order data (the board re-fetches with permissions)");
const after = (await K("/api/station/kitchen")).data.tickets;
// Kitchen tickets arrive already received (ACCEPTED, nobody assigned).
const arrived = after.filter((t) => !before.has(t.id) && t.status === "ACCEPTED" && !t.assigned_employee_id);
ok(arrived.length === 1 && arrived[0].order_number === live.orderNumber, "exactly one new kitchen ticket appears (one alert)", arrived.map((t) => t.order_number));
ok(!(await S("/api/station/barista")).data.tickets.some((t) => t.order_number === live.orderNumber), "no barista ticket for a food-only order (no alert at the bar)");
r = await anon("/api/orders", { json: { tableCode: T1.code, clientRequestId: crypto.randomUUID(), items: [{ productId: P("Cappuccino").id, quantity: 1, optionIds: P("Cappuccino").groups.map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id) }] } });
const dupId = crypto.randomUUID();
const dupBody = { tableCode: T1.code, clientRequestId: dupId, items: [{ productId: P("Cappuccino").id, quantity: 1, optionIds: P("Cappuccino").groups.map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id) }] };
const d1 = await anon("/api/orders", { json: dupBody }), d2 = await anon("/api/orders", { json: dupBody });
ok(d1.data.orderId === d2.data.orderId && d2.data.duplicate === true, "a customer double-tap creates one order (one ticket, one alert)");

section("9. Pages");
for (const [who, path, label] of [[K, "/time", "employee time page"], [A, "/admin/time", "Boss attendance page"], [S, "/cashier", "Barista counter page"]]) {
  const res = await fetch(B + path, { headers: { cookie: who.cookie }, redirect: "manual" });
  ok(res.status === 200, `${label} loads (${path})`);
}
const kc = await fetch(B + "/cashier", { headers: { cookie: K.cookie }, redirect: "manual" });
ok([302, 303, 307, 308].includes(kc.status) || (kc.status === 200 && !(await kc.text()).includes("Counter payments")), "Kitchen is sent away from the counter page");
const at = await fetch(B + "/admin/time", { headers: { cookie: S.cookie }, redirect: "manual" });
ok(at.status !== 200 || !(await at.text()).includes("Hours &amp; attendance"), "Barista cannot open the attendance page");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
