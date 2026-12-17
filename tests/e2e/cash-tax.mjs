// Optional HST on cash payments (counter). Starts its own production server
// (`next start`) on a fresh demo database. Needs a build:
//   npm run build && node tests/e2e/cash-tax.mjs
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.CASH_TAX_TEST_PORT ?? 3130);
const B = `http://localhost:${PORT}`;
const DB_FILE = ".data/cash-tax-e2e.json";
let pass = 0, fail = 0;
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log("  ✓", msg); }
  else { fail++; console.log("  ✗", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ""); }
};
const section = (t) => console.log(`\n■ ${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cashRound = (c) => Math.round(c / 5) * 5;

let server = null;
async function startServer() {
  server = spawn(path.join("node_modules", ".bin", "next"), ["start", "-p", String(PORT)], {
    env: { ...process.env, DEMO_DB_FILE: DB_FILE, PORT: String(PORT),
      NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "", SUPABASE_URL: "", SUPABASE_SECRET_KEY: "", VERCEL: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stderr.on("data", (d) => process.env.DEBUG && process.stderr.write(d));
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${B}/api/setup`)).ok) return; } catch {}
    await sleep(250);
  }
  throw new Error("server did not start");
}
async function stopServer() {
  if (!server) return;
  const done = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  await done;
}
const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(/,(?=\s*\w+=)/).map((c) => c.split(";")[0].trim()).find((c) => c.startsWith("em_session=") && c.length > 12) ?? null;
async function call(cookie, p, opts = {}) {
  const res = await fetch(B + p, {
    method: opts.method ?? (opts.json ? "POST" : "GET"),
    redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(opts.json ? { "content-type": "application/json" } : {}) },
    body: opts.json ? JSON.stringify(opts.json) : undefined,
  });
  let data = null;
  try { data = JSON.parse(await res.text()); } catch {}
  return { status: res.status, data };
}
const anon = (p, o) => call(null, p, o);
async function login(identifier, password = "demo1234") {
  const res = await fetch(B + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier, password }) });
  const cookie = cookieOf(res);
  if (!cookie) throw new Error(`login ${identifier}: ${res.status}`);
  return (p, o) => call(cookie, p, o);
}

fs.mkdirSync(".data", { recursive: true });
fs.rmSync(DB_FILE, { force: true });

try {
  await startServer();
  const boss = await login("boss");
  const mateo = await login("mateo"); // Barista (takes payments)
  const ana = await login("ana"); // Kitchen (does not)
  const emps = (await boss("/api/admin/employees")).data.employees;
  const empId = (u) => emps.find((e) => e.username === u).id;
  const T1 = (await boss("/api/admin/tables")).data.tables[0];
  const menu = (await anon(`/api/menu?table=${T1.code}`)).data.menu;
  const prod = (n) => menu.categories.flatMap((c) => c.products).find((p) => p.name_en === n);
  const defaults = (p) => p.groups.filter((g) => g.min_select > 0).map((g) => (g.options.find((o) => o.is_default && o.available) ?? g.options.find((o) => o.available)).id);
  const latte = prod("Latte"), canuck = prod("The Canuck");
  const place = async (items) => (await anon("/api/orders", { json: { tableCode: T1.code, clientRequestId: crypto.randomUUID(), items } })).data;
  const one = (p, q = 1) => [{ productId: p.id, quantity: q, optionIds: defaults(p) }];
  const pay = (who, id, json) => who(`/api/payments/${id}`, { json: { action: "confirm", ...json } });
  const detail = async (id) => (await boss(`/api/admin/orders/${id}`)).data;
  // An order whose cash total needs rounding both with and without tax.
  let o1 = null;
  for (let q = 1; q <= 9 && !o1; q++) {
    const placed = await place([...one(latte, q), ...one(canuck)]);
    const d = (await detail(placed.orderId)).order;
    if (cashRound(d.subtotal_cents + d.tax_cents) !== d.subtotal_cents + d.tax_cents) o1 = { ...placed, o: d };
    else await boss(`/api/admin/orders/${placed.orderId}`, { json: { action: "cancel", reason: "test setup" } });
  }
  ok(!!o1, "found an order whose taxed cash total needs rounding (menu prices are whole 5¢, so without tax it is already round)", o1?.o);

  section("1. Cash with HST (the default)");
  const o2 = await place(one(latte, 3));
  const before2 = (await detail(o2.orderId)).order;
  let r = await pay(mateo, o2.orderId, { method: "CASH", totalCents: 1, taxCents: 0 }); // client numbers are ignored
  let d2 = await detail(o2.orderId);
  const exp2 = cashRound(before2.subtotal_cents + before2.tax_cents);
  ok(r.status === 200 && d2.order.total_cents === exp2 && d2.order.tax_cents === before2.tax_cents && d2.order.tax_waived_cents === 0, "no choice sent → HST charged, cash-rounded total; client totals ignored", d2.order);
  const p2 = d2.payments.find((p) => p.kind === "PAYMENT");
  ok(p2.tax_applied === true && p2.tax_cents === before2.tax_cents && p2.amount_cents === exp2 && p2.tax_waived_cents === 0, "payment row: tax applied, HST and amount collected stored", p2);
  ok(!d2.activity.some((a) => a.action === "TAX_REMOVED"), "no tax-removal event");

  section("2. Cash without HST");
  const before1 = o1.o;
  r = await pay(mateo, o1.orderId, { method: "CASH", applyTax: false });
  ok(r.status === 400 && r.data?.code === "TAX_REASON_REQUIRED", "no tax without a reason → 400", r);
  r = await pay(mateo, o1.orderId, { method: "CASH", applyTax: false, taxReason: " " });
  ok(r.status === 400, "blank reason → 400", r);
  r = await pay(mateo, o1.orderId, { method: "CARD", applyTax: false, taxReason: "try" });
  ok(r.status === 400 && r.data?.code === "TAX_REQUIRED_CARD", "card with no tax → 400", r);
  ok((await detail(o1.orderId)).order.payment_status === "PENDING", "refused attempts recorded nothing");
  r = await pay(mateo, o1.orderId, { method: "CASH", applyTax: false, taxReason: "Tax-exempt status card shown", receivedCents: 10000, totalCents: 5 });
  const d1 = await detail(o1.orderId);
  const exp1 = cashRound(before1.subtotal_cents);
  ok(r.status === 200 && d1.order.subtotal_cents === before1.subtotal_cents && d1.order.tax_cents === 0 && d1.order.total_cents === exp1, `no tax: subtotal kept, HST $0.00, total = subtotal cash-rounded (${exp1}¢)`, d1.order);
  ok(d1.order.rounding_cents === exp1 - before1.subtotal_cents, "cash rounding rule applied to the untaxed amount", d1.order.rounding_cents);
  ok(cashRound(before1.subtotal_cents + before1.tax_cents) !== before1.subtotal_cents + before1.tax_cents, "the same order would have been rounded with tax");
  ok(d1.order.tax_waived_cents === before1.tax_cents && d1.order.tax_waived_by === empId("mateo") && d1.order.tax_waived_reason === "Tax-exempt status card shown", "order keeps the removed HST, who removed it and why", d1.order);
  const p1 = d1.payments.find((p) => p.kind === "PAYMENT");
  ok(p1.tax_applied === false && p1.tax_cents === 0 && p1.tax_waived_cents === before1.tax_cents && p1.amount_cents === exp1 && p1.received_cents === 10000 && p1.tax_waived_by === empId("mateo"), "payment row: no tax, amount collected, cash received, waiver attributed", p1);
  const ev = d1.activity.find((a) => a.action === "TAX_REMOVED");
  ok(ev && ev.employee_id === empId("mateo") && ev.created_at && ev.details.includes(`${before1.tax_cents}¢`) && ev.details.includes("Tax-exempt status card shown"), "audit event: employee, order, time, amount, reason", ev);
  const items1 = (await detail(o1.orderId)).items;
  ok(items1.length === 2 && items1.reduce((n, i) => n + i.line_total_cents, 0) === before1.subtotal_cents, "order items unchanged");

  section("3. Where the tax status shows");
  const cust = (await anon(`/api/orders/${o1.orderId}?token=${encodeURIComponent(o1.token)}`)).data.order;
  ok(cust.tax_waived === true && cust.tax_cents === 0 && cust.total_cents === exp1, "customer page: no tax shown, totals add up", cust);
  ok(!JSON.stringify(cust).includes("Tax-exempt") && !("tax_waived_by" in cust), "customer page: reason and employee stay private");
  const recent = (await mateo("/api/counter/recent")).data.orders.find((o) => o.id === o1.orderId);
  ok(recent.tax_waived_cents === before1.tax_cents && recent.payments[0].tax_applied === false && recent.payments[0].tax_waived_cents === before1.tax_cents, "recent orders: payment marked no tax", recent.payments);
  const list = (await boss(`/api/admin/orders?number=${o1.orderNumber}`)).data;
  const row = (list.orders ?? list.rows ?? []).find((o) => o.id === o1.orderId);
  ok(row && row.tax_waived_cents === before1.tax_cents, "history list carries the tax status", row);

  section("4. Card always charges HST");
  const o3 = await place(one(latte, 2));
  const b3 = (await detail(o3.orderId)).order;
  r = await pay(mateo, o3.orderId, { method: "CARD", tipCents: 100 });
  const d3 = await detail(o3.orderId);
  ok(r.status === 200 && d3.order.tax_cents === b3.tax_cents && d3.order.total_cents === b3.subtotal_cents + b3.tax_cents + 100 && d3.order.rounding_cents === 0, "card: exact cents with HST + terminal tip", d3.order);
  ok(d3.payments[0].tax_applied === true, "card payment marked taxed");

  section("5. Duplicate and concurrent attempts");
  const o4 = await place(one(latte));
  const attempts = await Promise.all([
    pay(mateo, o4.orderId, { method: "CASH" }),
    pay(boss, o4.orderId, { method: "CASH", applyTax: false, taxReason: "race" }),
    pay(mateo, o4.orderId, { method: "CASH", applyTax: false, taxReason: "race" }),
    pay(boss, o4.orderId, { method: "CARD" }),
    pay(mateo, o4.orderId, { method: "CASH" }),
  ]);
  const wins = attempts.filter((a) => a.status === 200).length;
  ok(wins === 1 && attempts.filter((a) => a.status === 409).length === 4, "5 simultaneous confirmations → exactly 1 recorded, 4 refused (409)", attempts.map((a) => a.status));
  const d4 = await detail(o4.orderId);
  ok(d4.payments.filter((p) => p.kind === "PAYMENT").length === 1, "one payment row");
  const w = d4.payments[0];
  ok(w.amount_cents === d4.order.total_cents && (w.tax_applied ? d4.order.tax_waived_cents === 0 : d4.order.tax_cents === 0), "order and payment agree on the winning choice", { w, o: d4.order });
  r = await pay(mateo, o1.orderId, { method: "CASH" });
  ok(r.status === 409, "paying an already paid order again → 409");

  section("6. Permissions");
  const o5 = await place(one(latte));
  r = await pay(ana, o5.orderId, { method: "CASH", applyTax: false, taxReason: "kitchen" });
  ok(r.status === 403, "kitchen can't take payments or remove tax", r.status);
  r = await anon(`/api/payments/${o5.orderId}`, { json: { action: "confirm", method: "CASH", applyTax: false, taxReason: "x" } });
  ok(r.status === 401, "no session → 401", r.status);

  section("7. Historical integrity");
  const snap = JSON.stringify((await detail(o2.orderId)).payments) + JSON.stringify((await detail(o3.orderId)).payments);
  r = await boss(`/api/payments/${o1.orderId}`, { json: { action: "refund", reason: "test refund" } });
  const ref = (await detail(o1.orderId)).payments.find((p) => p.kind === "REFUND");
  ok(r.status === 200 && ref.amount_cents === exp1 && ref.tax_cents === 0, "refund of a no-tax payment returns what was collected, no HST", ref);
  ok(JSON.stringify((await detail(o2.orderId)).payments) + JSON.stringify((await detail(o3.orderId)).payments) === snap, "other payments untouched");
} catch (e) {
  fail++;
  console.log("  ✗ crashed:", e);
} finally {
  await stopServer();
  fs.rmSync(DB_FILE, { force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
