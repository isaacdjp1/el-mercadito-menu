// Independent orders at one table, Barista accept / cancel / payments,
// preparation estimate (±5) and customer web-push notifications.
// Starts its own production server (`next start`) on a fresh demo database
// and a local mock push service that DECRYPTS what it receives, so the test
// proves which browser got which message. Needs a build:
//   npm run build && npm run test:flow
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import { execFileSync } from "node:child_process";
import path from "node:path";
import ece from "http_ece";

const PORT = Number(process.env.FLOW_TEST_PORT ?? 3110);
const PUSH_PORT = PORT + 1;
const B = `http://localhost:${PORT}`;
const PUSH = `https://127.0.0.1:${PUSH_PORT}`;
// web-push only speaks HTTPS: the mock push service gets a throw-away
// self-signed certificate, trusted only by the test server (NODE_EXTRA_CA_CERTS).
const CERT_DIR = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "push-mock-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
  "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
  "-keyout", path.join(CERT_DIR, "key.pem"), "-out", path.join(CERT_DIR, "cert.pem")], { stdio: "ignore" });
const DB_FILE = ".data/flow-e2e.json";
let pass = 0, fail = 0;
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log("  ✓", msg); }
  else { fail++; console.log("  ✗", msg, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ""); }
};
const section = (t) => console.log(`\n■ ${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ───────────────────────────── Mock push service ────────────────────────────
// Each "phone" has its own ECDH key pair + auth secret, exactly like a browser.
const phones = new Map(); // name → { ecdh, auth, p256dh, inbox: [], status }
function phone(name, status = 201) {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const p = { name, ecdh, auth: auth.toString("base64url"), p256dh: ecdh.getPublicKey().toString("base64url"), inbox: [], raw: [], status, endpoint: `${PUSH}/push/${name}` };
  phones.set(name, p);
  return p;
}
const pushServer = https.createServer({ key: fs.readFileSync(path.join(CERT_DIR, "key.pem")), cert: fs.readFileSync(path.join(CERT_DIR, "cert.pem")) }, (req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const name = decodeURIComponent((req.url ?? "").replace(/^\/push\//, ""));
    const p = phones.get(name);
    if (!p) { res.writeHead(404).end(); return; }
    p.raw.push({ headers: req.headers });
    if (p.status !== 201) { res.writeHead(p.status).end(); return; }
    try {
      const plain = ece.decrypt(Buffer.concat(chunks), { version: "aes128gcm", privateKey: p.ecdh, authSecret: p.auth });
      p.inbox.push(JSON.parse(plain.toString("utf8")));
    } catch (e) {
      p.inbox.push({ decryptError: e.message });
    }
    res.writeHead(201).end();
  });
});
await new Promise((r) => pushServer.listen(PUSH_PORT, "127.0.0.1", r));

// ───────────────────────────── App server ───────────────────────────────────
let server = null;
async function startServer() {
  server = spawn(path.join("node_modules", ".bin", "next"), ["start", "-p", String(PORT)], {
    env: { ...process.env, DEMO_DB_FILE: DB_FILE, PORT: String(PORT), PUSH_TEST_ENDPOINT_ORIGIN: PUSH, NODE_EXTRA_CA_CERTS: path.join(CERT_DIR, "cert.pem"),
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
    headers: { ...(cookie ? { cookie } : {}), ...(opts.json ? { "content-type": "application/json" } : {}), ...(opts.headers ?? {}) },
    body: opts.json ? JSON.stringify(opts.json) : undefined,
  });
  let data = null;
  try { data = JSON.parse(await res.text()); } catch {}
  return { status: res.status, data };
}
const anon = (p, o) => call(null, p, o);
async function login(identifier, password = "demo1234") {
  const r = await call(null, "/api/auth/login", { json: { identifier, password } });
  if (!r.status || r.status >= 400) throw new Error(`login ${identifier}: ${r.status}`);
  const res = await fetch(B + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier, password }) });
  const cookie = cookieOf(res);
  return (p, o) => call(cookie, p, o);
}
const waitFor = async (fn, ms = 4000) => {
  for (let t = 0; t < ms; t += 100) { if (fn()) return true; await sleep(100); }
  return fn();
};

fs.mkdirSync(".data", { recursive: true });
fs.rmSync(DB_FILE, { force: true });

try {
  await startServer();
  const boss = await login("boss");
  const sofia = await login("sofia"); // Barista (Spanish)
  const mateo = await login("mateo"); // Barista
  const ana = await login("ana"); // Kitchen

  const tables = (await boss("/api/admin/tables")).data.tables;
  const T1 = tables[0], T2 = tables[1];
  const menu = (await anon(`/api/menu?table=${T1.code}`)).data.menu;
  const all = menu.categories.flatMap((c) => c.products).filter((p) => p.available);
  const line = (p, quantity = 1) => ({
    productId: p.id, quantity,
    optionIds: p.groups.filter((g) => g.min_select > 0).map((g) => (g.options.find((o) => o.is_default && o.available) ?? g.options.find((o) => o.available)).id),
  });
  const drinks = all.filter((p) => p.station === "BARISTA");
  const food = all.filter((p) => p.station === "KITCHEN");
  const place = (table, items, extra = {}) => anon("/api/orders", { json: { tableCode: table.code, clientRequestId: crypto.randomUUID(), items, ...extra } });
  const custView = (o) => anon(`/api/orders/${o.orderId}?token=${encodeURIComponent(o.token)}`);
  const counter = async (who = sofia) => (await who("/api/counter")).data.orders;

  // ─────────────────────────────────────────────────────────────────────────
  section("1. Several phones at the same table: independent orders");
  const bodies = [
    { tableCode: T1.code, clientRequestId: crypto.randomUUID(), items: [line(drinks[0], 1)], language: "en" },
    { tableCode: T1.code, clientRequestId: crypto.randomUUID(), items: [line(drinks[1], 2), line(food[0], 1)], language: "es" },
    { tableCode: T1.code, clientRequestId: crypto.randomUUID(), items: [line(food[1], 1)], language: "en" },
  ];
  // Three phones submit at the same moment.
  const placed = (await Promise.all(bodies.map((b) => anon("/api/orders", { json: b })))).map((r) => r.data);
  const [A, Bo, C] = placed;
  ok(placed.every((p) => p?.orderId && p.token), "three simultaneous orders from three phones are all accepted", placed);
  ok(new Set(placed.map((p) => p.orderId)).size === 3 && new Set(placed.map((p) => p.orderNumber)).size === 3, "each order has its own id and its own order number");
  ok(placed.every((p) => String(p.orderNumber) !== String(T1.number) && p.orderId !== T1.id), "the table number is never used as the order id");
  const views = await Promise.all(placed.map(custView));
  ok(views.every((v) => v.data.order.table_name === T1.name), "all three belong to the same table", views.map((v) => v.data.order.table_name));
  ok(views[0].data.items.length === 1 && views[1].data.items.length === 2 && views[2].data.items.length === 1, "each order has only its own items (carts never shared)", views.map((v) => v.data.items.length));
  ok(new Set(views.map((v) => v.data.order.total_cents)).size >= 2 && views.every((v) => v.data.order.tax_cents > 0 && v.data.order.total_cents === v.data.order.subtotal_cents + v.data.order.tax_cents),
    "each order has its own subtotal, HST and total", views.map((v) => [v.data.order.subtotal_cents, v.data.order.tax_cents, v.data.order.total_cents]));
  const replay = await anon("/api/orders", { json: bodies[0] });
  ok(replay.data.orderId === A.orderId && replay.data.duplicate === true, "a repeated submit (same request id) never creates a second order");
  ok((await anon(`/api/orders/${A.orderId}?token=${encodeURIComponent(Bo.token)}`)).status === 404, "phone B's token cannot open phone A's order");
  ok((await anon(`/api/orders/${A.orderId}`)).status === 404, "no token, no order");
  // 2 more simultaneous orders at another table, to be sure numbers don't clash under load
  const more = (await Promise.all([1, 2, 3, 4, 5].map(() => place(T2, [line(drinks[0])])))).map((r) => r.data);
  ok(new Set([...placed, ...more].map((p) => p.orderNumber)).size === 8, "8 concurrent orders, 8 distinct numbers");
  let co = await counter();
  const t1 = co.filter((o) => o.table_id === T1.id);
  ok(t1.length === 3 && t1.every((o) => o.status === "NEW" && o.payment_status === "PENDING"), "Barista counter: Table 1 shows 3 separate orders, all New · Unpaid", t1.map((o) => [o.order_number, o.status, o.payment_status]));
  ok(co.every((o) => !("public_token" in o) && !("client_request_id" in o)), "the counter never receives customers' private order tokens");
  const adminT1 = (await boss(`/api/admin/orders?table=${T1.id}`)).data;
  const adminList = adminT1?.orders ?? adminT1;
  ok(Array.isArray(adminList) && [A, Bo, C].every((p) => adminList.some((o) => o.id === p.orderId)), "Boss: filtering by Table 1 lists every order with its own id", adminT1 && Object.keys(adminT1));

  // ─────────────────────────────────────────────────────────────────────────
  section("2. Permissions: Kitchen and customers can't manage orders or payments");
  ok((await ana("/api/counter")).status === 403, "Kitchen can't open the counter");
  ok((await ana(`/api/counter/${A.orderId}`, { json: { action: "accept" } })).status === 403, "Kitchen can't accept a whole order at the counter");
  ok((await ana(`/api/counter/${A.orderId}`, { json: { action: "cancel", reason: "test" } })).status === 403, "Kitchen can't cancel an order");
  ok((await ana(`/api/payments/${A.orderId}`, { json: { action: "confirm", method: "CASH" } })).status === 403, "Kitchen can't take payments");
  ok((await anon(`/api/payments/${A.orderId}`, { json: { action: "confirm", method: "CASH" } })).status === 401, "a customer can't mark an order paid");
  ok((await anon(`/api/counter/${A.orderId}`, { json: { action: "accept" } })).status === 401, "a customer can't accept or cancel");
  ok((await anon(`/api/estimate/${A.orderId}`, { json: { minutes: 5 } })).status === 401, "a customer can't change the estimate");
  const badPrice = await anon("/api/orders", { json: { ...bodies[0], clientRequestId: crypto.randomUUID(), items: [{ ...line(drinks[0]), unit_price_cents: 1 }] } });
  ok(badPrice.status === 400 || (badPrice.data?.orderId && (await custView(badPrice.data)).data.order.subtotal_cents === views[0].data.order.subtotal_cents), "customer-sent prices are ignored/refused: the server prices every order");
  const payField = await anon("/api/orders", { json: { ...bodies[0], clientRequestId: crypto.randomUUID(), payment_status: "PAID" } });
  ok(payField.status === 400, "customers can't send a payment status with an order");

  // ─────────────────────────────────────────────────────────────────────────
  section("3. Push subscriptions: each phone only for its own order");
  const key = (await anon("/api/push/key")).data.publicKey;
  ok(typeof key === "string" && key.length > 80 && !/private/i.test(JSON.stringify((await anon("/api/push/key")).data)), "public VAPID key is served; nothing private");
  const pa = phone("phone-a"), pb = phone("phone-b"), pc = phone("phone-c-es"), pgone = phone("phone-expired", 410);
  const sub = (o, ph, lang = "en", token = o.token) =>
    anon(`/api/orders/${o.orderId}/push`, { json: { token, endpoint: ph.endpoint, keys: { p256dh: ph.p256dh, auth: ph.auth }, lang } });
  ok((await sub(A, pa, "en", Bo.token)).status === 404, "subscribing to someone else's order (wrong token) is refused");
  ok((await anon(`/api/orders/${A.orderId}/push`, { json: { token: A.token, endpoint: "https://evil.example.com/collect", keys: { p256dh: pa.p256dh, auth: pa.auth } } })).status === 400, "only browser push services are accepted as endpoints (no requests to arbitrary hosts)");
  ok((await anon(`/api/orders/${A.orderId}/push`, { json: { token: A.token, endpoint: pa.endpoint, keys: { p256dh: pa.p256dh, auth: pa.auth } }, headers: { origin: "https://evil.example.com" } })).status === 403, "cross-site subscription requests are refused");
  let r = await sub(A, pa);
  ok(r.status === 200 && r.data.delivered === true, "phone A subscribes to order A and receives the confirmation", r.data);
  ok((await sub(Bo, pb)).data?.delivered === true, "phone B subscribes to order B");
  ok((await sub(C, pc, "es")).data?.delivered === true, "phone C subscribes to order C (Spanish)");
  r = await sub(C, pgone);
  ok(r.status === 200 && r.data.delivered === false, "an expired subscription (push service answers 410) is not delivered");
  await waitFor(() => pa.inbox.length >= 1 && pb.inbox.length >= 1 && pc.inbox.length >= 1);
  ok(pa.inbox[0]?.event === "subscribed" && pa.inbox[0]?.title === `Order #${A.orderNumber} received`, "decrypted: phone A got 'Order #A received' (notifications on)", pa.inbox[0]);
  ok(pc.inbox[0]?.title === `Pedido #${C.orderNumber} recibido` && /Notificaciones activadas/.test(pc.inbox[0].body), "Spanish subscription receives Spanish text", pc.inbox[0]);
  const hdr = pa.raw[0]?.headers ?? {};
  ok(/^vapid t=.+, k=.+/.test(hdr.authorization ?? "") && hdr["content-encoding"] === "aes128gcm" && Number(hdr.ttl) > 0, "sent with VAPID authorization, aes128gcm encryption and a TTL");
  await sleep(700); // the demo database is written to disk shortly after each change
  const subsAfter = JSON.parse(fs.readFileSync(DB_FILE, "utf8")).tables.push_subscriptions;
  ok(subsAfter.length === 3 && !subsAfter.some((s) => s.endpoint === pgone.endpoint), "the expired subscription was deleted", subsAfter.map((s) => s.endpoint));

  // ─────────────────────────────────────────────────────────────────────────
  section("4. Barista accepts (once), customer is notified, estimate starts");
  const before = pa.inbox.length, beforeB = pb.inbox.length;
  const [acc1, acc2] = await Promise.all([sofia(`/api/counter/${A.orderId}`, { json: { action: "accept" } }), mateo(`/api/counter/${A.orderId}`, { json: { action: "accept" } })]);
  ok([acc1.status, acc2.status].sort().join() === "200,409", "two Baristas accept at the same instant: exactly one wins", [acc1.status, acc2.status]);
  const accepted = (acc1.status === 200 ? acc1 : acc2).data.order;
  ok(accepted.status === "ACCEPTED" && accepted.accepted_by && accepted.accepted_at && accepted.prep_minutes === 15 && accepted.prep_started_at, "order ACCEPTED: who, exact time, default 15-minute estimate started", accepted);
  ok(accepted.payment_status === "PENDING", "accepting never marks an order paid");
  ok((await sofia(`/api/counter/${A.orderId}`, { json: { action: "accept" } })).data?.code === "ALREADY_ACCEPTED", "accepting again is refused (ALREADY_ACCEPTED)");
  await waitFor(() => pa.inbox.length > before);
  const accMsg = pa.inbox.at(-1);
  ok(accMsg?.event === "accepted" && accMsg.title === `Order #${A.orderNumber} accepted` && /15 min/.test(accMsg.body) && /Expected ready time: \d{1,2}:\d{2} [AP]M/.test(accMsg.body), "phone A notified: accepted, 15 min, expected ready time", accMsg);
  ok(!/\$|¢|\d+\.\d{2}/.test(accMsg.body) && !views[0].data.items.some((i) => accMsg.body.includes(i.name_en)), "notification carries no prices, items or names");
  await sleep(300);
  ok(pb.inbox.length === beforeB && pc.inbox.every((m) => m.event === "subscribed"), "phones B and C received nothing about order A");
  let cv = (await custView(A)).data.order;
  ok(cv.status === "ACCEPTED" && cv.prep_minutes === 15 && cv.prep_started_at && cv.accepted_at, "customer page: accepted, 15 min estimate", cv);
  ok(!("accepted_by" in cv) && !("cancel_reason" in cv) && !("handled_by" in cv), "customer page never exposes employee ids or internal notes");
  co = await counter();
  ok(co.find((o) => o.id === A.orderId)?.status === "ACCEPTED", "the accepted order stays on the Barista counter");

  // ─────────────────────────────────────────────────────────────────────────
  section("5. Preparation estimate: +5 / −5, validation, notifications");
  const est = (who, o, minutes, expected) => who(`/api/estimate/${o.orderId}`, { json: { minutes, expected } });
  let n0 = pa.inbox.length;
  r = await est(sofia, A, 20, 15);
  ok(r.status === 200 && r.data.prep_minutes === 20, "+5: 15 → 20 min");
  await waitFor(() => pa.inbox.length > n0);
  ok(pa.inbox.at(-1)?.event === "estimate" && /Now 20 min/.test(pa.inbox.at(-1).body), "customer notified of the new estimate (20 min)", pa.inbox.at(-1));
  r = await est(mateo, A, 15, 20);
  ok(r.status === 200 && r.data.prep_minutes === 15, "−5: 20 → 15 min");
  ok((await est(sofia, A, 10, 20)).data?.code === "ESTIMATE_CHANGED", "a stale screen can't silently overwrite a colleague's change");
  for (const bad of [0, -5, 7, 245])
    ok((await est(sofia, A, bad, 15)).status === 400, `invalid estimate ${bad} is refused`);
  cv = (await custView(A)).data.order;
  ok(cv.prep_minutes === 15, "customer page shows the current estimate in real time");
  ok((await est(ana, A, 20, 15)).status === 403, "Kitchen can't change the estimate of an order with nothing for the kitchen");
  ok((await est(sofia, C, 20, null)).data?.code === "NOT_ACCEPTED", "no estimate before the order is accepted");

  // ─────────────────────────────────────────────────────────────────────────
  section("6. Payments: cash (rounded), card (exact), never twice, other orders untouched");
  const totalA = (await custView(A)).data.order.total_cents;
  const cashDue = Math.round(totalA / 5) * 5;
  r = await sofia(`/api/payments/${A.orderId}`, { json: { action: "confirm", method: "CASH", receivedCents: cashDue - 5 } });
  ok(r.status === 400 && r.data.code === "RECEIVED_TOO_LOW", "cash received below the amount due is refused");
  const [p1, p2] = await Promise.all([
    sofia(`/api/payments/${A.orderId}`, { json: { action: "confirm", method: "CASH", receivedCents: 5000 } }),
    mateo(`/api/payments/${A.orderId}`, { json: { action: "confirm", method: "CARD" } }),
  ]);
  ok([p1.status, p2.status].sort().join() === "200,409", "two confirmations at once: exactly one payment", [p1.status, p2.status]);
  const paidA = (p1.status === 200 ? p1 : p2).data.order;
  ok(paidA.payment_status === "PAID" && paidA.paid_by && paidA.paid_at, "order A PAID with employee and timestamp");
  if (paidA.paid_method === "CASH") ok(paidA.total_cents % 5 === 0 && paidA.total_cents === cashDue, "cash: Canadian rounding to 5¢ applied", paidA.total_cents);
  else ok(paidA.total_cents === totalA, "card: exact cents", paidA.total_cents);
  ok((await sofia(`/api/payments/${A.orderId}`, { json: { action: "confirm", method: "CARD" } })).status === 409, "an already-paid order can't be paid again");
  const viewsNow = await Promise.all([Bo, C].map(custView));
  ok(viewsNow.every((v) => v.data.order.payment_status === "PENDING"), "paying order A didn't change orders B and C (same table)");
  // Accept and pay B by card (exact), C stays unpaid
  await sofia(`/api/counter/${Bo.orderId}`, { json: { action: "accept" } });
  r = await sofia(`/api/payments/${Bo.orderId}`, { json: { action: "confirm", method: "CARD" } });
  const bTotal = viewsNow[0].data.order.total_cents;
  ok(r.data.order.paid_method === "CARD" && r.data.order.total_cents === bTotal && r.data.order.rounding_cents === 0, "card payment keeps exact cents (no rounding)", r.data.order);
  co = await counter();
  const mine = new Set([A, Bo, C].map((p) => p.orderId));
  const rowsT1 = co.filter((o) => mine.has(o.id)).map((o) => [o.order_number, o.payment_status, o.paid_method, o.status]);
  ok(rowsT1.length === 3 && rowsT1.find((x) => x[0] === Bo.orderNumber)[1] === "PAID" && rowsT1.find((x) => x[0] === C.orderNumber)[1] === "PENDING",
    "Table 1 on the counter: each order with its own payment status", rowsT1);
  // Cash with change, recorded in the ledger
  const D = (await place(T1, [line(drinks[0], 3)])).data;
  await sofia(`/api/counter/${D.orderId}`, { json: { action: "accept" } });
  const dTotal = (await custView(D)).data.order.total_cents;
  r = await sofia(`/api/payments/${D.orderId}`, { json: { action: "confirm", method: "CASH", receivedCents: 5000 } });
  const dDet = (await boss(`/api/admin/orders/${D.orderId}`)).data;
  const payRow = dDet.payments.find((p) => p.kind === "PAYMENT");
  ok(payRow?.received_cents === 5000 && payRow.amount_cents === Math.round(dTotal / 5) * 5, "cash: amount received recorded (change = received − rounded total)", payRow);
  ok(dDet.activity.some((a) => a.action === "CASH_RECEIVED" && a.details.includes(`change ${5000 - payRow.amount_cents}¢`)), "the change given is in the order history");

  // ─────────────────────────────────────────────────────────────────────────
  section("7. Ready: countdown stops, customer notified; completed");
  // Phone A's order: drinks ticket through the station workflow.
  const bar = (await sofia("/api/station/barista")).data.tickets.find((t) => t.order_id === A.orderId);
  ok(bar && bar.prep_minutes === 15 && bar.order_status === "ACCEPTED" && bar.payment_status === "PAID" && bar.paid_method, "station ticket shows the order's estimate and payment", bar && { m: bar.prep_minutes, s: bar.order_status, p: bar.payment_status });
  await sofia(`/api/tickets/${bar.id}`, { json: { action: "accept" } });
  n0 = pa.inbox.length;
  await sofia(`/api/tickets/${bar.id}`, { json: { action: "ready_all" } });
  cv = (await custView(A)).data.order;
  ok(cv.status === "READY" && cv.ready_at, "order READY with a ready time (the countdown stops)");
  await waitFor(() => pa.inbox.some((m, i) => i >= n0 && m.event === "ready"));
  ok(pa.inbox.slice(n0).some((m) => m.event === "ready" && m.title === `Order #${A.orderNumber} is ready!`), "phone A notified: ready", pa.inbox.slice(n0));
  ok((await est(sofia, A, 20, 15)).data?.code === "NOT_IN_PREPARATION", "no estimate changes once the order is ready");
  n0 = pa.inbox.length;
  await sofia(`/api/tickets/${bar.id}`, { json: { action: "complete" } });
  await waitFor(() => pa.inbox.length > n0);
  ok((await custView(A)).data.order.status === "COMPLETED" && pa.inbox.at(-1)?.event === "completed", "completed: order COMPLETED and phone A notified");

  // ─────────────────────────────────────────────────────────────────────────
  section("8. Kitchen and Barista keep independent workflows");
  // Order B has a drink and a dish. Kitchen marks the dish READY; the Barista can no longer cancel it.
  const kt = (await ana("/api/station/kitchen")).data.tickets.find((t) => t.order_id === Bo.orderId);
  ok(kt && kt.prep_minutes === 15, "kitchen ticket shows the order's estimate");
  r = await est(ana, Bo, 25, 15);
  ok(r.status === 200, "Kitchen adjusts the estimate of an order with kitchen items (+10)");
  // Kitchen tickets arrive already received; the cook's only action is READY.
  ok(kt.status === "ACCEPTED" && !kt.accepted_by, "kitchen ticket was received automatically");
  await ana(`/api/tickets/${kt.id}`, { json: { action: "ready" } });
  const bt = (await sofia("/api/station/barista")).data.tickets.find((t) => t.order_id === Bo.orderId);
  ok(bt.status === "NEW" && kt, "Barista ticket of the same order is still NEW: stations are independent");
  r = await sofia(`/api/counter/${Bo.orderId}`, { json: { action: "cancel", reason: "Customer changed mind" } });
  ok(r.status === 409 && r.data.code === "KITCHEN_STARTED", "Barista can't cancel once the kitchen marked the food READY (needs the Boss)", r.data);

  // ─────────────────────────────────────────────────────────────────────────
  section("9. Cancel with a reason; history kept; paid orders flagged for the Boss");
  n0 = pc.inbox.length;
  ok((await sofia(`/api/counter/${C.orderId}`, { json: { action: "cancel", reason: "" } })).status === 400, "a reason is required");
  r = await sofia(`/api/counter/${C.orderId}`, { json: { action: "cancel", reason: "Item unavailable" } });
  ok(r.status === 200 && r.data.order.status === "CANCELLED" && r.data.order.payment_status === "CANCELLED" && r.data.order.cancel_reason === "Item unavailable" && r.data.order.cancelled_by && r.data.order.cancelled_at,
    "unpaid order cancelled: employee, time and reason recorded", r.data.order);
  ok((await sofia(`/api/counter/${C.orderId}`, { json: { action: "cancel", reason: "again" } })).data?.code === "ALREADY_CANCELLED", "cancelling twice is refused");
  await waitFor(() => pc.inbox.length > n0);
  ok(pc.inbox.at(-1)?.event === "cancelled" && pc.inbox.at(-1).title === `Pedido #${C.orderNumber} cancelado`, "phone C notified (Spanish): cancelled", pc.inbox.at(-1));
  const cDet = (await boss(`/api/admin/orders/${C.orderId}`)).data;
  ok(cDet.order && cDet.items.length === 1 && cDet.items.every((i) => i.status === "CANCELLED"), "the cancelled order and its items are kept (never deleted)");
  // Paid order cancelled by the Boss (kitchen started) → refund review, no refund
  r = await boss(`/api/admin/orders/${Bo.orderId}`, { json: { action: "cancel", reason: "Wrong table, customer left" } });
  const bDet = (await boss(`/api/admin/orders/${Bo.orderId}`)).data;
  ok(r.status === 200 && bDet.order.status === "CANCELLED" && bDet.order.payment_status === "PAID" && bDet.order.refund_review === true, "the Boss can cancel; the PAID order is flagged for refund review", bDet.order);
  ok(!bDet.payments.some((p) => p.kind === "REFUND"), "no refund was recorded automatically");
  ok(bDet.activity.some((a) => a.action === "REFUND_REVIEW_REQUIRED"), "history: refund review required");
  co = await counter();
  ok(co.some((o) => o.id === Bo.orderId && o.refund_review), "the refund review stays visible on the counter");
  ok((await sofia(`/api/admin/orders/${Bo.orderId}`, { json: { action: "close_review", note: "ok" } })).status === 403, "a Barista can't close a refund review");
  r = await boss(`/api/payments/${Bo.orderId}`, { json: { action: "refund", reason: "Customer left before eating" } });
  ok(r.status === 200 && r.data.order.payment_status === "REFUNDED" && r.data.order.refund_review === false, "the Boss refunds: review closed");

  // ─────────────────────────────────────────────────────────────────────────
  section("10. Complete history for the Boss");
  const aDet = (await boss(`/api/admin/orders/${A.orderId}`)).data;
  const acts = aDet.activity.map((a) => a.action);
  for (const need of ["ORDER_PLACED", "ORDER_ACCEPTED", "PREP_ESTIMATE_CHANGED", "PAYMENT_CONFIRMED", "ORDER_READY", "ORDER_COMPLETED"])
    ok(acts.includes(need), `history has ${need}`, acts);
  const accAct = aDet.activity.find((a) => a.action === "ORDER_ACCEPTED");
  ok(accAct.employee_id && accAct.from_status === "NEW" && accAct.to_status === "ACCEPTED" && accAct.created_at, "acceptance: employee, previous → new status, time");
  ok(aDet.activity.filter((a) => a.action === "PREP_ESTIMATE_CHANGED").map((a) => a.details).join(" | ") === "15 → 20 min | 20 → 15 min", "estimate changes logged with old → new values");
  ok(aDet.order.ready_at && aDet.order.completed_at && aDet.order.accepted_at, "ready and completion timestamps kept");

  // ─────────────────────────────────────────────────────────────────────────
  section("11. Unsubscribe, expired and failing subscriptions");
  const E = (await place(T2, [line(drinks[0])])).data;
  const pe = phone("phone-e");
  await sub(E, pe);
  await waitFor(() => pe.inbox.length >= 1);
  r = await anon(`/api/orders/${E.orderId}/push`, { method: "DELETE", json: { token: E.token, endpoint: pe.endpoint } });
  ok(r.status === 200 && r.data.subscribed === false, "customer turns notifications off");
  n0 = pe.inbox.length;
  await sofia(`/api/counter/${E.orderId}`, { json: { action: "accept" } });
  await sleep(800);
  ok(pe.inbox.length === n0, "no notification after turning them off");
  const F = (await place(T2, [line(drinks[0])])).data;
  const pf = phone("phone-f");
  await sub(F, pf);
  pf.status = 410; // the browser dropped the subscription later
  await sofia(`/api/counter/${F.orderId}`, { json: { action: "accept" } });
  await sleep(1500);
  ok(!JSON.parse(fs.readFileSync(DB_FILE, "utf8")).tables.push_subscriptions.some((s) => s.order_id === F.orderId), "a subscription that expired later is removed on the next send");
  ok(pa.inbox.every((m) => !m.decryptError && (!m.order || m.order === A.orderNumber)), "phone A only ever received messages about order A", pa.inbox.map((m) => m.order));
  ok(pb.inbox.every((m) => !m.order || m.order === Bo.orderNumber), "phone B only ever received messages about order B");
  ok(pc.inbox.every((m) => !m.order || m.order === C.orderNumber), "phone C only ever received messages about order C");

  // ─────────────────────────────────────────────────────────────────────────
  section("12. Default estimate is configurable");
  ok((await sofia("/api/admin/settings", { method: "PATCH", json: { default_prep_minutes: 25 } })).status === 403, "only the Boss changes the default");
  ok((await boss("/api/admin/settings", { method: "PATCH", json: { default_prep_minutes: 12 } })).status === 400, "default must be a 5-minute step");
  r = await boss("/api/admin/settings", { method: "PATCH", json: { default_prep_minutes: 25 } });
  ok(r.data.default_prep_minutes === 25, "Boss sets the default to 25 min");
  const G = (await place(T1, [line(drinks[0])])).data;
  r = await sofia(`/api/counter/${G.orderId}`, { json: { action: "accept" } });
  ok(r.data.order.prep_minutes === 25, "new acceptances use the new default");
  // The kitchen's automatic receipt does NOT accept the order; the kitchen marking it READY moves it on.
  const H = (await place(T1, [line(food[0])])).data;
  const ht = (await ana("/api/station/kitchen")).data.tickets.find((t) => t.order_id === H.orderId);
  cv = (await custView(H)).data.order;
  ok(ht.status === "ACCEPTED" && cv.status === "NEW" && !cv.accepted_at, "kitchen received it automatically; the customer's order is not accepted by that", cv);
  await ana(`/api/tickets/${ht.id}`, { json: { action: "ready" } });
  cv = (await custView(H)).data.order;
  ok(cv.status === "READY" && cv.accepted_at && cv.prep_minutes === 25, "kitchen READY moves the order to READY (accepted, estimate set)", cv);

  // ─────────────────────────────────────────────────────────────────────────
  section("13. Install / Add to Home Screen (needed for web push on iPhone and iPad)");
  const raw = async (p) => { const res = await fetch(B + p); return { status: res.status, headers: res.headers, text: await res.text() }; };
  const site = await raw("/manifest.webmanifest");
  const sm = JSON.parse(site.text);
  ok(site.status === 200 && sm.display === "standalone" && sm.start_url === "/" && sm.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable") && sm.icons.some((i) => i.sizes === "192x192"),
    "site manifest: standalone, start /, 192 + 512 + maskable icons", sm);
  for (const icon of ["/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/icons/apple-touch-icon.png"]) {
    const res = await fetch(B + icon);
    const buf = Buffer.from(await res.arrayBuffer());
    ok(res.status === 200 && res.headers.get("content-type") === "image/png" && buf.subarray(1, 4).toString() === "PNG", `${icon} is a PNG`);
  }
  const pageQ = `token=${encodeURIComponent(G.token)}&table=${T1.code}`;
  const page = await raw(`/order/${G.orderId}?${pageQ}`);
  const link = page.text.match(/<link rel="manifest" href="([^"]+)"/)?.[1]?.replace(/&amp;/g, "&");
  ok(link === `/api/orders/${G.orderId}/manifest?${pageQ}`, "order page links its own manifest", link);
  ok(/<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon.png"/.test(page.text) && /apple-mobile-web-app-title" content="El Mercadito"/.test(page.text) && /name="mobile-web-app-capable" content="yes"/.test(page.text),
    "Apple Home Screen tags: icon, title, web-app capable");
  ok(/<meta name="referrer" content="no-referrer"/.test(page.text), "order page sends no referrer (its private link never leaks to other sites)");
  const om = await raw(link);
  const m = om.status === 200 ? JSON.parse(om.text) : {};
  ok(om.status === 200 && m.start_url === `/order/${G.orderId}?${pageQ}` && m.id === `/order/${G.orderId}` && m.display === "standalone" && m.short_name === `Mercadito #${G.orderNumber}`,
    "order manifest: the Home Screen icon reopens this order", m);
  ok(/private/.test(om.headers.get("cache-control")) && /no-store/.test(om.headers.get("cache-control")) && om.headers.get("content-type") === "application/manifest+json", "order manifest is never stored by shared caches");
  ok((await raw(`/api/orders/${G.orderId}/manifest?token=${encodeURIComponent(H.token)}`)).status === 404, "another order's token gets no manifest");
  ok((await raw(`/api/orders/${G.orderId}/manifest`)).status === 404, "no token, no manifest");
  const evil = await raw(`/api/orders/${G.orderId}/manifest?token=${encodeURIComponent(G.token)}&table=${encodeURIComponent("x\"><script>")}`);
  ok(evil.status === 200 && !JSON.parse(evil.text).start_url.includes("script"), "unexpected table values never end up in the manifest");
  const sw = await raw("/sw.js");
  ok(sw.status === 200 && /javascript/.test(sw.headers.get("content-type")) && sw.text.includes("notificationclick") && sw.text.includes("location.origin"), "service worker served; notification clicks stay on this site");
} catch (e) {
  fail++;
  console.log("  ✗ test crashed:", e.stack ?? e);
} finally {
  await stopServer();
  pushServer.close();
  fs.rmSync(DB_FILE, { force: true });
  fs.rmSync(CERT_DIR, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
