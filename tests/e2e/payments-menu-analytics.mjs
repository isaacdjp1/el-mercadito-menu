// Demo mode only: resets the demo database, then exercises every upgrade scenario through the API.
// Run with the dev server up:  npx tsx tests/e2e/payments-menu-analytics.mjs
// End-to-end API test for the menu/payments/analytics upgrade. Runs against the demo server.
const B = process.env.BASE_URL ?? "http://localhost:3000";
let pass = 0, fail = 0;
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log("  ✓", msg); }
  else { fail++; console.log("  ✗", msg, extra !== undefined ? JSON.stringify(extra) : ""); }
};
const section = (t) => console.log(`\n■ ${t}`);

async function session(email) {
  const r = await fetch(`${B}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "demo1234" }) });
  const cookie = r.headers.get("set-cookie").split(";")[0];
  return async (path, opts = {}) => {
    const res = await fetch(B + path, { ...opts, headers: { cookie, ...(opts.json ? { "content-type": "application/json" } : {}) }, body: opts.json ? JSON.stringify(opts.json) : opts.body });
    let data = null;
    try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
}
const anon = async (path, opts = {}) => {
  const res = await fetch(B + path, { ...opts, headers: opts.json ? { "content-type": "application/json" } : {}, body: opts.json ? JSON.stringify(opts.json) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
};

// ── Pure money rules (shared module) ──
section("Cash rounding & tip math (pricing module, spec examples)");
const { cashRound, computeTotals } = await import("../../src/lib/pricing.ts");
for (const [a, b] of [[699, 700], [1001, 1000], [1002, 1000], [1003, 1005], [1004, 1005], [1005, 1005], [1006, 1005], [1007, 1005], [1008, 1010], [1009, 1010]])
  ok(cashRound(a) === b, `cash ${(a / 100).toFixed(2)} → ${(b / 100).toFixed(2)}`);
const card699 = computeTotals(699, 0, "CARD", null);
ok(card699.totalCents === 699, "card $6.99 (no tax) stays $6.99");
const cash699 = computeTotals(699, 0, "CASH", null);
ok(cash699.totalCents === 700 && cash699.roundingCents === 1, "cash $6.99 (no tax) → $7.00, rounding +1¢");
const t = computeTotals(1000, 1300, "CARD", { percent: 15 });
ok(t.taxCents === 130 && t.tipCents === 150 && t.totalCents === 1280, "tip on pre-tax subtotal, never taxed", t);
ok(computeTotals(1000, 1300, "CASH", { percent: 15 }).tipCents === 0, "cash never carries a tip");

const admin = await session("admin@demo.local");

section("Reset demo data for clean figures");
ok((await admin("/api/admin/demo-reset", { method: "POST" })).status === 200, "demo reset");
const A = await session("admin@demo.local");
const S = await session("sofia@demo.local");
const K = await session("ana@demo.local");
const tables = (await A("/api/admin/tables")).data.tables;
const T1 = tables[0], T2 = tables[1], T4 = tables[3];
const menu = async (code = T4.code) => (await anon(`/api/menu?table=${code}`)).data.menu;
let m = await menu();
const all = () => m.categories.flatMap((c) => c.products);
const P = (n) => all().find((p) => p.name_en === n);
const X = (n) => m.extras.find((x) => x.name_en === n);
const order = (code, items, extra) => anon("/api/orders", { method: "POST", json: { tableCode: code, clientRequestId: crypto.randomUUID(), items, ...extra } });
const cust = async (r) => (await anon(`/api/orders/${r.data.orderId}?token=${r.data.token}`)).data;

section("Menu corrections");
ok(!!P("Smashed Avocado") && !all().some((p) => p.name_en === "Smashed Avo"), "renamed to exactly “Smashed Avocado”");
ok(!!P("Shakshouka") && !all().some((p) => p.name_en === "Shakshuka"), "renamed to exactly “Shakshouka”");
ok(!all().some((p) => p.name_en === "Burrito Bowl"), "Burrito Bowl not on the active menu");
const archivedList = (await A("/api/admin/products/archived")).data.products;
ok(archivedList.some((p) => p.name_en === "Burrito Bowl"), "Burrito Bowl kept as archived (restorable) row");

section("1–4. Product CRUD, price edit, out of stock, reactivate");
const brunch = m.categories.find((c) => c.slug === "brunch");
let r = await A("/api/admin/products", { method: "POST", json: { category_id: brunch.id, name_en: "Test Empanada", name_es: "Empanada de prueba", description_en: "QA item", description_es: "Producto de prueba", price_cents: 699, station: "KITCHEN", available: true, group_ids: [] } });
ok(r.status === 200, "admin adds product at $6.99");
const pid = r.data.result.id;
m = await menu();
ok(P("Test Empanada")?.price_cents === 699, "new product visible to customers at $6.99");
r = await A(`/api/admin/products/${pid}`, { method: "PATCH", json: { category_id: brunch.id, name_en: "Test Empanada", name_es: "Empanada de prueba", price_cents: 799, station: "KITCHEN", available: true, group_ids: [] } });
ok(r.status === 200 && r.data.result.price_cents === 799, "price edited to $7.99");
ok((await K(`/api/admin/products/${pid}`, { method: "PATCH", json: { category_id: brunch.id, name_en: "x", name_es: "x", price_cents: 1, station: "KITCHEN", available: true } })).status === 403, "kitchen staff cannot change prices (403)");
ok((await S(`/api/admin/products/${pid}/availability`, { method: "POST", json: { available: false } })).status === 403, "barista cannot change availability (403)");
r = await A(`/api/admin/products/${pid}/availability`, { method: "POST", json: { available: false } });
ok(r.status === 200 && r.data.result.available === false, "marked OUT OF STOCK");
m = await menu();
ok(P("Test Empanada") && P("Test Empanada").available === false, "still listed on customer menu, flagged unavailable (shown grey)");
r = await order(T4.code, [{ productId: pid, quantity: 1 }]);
ok(r.status === 409 && r.data.code === "PRODUCT_UNAVAILABLE", "customer cannot order it (409)", r.data);
r = await A(`/api/admin/products/${pid}/availability`, { method: "POST", json: { available: true } });
m = await menu();
ok(P("Test Empanada").available === true, "reactivated → available again");

section("5. Extras: Arepas & Tortillas, add / edit / deactivate / delete");
const ex = (await A("/api/admin/extras")).data.extras;
const ar = ex.find((x) => x.name_en === "Arepas"), to = ex.find((x) => x.name_en === "Tortillas");
ok(ar && ar.price_cents === 1000 && ar.quantity_included === 2, "Arepas seeded: 1 order = 2, $10.00");
ok(to && to.price_cents === 300 && to.quantity_included === 3, "Tortillas seeded: 1 order = 3, $3.00");
ok((await S("/api/admin/extras")).status === 403, "barista cannot manage extras (403)");
const body = (x, patch) => ({ name_en: x.name_en, name_es: x.name_es, description_en: x.description_en, description_es: x.description_es, quantity_included: x.quantity_included, unit_en: x.unit_en, unit_es: x.unit_es, price_cents: x.price_cents, image_url: x.image_url, station: x.station, available: x.available, sold_standalone: x.sold_standalone, product_ids: x.product_ids, category_ids: x.category_ids, ...patch });
r = await A(`/api/admin/extras/${ar.id}`, { method: "PATCH", json: body(ar, { description_en: "Two fresh corn arepas", description_es: "Dos arepas de maíz recién hechas" }) });
ok(r.status === 200 && r.data.result.description_en === "Two fresh corn arepas", "Arepas description edited");
r = await A(`/api/admin/extras/${to.id}`, { method: "PATCH", json: body(to, { quantity_included: 4, price_cents: 350 }) });
ok(r.data.result.quantity_included === 4 && r.data.result.price_cents === 350, "Tortillas edited to 4 for $3.50");
r = await A(`/api/admin/extras/${to.id}`, { method: "PATCH", json: body(to, { quantity_included: 3, price_cents: 300 }) });
ok(r.data.result.price_cents === 300, "Tortillas restored to 3 for $3.00");
r = await A("/api/admin/extras", { method: "POST", json: { name_en: "Guacamole", name_es: "Guacamole", quantity_included: 1, unit_en: "side", unit_es: "porción", price_cents: 250, station: "KITCHEN", available: true, sold_standalone: false, product_ids: [P("Huevos Rancheros").id], category_ids: [] } });
ok(r.status === 200, "new extra (Guacamole, add-on only) created");
const guac = r.data.result;
r = await A(`/api/admin/extras/${guac.id}`, { method: "PATCH", json: body(guac, { available: false }) });
m = await menu();
ok(X("Guacamole")?.available === false, "extra deactivated (shown as out of stock)");
r = await order(T4.code, [{ productId: P("Huevos Rancheros").id, quantity: 1, optionIds: P("Huevos Rancheros").groups.map((g) => g.options[0].id), extras: [{ extraId: guac.id, quantity: 1 }] }]);
ok(r.status === 409 && r.data.code === "EXTRA_UNAVAILABLE", "unavailable extra cannot be ordered", r.data);
r = await order(T4.code, [{ extraId: guac.id, quantity: 1 }]);
ok(r.status >= 400, "add-on-only extra cannot be sold on its own");
r = await A(`/api/admin/extras/${guac.id}`, { method: "DELETE" });
ok(r.status === 200 && r.data.archived === false, "never-sold extra is deleted");
m = await menu();
ok(!X("Guacamole"), "deleted extra gone from menu");
const lat = P("Latte");
r = await order(T4.code, [{ productId: lat.id, quantity: 1, optionIds: lat.groups.map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id), extras: [{ extraId: X("Arepas").id, quantity: 1 }] }]);
ok(r.status === 400 && r.data.code === "BAD_EXTRA", "Arepas cannot be attached to a coffee (not linked)");

section("6. Checkout: subtotal, HST and total only — no payment method or tip from the customer");
const av = P("Smashed Avocado"), cap = P("Cappuccino");
const capOpts = cap.groups.map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id);
// Smashed Avocado now requires an egg preparation and a bread choice.
const avOpts = av.groups.map((g) => g.options[0].id);
r = await order(T4.code, [{ productId: av.id, quantity: 1, optionIds: avOpts }, { productId: cap.id, quantity: 1, optionIds: capOpts }, { extraId: X("Arepas").id, quantity: 1 }], { language: "es" });
ok(r.status === 200, "order placed with no payment details (Smashed Avocado + Cappuccino + Arepas)");
const cashOrder = await cust(r);
const exact1 = computeTotals(av.price_cents + cap.price_cents + 1000, 1300, "CARD", null);
ok(cashOrder.order.subtotal_cents === exact1.subtotalCents && cashOrder.order.tax_cents === exact1.taxCents, "subtotal & HST computed server-side", cashOrder.order);
ok(cashOrder.order.total_cents === exact1.totalCents && cashOrder.order.rounding_cents === 0 && cashOrder.order.tip_cents === 0, "total = subtotal + HST exactly; no tip, no rounding before payment");
ok(cashOrder.order.payment_method_selected === null && cashOrder.order.payment_status === "PENDING", "PAY AT COUNTER, status PENDING, no method chosen by the customer");
r = await order(T4.code, [{ productId: av.id, quantity: 1, optionIds: avOpts }], { paymentMethod: "CASH" });
ok(r.status === 400, "customer-supplied paymentMethod rejected (400)", r.data);
r = await order(T4.code, [{ productId: av.id, quantity: 1, optionIds: avOpts }], { tip: { percent: 10 } });
ok(r.status === 400, "customer-supplied tip rejected (400)");
r = await order(T4.code, [{ productId: av.id, quantity: 1, optionIds: avOpts }], { card: { number: "4242424242424242" } });
ok(r.status === 400, "card data can never be sent with an order (400)");
// $7.99 product: 799 + 104 HST = 903
r = await order(T2.code, [{ productId: pid, quantity: 1 }]);
const cashRounded = await cust(r);
ok(cashRounded.order.subtotal_cents === 799 && cashRounded.order.tax_cents === 104 && cashRounded.order.total_cents === 903, "$7.99 + HST $1.04 = $9.03 shown to the customer", cashRounded.order);
r = await order(T2.code, [{ productId: pid, quantity: 4 }]);
const cashDown = await cust(r);
ok(cashDown.order.total_cents === 3611, "4 × $7.99 = $36.11 (exact) before payment");
const hr = P("Huevos Rancheros");
const hrOpts = hr.groups.map((g) => g.options[0].id);
r = await order(T1.code, [{ productId: hr.id, quantity: 2, optionIds: hrOpts, extras: [{ extraId: X("Tortillas").id, quantity: 1 }] }, { productId: pid, quantity: 1 }]);
const cardOrder = await cust(r);
const sub2 = (hr.price_cents + 300) * 2 + 799;
const tip2 = Math.round(sub2 * 0.15);
const exp2 = computeTotals(sub2, 1300, "CARD", { customCents: tip2 });
ok(cardOrder.order.subtotal_cents === sub2 && cardOrder.order.total_cents === exp2.subtotalCents + exp2.taxCents, "multi-item order total exact", cardOrder.order);
ok(cardOrder.items[0].extras[0]?.name_en === "Tortillas", "attached extra snapshotted on the item");
const cardNoTip = await cust(await order(T1.code, [{ productId: pid, quantity: 1 }]));
const cardCustom = await cust(await order(T1.code, [{ productId: pid, quantity: 1 }]));
const pending1 = await cust(await order(T2.code, [{ productId: av.id, quantity: 1, optionIds: avOpts }]));

section("Kitchen & barista still see tickets, with payment method");
const kb = (await K("/api/station/KITCHEN")).data.tickets;
const kt = kb.find((x) => x.order_number === cashOrder.order.order_number);
ok(kt && kt.payment_method_selected === null && kt.payment_status === "PENDING" && kt.paid_method === null, "kitchen ticket shows Unpaid (no method until the cashier confirms)");
ok(kt.items.some((i) => i.name_en === "Arepas"), "standalone Arepas routed to kitchen ticket");
const bb = (await S("/api/station/BARISTA")).data.tickets;
ok(bb.some((x) => x.order_number === cashOrder.order.order_number && x.items.some((i) => i.name_en === "Cappuccino")), "cappuccino routed to barista ticket");
ok((await S("/api/station/KITCHEN")).status === 403, "barista still cannot read kitchen board");

section("11. Payment confirmation (cashier/admin)");
ok((await K(`/api/payments/${cashOrder.order.id}`, { method: "POST", json: { action: "confirm", method: "CASH" } })).status === 403, "kitchen cannot confirm payments → 403");
ok((await K("/api/cashier")).status === 403, "kitchen cannot open the counter queue");
ok((await S("/api/cashier")).status === 200, "barista opens the counter queue (Barista handles counter payments)");
const q = (await A("/api/cashier")).data;
ok(q.pending.length === 7, `cashier queue lists 7 pending orders`, q.pending.length);
r = await A(`/api/payments/${cashOrder.order.id}`, { method: "POST", json: { action: "confirm", method: "CASH", tipCents: 100 } });
ok(r.status === 400 && r.data.code === "CASH_TIP", "cash payment cannot carry a tip", r.data);
r = await A(`/api/payments/${cashOrder.order.id}`, { method: "POST", json: { action: "confirm", method: "CASH" } });
const cashExp = computeTotals(exact1.subtotalCents, 1300, "CASH", null);
ok(r.status === 200 && r.data.order.payment_status === "PAID" && r.data.order.paid_method === "CASH" && r.data.order.paid_at, "cashier records CASH; status PAID, timestamp recorded");
ok(r.data.order.total_cents === cashExp.totalCents && r.data.order.total_cents % 5 === 0 && r.data.order.tax_cents === exact1.taxCents, `cash rounded to 5¢ on the final amount only (${r.data.order.total_cents}¢), HST unchanged`);
r = await A(`/api/payments/${cashOrder.order.id}`, { method: "POST", json: { action: "confirm", method: "CASH" } });
ok(r.status === 409, "second confirmation blocked (no double counting)");
const kt2 = (await K("/api/station/KITCHEN")).data.tickets.find((x) => x.order_number === cashOrder.order.order_number);
ok(kt2?.payment_status === "PAID" && kt2.paid_method === "CASH", "station ticket now shows Paid · Cash");
// Baristas take payments by role: no extra permission needed.
const S2 = S;
r = await S2(`/api/payments/${cashRounded.order.id}`, { method: "POST", json: { action: "confirm", method: "CASH" } });
ok(r.status === 200 && r.data.order.total_cents === 905 && r.data.order.rounding_cents === 2, "Sofía (Barista) confirms cash: $9.03 → $9.05 (+2¢ stored separately)", r.data.order);
ok((await S2("/api/admin/analytics?from=2026-01-01&to=2026-12-31")).status === 403, "Barista still has no access to financial reports");
r = await A(`/api/payments/${cashDown.order.id}`, { method: "POST", json: { action: "confirm", method: "CASH" } });
ok(r.data.order.total_cents === 3610 && r.data.order.rounding_cents === -1, "$36.11 → cash $36.10 (rounded once on the total, not per item)", r.data.order);
r = await A(`/api/payments/${cardOrder.order.id}`, { method: "POST", json: { action: "confirm", method: "CARD", tipCents: tip2 } });
ok(r.data.order.paid_method === "CARD" && r.data.order.tip_cents === tip2 && r.data.order.rounding_cents === 0 && r.data.order.total_cents === exp2.totalCents, `card keeps exact cents; optional tip ${tip2}¢ entered by the cashier`, r.data.order);
r = await A(`/api/payments/${cardNoTip.order.id}`, { method: "POST", json: { action: "confirm", method: "CASH" } });
ok(r.data.order.paid_method === "CASH" && r.data.order.total_cents === 905 && r.data.order.rounding_cents === 2 && r.data.order.tip_cents === 0, "paid cash → cash rounding applied, no tip", r.data.order);
r = await A(`/api/payments/${cardCustom.order.id}`, { method: "POST", json: { action: "confirm", method: "CARD", tipCents: 99999999 } });
ok(r.status === 400, "absurd tip rejected");
r = await A(`/api/payments/${cardCustom.order.id}`, { method: "POST", json: { action: "confirm", method: "CARD" } });
ok(r.data.order.tip_cents === 0 && r.data.order.total_cents === 903, "card with no tip: $9.03 exactly — tips never added automatically");
r = await A(`/api/payments/${cardCustom.order.id}`, { method: "POST", json: { action: "refund", reason: "QA refund" } });
ok(r.status === 200 && r.data.order.payment_status === "REFUNDED", "admin refunds an order");
ok((await S2(`/api/payments/${cardNoTip.order.id}`, { method: "POST", json: { action: "refund", reason: "x" } })).status === 403, "Barista (non-admin) cannot refund");
r = await A(`/api/admin/orders/${cashOrder.order.id}`, { method: "POST", json: { action: "cancel" } });
ok(r.status === 400, "cancelling requires a reason");
r = await A(`/api/admin/orders/${cashOrder.order.id}`, { method: "POST", json: { action: "cancel", reason: "Customer left" } });
const cpo = (await A(`/api/admin/orders/${cashOrder.order.id}`)).data.order;
ok(r.status === 200 && cpo.status === "CANCELLED" && cpo.payment_status === "PAID" && cpo.refund_review === true,
  "cancelling a PAID order keeps the payment and flags a refund review (no automatic refund)", cpo);
r = await A(`/api/admin/orders/${pending1.order.id}`, { method: "POST", json: { action: "cancel", reason: "Duplicate order" } });
const pc = (await A(`/api/admin/orders/${pending1.order.id}`)).data.order;
ok(pc.payment_status === "CANCELLED" && pc.cancel_reason === "Duplicate order", "cancelling an unpaid order marks its payment CANCELLED and keeps the reason");

section("12–15. Analytics reconcile with confirmed payments");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date());
ok((await K(`/api/admin/analytics?from=${today}&to=${today}`)).status === 403, "kitchen cannot read financial reports");
const an = (await A(`/api/admin/analytics?from=${today}&to=${today}&granularity=day`)).data;
// Independent expectation from order records:
const ids = [cashOrder, cashRounded, cashDown, cardOrder, cardNoTip].map((o) => o.order.id);
const paid = await Promise.all(ids.map(async (id) => (await A(`/api/admin/orders/${id}`)).data.order));
const sum = (f) => paid.reduce((s, o) => s + f(o), 0);
const cashPaid = paid.filter((o) => o.paid_method === "CASH");
ok(an.range.orders === 5, "paid orders = 5 (refunded & unpaid excluded)", an.range.orders);
ok(an.methods.CASH.collected === cashPaid.reduce((s, o) => s + o.total_cents, 0), `cash collected = ${an.methods.CASH.collected}¢ (4 cash payments)`);
ok(an.methods.CASH.orders === 4 && an.methods.CARD.orders === 1, "cash orders 4, card orders 1 (refund nets out)", { c: an.methods.CASH.orders, k: an.methods.CARD.orders });
ok(an.range.collected === sum((o) => o.total_cents), "collected = Σ paid order totals");
ok(an.range.tips === exp2.tipCents && an.methods.CASH.tips === 0, "tips reported separately (card only)");
ok(an.range.tax === sum((o) => o.tax_cents), "tax reported separately");
ok(an.range.rounding === sum((o) => o.rounding_cents), `rounding adjustments tracked (${an.range.rounding}¢)`);
ok(an.range.sales === sum((o) => o.subtotal_cents), "net sales exclude tax, tips & rounding");
ok(an.range.refunds === 903 && an.range.refundCount === 1, "refund shown separately ($9.03)");
const pendingNow = (await A("/api/cashier")).data.pending;
ok(an.headline.outstanding.count === pendingNow.length && an.headline.outstanding.cents === pendingNow.reduce((s, o) => s + o.total_cents, 0), `outstanding = ${pendingNow.length} unpaid orders`);
const tableSum = an.byTable.reduce((s, t) => s + t.collected, 0);
ok(tableSum === an.range.collected, "Σ revenue by table = collected");
const t2 = an.byTable.find((x) => x.table_id === T2.id), t4 = an.byTable.find((x) => x.table_id === T4.id), t1 = an.byTable.find((x) => x.table_id === T1.id);
ok(t4.orders === 1 && t4.cash === cashOrder.order.total_cents, "Table 4: 1 cash order");
ok(t2.orders === 2 && t2.cash === 905 + 3610, "Table 2: 2 cash orders ($9.05 + $36.10)");
ok(t1.orders === 2 && t1.card === exp2.totalCents && t1.cash === 905 && t1.tips === exp2.tipCents, "Table 1: card + cash, tips attributed");
ok(an.series.reduce((s, b) => s + b.collected, 0) === an.range.collected, "chart buckets sum to collected");
ok(an.reconciliation.ok, "server reconciliation passes", an.reconciliation.issues);
const emp = an.products.find((p) => p.name_en === "Test Empanada");
ok(emp && emp.qty === 1 + 4 + 1 + 1, "product qty from paid orders only (refunded excluded)", emp);
const arep = an.extras.find((x) => x.name_en === "Arepas"), tort = an.extras.find((x) => x.name_en === "Tortillas");
ok(arep?.standalone === 1 && tort?.attached === 2, "extras: Arepas 1 standalone, Tortillas 2 attached");
ok(an.products.reduce((s, p) => s + p.revenue, 0) + an.extras.reduce((s, x) => s + x.revenue, 0) === an.range.sales, "Σ products + extras = net sales");
const wk = (await A(`/api/admin/analytics?from=${today}&to=${today}&granularity=week`)).data;
ok(wk.series.length === 1 && wk.series[0].collected === an.range.collected, "weekly grouping matches");
const mo = (await A(`/api/admin/analytics?from=2026-11-01&to=${today}&granularity=month`)).data;
ok(mo.series.length === 2 && mo.series[1].collected === an.range.collected && mo.series[0].collected === 0, "monthly grouping matches (Nov empty, Dec = today)");
ok(an.headline.today.collected === an.range.collected && an.headline.month.collected === an.range.collected, "today/week/month headline agree");

section("Tax setting is editable; placed orders keep their snapshot");
ok((await K("/api/admin/settings", { method: "PATCH", json: { tax_rate_bps: 0 } })).status === 403, "kitchen cannot edit tax");
r = await A("/api/admin/settings", { method: "PATCH", json: { tax_rate_bps: 500 } });
ok(r.data.tax_rate_bps === 500, "admin sets tax to 5%");
r = await order(T1.code, [{ productId: pid, quantity: 1 }]);
const at5 = await cust(r);
ok(at5.order.tax_cents === 40 && at5.order.tax_rate_bps === 500, "new order taxed at 5%");
const old = (await A(`/api/admin/orders/${cardOrder.order.id}`)).data.order;
ok(old.tax_rate_bps === 1300 && old.tax_cents === exp2.taxCents, "earlier order still at 13%");
await A("/api/admin/settings", { method: "PATCH", json: { tax_rate_bps: 1300 } });
await A(`/api/admin/orders/${at5.order.id}`, { method: "POST", json: { action: "cancel" } });

section("Delete product that has order history → archived, history intact");
r = await A(`/api/admin/products/${pid}`, { method: "DELETE" });
ok(r.data.archived === true, "ordered product is archived, not hard-deleted");
m = await menu();
ok(!P("Test Empanada"), "gone from customer menu");
const hist = (await A(`/api/admin/orders/${cashDown.order.id}`)).data;
ok(hist.items[0].name_en === "Test Empanada" && hist.order.total_cents === 3610, "past order still shows the item and price");
r = await A(`/api/admin/products/${pid}/restore`, { method: "POST" });
ok(r.status === 200, "product can be restored");
await A(`/api/admin/products/${pid}`, { method: "DELETE" });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
