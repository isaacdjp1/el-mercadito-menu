// Launch release: daily order numbers, coffee options, station editing,
// recent orders / table settlement and staff web push.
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

const PORT = Number(process.env.LAUNCH_TEST_PORT ?? 3120);
const PUSH_PORT = PORT + 1;
const B = `http://localhost:${PORT}`;
const PUSH = `https://127.0.0.1:${PUSH_PORT}`;
// web-push only speaks HTTPS: the mock push service gets a throw-away
// self-signed certificate, trusted only by the test server (NODE_EXTRA_CA_CERTS).
const CERT_DIR = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "push-mock-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
  "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
  "-keyout", path.join(CERT_DIR, "key.pem"), "-out", path.join(CERT_DIR, "cert.pem")], { stdio: "ignore" });
const DB_FILE = ".data/launch-e2e.json";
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

const torontoDate = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

try {
  await startServer();
  const boss = await login("boss");
  const sofia = await login("sofia"); // Barista (Spanish)
  const mateo = await login("mateo"); // Barista
  const ana = await login("ana"); // Kitchen
  const tables = (await boss("/api/admin/tables")).data.tables;
  const T1 = tables[0], T2 = tables[1];
  const getMenu = async () => (await anon(`/api/menu?table=${T1.code}`)).data.menu;
  let menu = await getMenu();
  const prod = (m, n) => m.categories.flatMap((c) => c.products).find((p) => p.name_en === n);
  const G = (p, n) => p.groups.find((g) => g.name_en === n);
  const O = (p, g, n) => G(p, g)?.options.find((o) => o.name_en.startsWith(n));
  const defaults = (p) => p.groups.filter((g) => g.min_select > 0).map((g) => (g.options.find((o) => o.is_default && o.available) ?? g.options.find((o) => o.available)).id);
  const place = (table, items, extra = {}) => anon("/api/orders", { json: { tableCode: table.code, clientRequestId: crypto.randomUUID(), items, ...extra } });
  const custView = (o) => anon(`/api/orders/${o.orderId}?token=${encodeURIComponent(o.token)}`);
  const latte = prod(menu, "Latte"), canuck = prod(menu, "The Canuck"), espresso = prod(menu, "Espresso");
  const emps = (await boss("/api/admin/employees")).data.employees;
  const empId = (u) => emps.find((e) => e.username === u).id;

  // ─────────────────────────────────────────────────────────────────────────
  section("1. Daily order numbers (America/Toronto, from #101)");
  const first = (await place(T1, [{ productId: latte.id, quantity: 1, optionIds: defaults(latte) }])).data;
  ok(first.orderNumber === 101, "first order of the business day is #101", first);
  ok(first.businessDate === torontoDate(), "business date = today in Toronto", [first.businessDate, torontoDate()]);
  const burst = (await Promise.all(Array.from({ length: 10 }, () => place(T2, [{ productId: espresso.id, quantity: 1, optionIds: defaults(espresso) }])))).map((r) => r.data);
  const bn = burst.map((b) => b.orderNumber).sort((a, b) => a - b);
  ok(bn.join() === "102,103,104,105,106,107,108,109,110,111", "10 simultaneous orders: consecutive, no duplicates", bn);
  const adminToday = (await boss(`/api/admin/orders?date=${torontoDate()}`)).data.orders;
  ok(adminToday.length === 11 && adminToday.every((o) => o.business_date === torontoDate() && typeof o.id === "string" && o.id.length === 36), "admin history: every order keeps its UUID and business date", adminToday.map((o) => o.business_date));
  const byNum = (await boss(`/api/admin/orders?date=${torontoDate()}&number=105`)).data.orders;
  ok(byNum.length === 1 && byNum[0].order_number === 105, "admin search by daily number", byNum.map((o) => o.order_number));
  ok((await custView(first)).data.order.order_number === 101, "the customer's tracking page shows the daily number");

  // ─────────────────────────────────────────────────────────────────────────
  section("2. Coffee: temperature → flavour → milk, server-priced");
  ok(latte.groups.map((g) => g.name_en).join("|") === "Temperature|Coffee flavour|Milk|Coffee", "Latte option order", latte.groups.map((g) => g.name_en));
  const flav = G(latte, "Coffee flavour");
  ok(flav.min_select === 0 && flav.max_select === 1 && flav.options.map((o) => o.name_en).join("|") === "Hazelnut|Vanilla|Caramel|Pistachio|Banana|Sugar-Free Caramel|Salted Caramel", "7 optional flavours (one at most)", flav.options.map((o) => o.name_en));
  ok(flav.options.every((o) => !o.is_default), "no flavour is ever pre-selected");
  ok(O(latte, "Milk", "Regular").price_delta_cents === 0 && ["3.25", "Oat", "Almond", "Soy"].every((m) => O(latte, "Milk", m).price_delta_cents === 50), "Regular Milk free; 3.25%, Oat, Almond, Soy +$0.50");
  ok(!G(espresso, "Coffee flavour") && !G(espresso, "Milk") && G(espresso, "Temperature"), "Espresso: temperature, no flavour or milk");
  const iced = O(latte, "Temperature", "Iced").id, vanilla = O(latte, "Coffee flavour", "Vanilla").id, oatId = O(latte, "Milk", "Oat").id, regId = O(latte, "Milk", "Regular").id, regCoffee = O(latte, "Coffee", "Regular").id;
  let r = await place(T1, [{ productId: latte.id, quantity: 1, optionIds: [iced, vanilla, oatId, regCoffee] }, { productId: latte.id, quantity: 1, optionIds: [O(latte, "Temperature", "Hot").id, regId, regCoffee] }]);
  ok(r.status === 200, "Iced + Vanilla + Oat accepted; no flavour also accepted", r.data);
  let v = (await custView(r.data)).data;
  ok(v.order.subtotal_cents === latte.price_cents * 2 + 50, "only the Oat Milk adds 50¢ (charged once); flavour $0.00; regular free", v.order.subtotal_cents);
  const mods0 = v.items[0].modifiers.map((m) => m.name_en);
  ok(["Iced", "Vanilla", "Oat Milk"].every((x) => mods0.includes(x)), "ticket line shows exactly Iced, Vanilla, Oat Milk", mods0);
  ok(!v.items[1].modifiers.some((m) => flav.options.some((f) => f.name_en === m.name_en)) && !v.items[1].modifiers.some((m) => m.none && /flavour/i.test(m.group_en ?? "")), "no flavour added automatically, no 'no flavour' line", v.items[1].modifiers);
  ok((await place(T1, [{ productId: latte.id, quantity: 1, optionIds: [iced, vanilla, O(latte, "Coffee flavour", "Caramel").id, oatId, regCoffee] }])).status === 400, "two flavours → refused (max 1)");
  ok((await place(T1, [{ productId: espresso.id, quantity: 1, optionIds: [...defaults(espresso), vanilla] }])).status === 400, "a flavour on an Espresso → refused");
  ok((await sofia(`/api/manage/options/${vanilla}`, { json: { available: false } })).status === 200, "Barista switches Vanilla off");
  ok(!O(prod(await getMenu(), "Latte"), "Coffee flavour", "Vanilla") && O(prod(await getMenu(), "Latte"), "Coffee flavour", "Hazelnut"), "Vanilla disappears from the menu; the others stay");
  ok((await place(T1, [{ productId: latte.id, quantity: 1, optionIds: [iced, vanilla, oatId, regCoffee] }])).data?.code === "OPTION_UNAVAILABLE", "server refuses Vanilla while off");
  ok((await ana(`/api/manage/options/${vanilla}`, { json: { available: true } })).status === 403, "Kitchen can't switch coffee options");
  await sofia(`/api/manage/options/${vanilla}`, { json: { available: true } });
  // Boss archives / reactivates a flavour.
  const adm = (await boss("/api/admin/menu")).data;
  const fg = adm.groups.find((g) => g.name_en === "Coffee flavour");
  const groupBody = (archivedName) => ({
    name_en: fg.name_en, name_es: fg.name_es, kind: fg.kind, min_select: fg.min_select, max_select: fg.max_select,
    options: fg.options.map((o) => ({ id: o.id, name_en: o.name_en, name_es: o.name_es, price_delta_cents: o.name_en === "Salted Caramel" ? 75 : o.price_delta_cents, is_default: false, available: o.available, archived: o.name_en === archivedName })),
  });
  ok((await boss(`/api/admin/groups/${fg.id}`, { method: "PATCH", json: groupBody("Pistachio") })).status === 200, "Boss archives Pistachio and prices Salted Caramel at 75¢");
  menu = await getMenu();
  ok(!O(prod(menu, "Latte"), "Coffee flavour", "Pistachio") && O(prod(menu, "Latte"), "Coffee flavour", "Salted").price_delta_cents === 75, "Pistachio gone from the menu; Salted Caramel +75¢");
  const pist = fg.options.find((o) => o.name_en === "Pistachio").id;
  ok((await place(T1, [{ productId: latte.id, quantity: 1, optionIds: [iced, pist, oatId, regCoffee] }])).data?.code === "OPTION_UNAVAILABLE", "archived flavour refused by the server");
  ok((await boss("/api/admin/menu")).data.groups.find((g) => g.id === fg.id).options.some((o) => o.id === pist && o.archived_at), "archived, not deleted (ready to reactivate)");
  await boss(`/api/admin/groups/${fg.id}`, { method: "PATCH", json: groupBody(null) });
  ok(O(prod(await getMenu(), "Latte"), "Coffee flavour", "Pistachio")?.id === pist, "Pistachio reactivated with the same id");
  ok(mods0.includes("Vanilla") && (await custView(r.data)).data.items[0].modifiers.map((m) => m.name_en).includes("Vanilla"), "past orders keep their snapshot");

  // ─────────────────────────────────────────────────────────────────────────
  section("3. Station editing: names, descriptions, options; prices need the Boss");
  r = await mateo(`/api/manage/products/${latte.id}/text`, { method: "PATCH", json: { name_en: "Latte", name_es: "Latte", description_en: "Espresso and steamed milk.", description_es: "Espresso con leche vaporizada." } });
  ok(r.status === 200 && prod(await getMenu(), "Latte").description_es === "Espresso con leche vaporizada.", "Barista edits a Boss-made drink's description (EN/ES)", r.data);
  ok((await ana(`/api/manage/products/${latte.id}/text`, { method: "PATCH", json: { name_en: "X", name_es: "X" } })).status === 403, "Kitchen can't edit a barista product");
  ok((await mateo(`/api/manage/products/${canuck.id}/text`, { method: "PATCH", json: { name_en: "X", name_es: "X" } })).status === 403, "Barista can't edit a kitchen product");
  ok((await mateo(`/api/manage/products/${latte.id}/text`, { method: "PATCH", json: { name_en: "Latte", name_es: "Latte", price_cents: 1 } })).status === 400, "the text endpoint never accepts a price");
  ok((await mateo(`/api/manage/options/${oatId}`, { method: "PATCH", json: { name_en: "Oat Milk", name_es: "Leche de avena", price_delta_cents: 75 } })).data?.code === "PRICE_FORBIDDEN", "Barista can't change the Oat price without permission");
  ok((await mateo(`/api/manage/options/${oatId}`, { method: "PATCH", json: { name_en: "Oat Milk", name_es: "Bebida de avena" } })).status === 200, "…but can rename it");
  const cin = await mateo(`/api/manage/groups/${fg.id}/options`, { json: { name_en: "Cinnamon", name_es: "Canela" } });
  ok(cin.status === 200 && cin.data.option.price_delta_cents === 0 && O(prod(await getMenu(), "Latte"), "Coffee flavour", "Cinnamon"), "Barista adds a flavour (free until the Boss prices it)", cin.data);
  ok((await mateo(`/api/manage/groups/${fg.id}/options`, { json: { name_en: "Gold", name_es: "Oro", price_delta_cents: 500 } })).data?.code === "PRICE_FORBIDDEN", "a priced new option needs permission");
  ok((await ana(`/api/manage/groups/${fg.id}/options`, { json: { name_en: "X", name_es: "X" } })).status === 403, "Kitchen can't add coffee options");
  await boss(`/api/admin/employees/${empId("mateo")}`, { method: "PATCH", json: { can_edit_prices: true } });
  const M2 = await login("mateo");
  ok((await M2(`/api/manage/options/${oatId}`, { method: "PATCH", json: { name_en: "Oat Milk", name_es: "Leche de avena", price_delta_cents: 60 } })).status === 200 && O(prod(await getMenu(), "Latte"), "Milk", "Oat").price_delta_cents === 60, "with the Boss's permission the Barista changes the price");
  await M2(`/api/manage/options/${oatId}`, { method: "PATCH", json: { name_en: "Oat Milk", name_es: "Leche de avena", price_delta_cents: 50 } });
  ok((await custView(first)).data.order.subtotal_cents === latte.price_cents, "price edits never change past orders");
  const audit = (await boss(`/api/admin/employees/${empId("mateo")}`)).data;
  const acts = JSON.stringify(audit ?? {});
  ok(/PRODUCT_TEXT_UPDATED/.test(acts) && /OPTION_UPDATED/.test(acts) && /OPTION_ADDED/.test(acts), "audit log records who changed what", acts.slice(0, 300));

  // ─────────────────────────────────────────────────────────────────────────
  section("4. Recent orders by table & table settlement");
  const T3 = tables[2];
  const mk = async (items) => (await place(T3, items)).data;
  const a1 = await mk([{ productId: latte.id, quantity: 2, optionIds: defaults(latte) }]);
  const a2 = await mk([{ productId: latte.id, quantity: 4, optionIds: defaults(latte) }]);
  const a3 = await mk([{ productId: canuck.id, quantity: 2, optionIds: defaults(canuck) }]);
  ok((await ana("/api/counter/recent")).status === 403 && (await anon("/api/counter/recent")).status === 401, "Kitchen and customers can't open recent orders");
  let rec = (await sofia("/api/counter/recent")).data;
  const t3 = rec.orders.filter((o) => o.table_id === T3.id);
  ok(t3.length === 3 && new Set(t3.map((o) => o.id)).size === 3, "Table 3 shows 3 independent orders", t3.map((o) => o.order_number));
  ok(rec.businessDate === torontoDate() && t3.every((o) => o.payment_status === "PENDING" && Array.isArray(o.payments) && o.payments.length === 0), "today's business day; all unpaid, no payments yet");
  ok(t3.reduce((n, o) => n + o.items.filter((i) => i.name_en === "Latte").reduce((q, i) => q + i.quantity, 0), 0) === 6, "consumption: 6 lattes across the table's orders");
  ok(!JSON.stringify(rec).includes("public_token"), "recent orders never include customers' private tokens");
  const [o1, o2, o3] = [a1, a2, a3].map((a) => t3.find((o) => o.id === a.orderId));
  const exact = o1.subtotal_cents + o1.tax_cents + o2.subtotal_cents + o2.tax_cents;
  const cashTotal = Math.round(exact / 5) * 5;
  const reqId = crypto.randomUUID();
  ok((await anon("/api/counter/settle", { json: { requestId: reqId, orderIds: [o1.id], method: "CASH" } })).status === 401, "a customer can't settle");
  ok((await ana("/api/counter/settle", { json: { requestId: reqId, orderIds: [o1.id], method: "CASH" } })).status === 403, "Kitchen can't settle");
  ok((await sofia("/api/counter/settle", { json: { requestId: reqId, orderIds: [o1.id, o2.id], method: "CASH", receivedCents: cashTotal - 5 } })).data?.code === "RECEIVED_TOO_LOW", "cash received below the amount → refused");
  r = await sofia("/api/counter/settle", { json: { requestId: reqId, orderIds: [o1.id, o2.id], method: "CASH", receivedCents: Math.ceil(cashTotal / 1000) * 1000 } });
  ok(r.status === 200 && r.data.settlement.total_cents === cashTotal && r.data.changeCents === Math.ceil(cashTotal / 1000) * 1000 - cashTotal, "Sofía settles #a1 + #a2 in cash: combined total rounded to 5¢, change computed", r.data);
  rec = (await sofia("/api/counter/recent")).data;
  const after = (id) => rec.orders.find((o) => o.id === id);
  ok(after(o1.id).payment_status === "PAID" && after(o2.id).payment_status === "PAID" && after(o3.id).payment_status === "PENDING", "selected orders paid; the third stays unpaid");
  const sid = after(o1.id).payments[0]?.settlement_id;
  ok(sid && after(o2.id).payments[0].settlement_id === sid && after(o1.id).payments.length === 1, "each order has its own payment, linked to one settlement");
  ok(after(o1.id).payments[0].amount_cents + after(o2.id).payments[0].amount_cents === cashTotal, "allocations add up to the amount paid");
  ok(/Sof/.test(after(o1.id).payments[0].recorded_by ?? ""), "payment attributed to Sofía", after(o1.id).payments[0]);
  const again = await sofia("/api/counter/settle", { json: { requestId: reqId, orderIds: [o1.id, o2.id], method: "CASH", receivedCents: Math.ceil(cashTotal / 1000) * 1000 } });
  ok(again.status === 200 && again.data.duplicate === true && (await sofia("/api/counter/recent")).data.orders.find((o) => o.id === o1.id).payments.length === 1, "retrying the same settlement never pays twice");
  ok((await sofia("/api/counter/settle", { json: { requestId: crypto.randomUUID(), orderIds: [o2.id, o3.id], method: "CARD" } })).data?.code === "NOT_PENDING", "a settlement with an already-paid order is refused…");
  ok((await sofia("/api/counter/recent")).data.orders.find((o) => o.id === o3.id).payment_status === "PENDING", "…and the other order stays unpaid (nothing recorded)");
  ok((await sofia(`/api/payments/${o1.id}`, { json: { action: "confirm", method: "CASH" } })).status === 409, "a settled order can't be paid again individually");
  r = await mateo("/api/counter/settle", { json: { requestId: crypto.randomUUID(), orderIds: [o3.id], method: "CARD" } });
  ok(r.status === 200 && r.data.settlement.total_cents === o3.subtotal_cents + o3.tax_cents && r.data.settlement.rounding_cents === 0, "card: exact amount incl. HST", r.data);
  const bossRec = (await boss("/api/counter/recent")).data.orders.filter((o) => o.table_id === T3.id);
  ok(bossRec.length === 3 && bossRec.every((o) => o.payment_status === "PAID" && o.payments.length === 1), "the Boss sees the same table with every payment record");
  ok((await boss(`/api/counter/recent?date=2020-01-01`)).data.orders.length === 0, "the Boss can look at another business day");

  // ─────────────────────────────────────────────────────────────────────────
  section("5. Staff web push (per employee device, per station)");
  const bar = phone("sofia-phone"), kit = phone("ana-phone"), gone = phone("old-phone", 410);
  const subStaff = (who, ph, lang = "en") => who("/api/me/push", { json: { endpoint: ph.endpoint, keys: { p256dh: ph.p256dh, auth: ph.auth }, lang } });
  ok((await anon("/api/me/push", { json: { endpoint: bar.endpoint, keys: { p256dh: bar.p256dh, auth: bar.auth } } })).status === 401, "a customer can't register a staff device");
  r = await subStaff(sofia, bar, "es");
  ok(r.status === 200 && r.data.station === "BARISTA" && r.data.delivered === 1, "Sofía registers her phone; a test notification is accepted", r.data);
  ok(await waitFor(() => bar.inbox.some((m) => m.event === "test" && m.staff && /Notificaciones activadas/.test(m.title))), "…and decrypted on her phone, in Spanish", bar.inbox);
  ok((await subStaff(ana, kit)).data?.station === "KITCHEN", "Ana registers a kitchen device");
  ok((await subStaff(mateo, gone)).status === 200, "an old device registered");
  ok((await subStaff(sofia, { ...bar, endpoint: "https://evil.example/push/x" })).data?.code === "BAD_ENDPOINT", "only real push services are accepted");
  const drink = (await place(T1, [{ productId: latte.id, quantity: 1, optionIds: defaults(latte) }])).data;
  ok(await waitFor(() => bar.inbox.some((m) => m.event === "new" && m.title.includes(`#${drink.orderNumber}`))), "new drink → Barista phone gets 'Nuevo ticket #n'", bar.inbox.map((m) => m.title));
  await sleep(500);
  ok(!kit.inbox.some((m) => m.title?.includes(`#${drink.orderNumber}`)), "…the Kitchen device does not");
  ok(await waitFor(() => gone.raw.length >= 1), "the expired device was tried once");
  const food = (await place(T1, [{ productId: canuck.id, quantity: 1, optionIds: defaults(canuck) }, { productId: latte.id, quantity: 1, optionIds: defaults(latte) }])).data;
  ok(await waitFor(() => kit.inbox.some((m) => m.event === "new" && m.title.includes(`#${food.orderNumber}`))), "food → Kitchen device notified");
  const before = bar.inbox.length;
  ok((await sofia(`/api/counter/${food.orderId}`, { json: { action: "cancel", reason: "Customer left" } })).status === 200, "Sofía cancels the mixed order");
  ok(await waitFor(() => kit.inbox.some((m) => m.event === "cancelled" && m.title.includes(`#${food.orderNumber}`))), "Kitchen device hears about the cancellation");
  await sleep(400);
  ok(!bar.inbox.slice(before).some((m) => m.event === "cancelled"), "the Barista who cancelled isn't notified of her own action");
  const tk = (await mateo("/api/station/barista")).data.tickets.find((t) => t.order_number === drink.orderNumber);
  r = await mateo(`/api/tickets/${tk.id}`, { json: { action: "reassign", toEmployeeId: empId("sofia") } });
  ok(r.status === 200 && (await waitFor(() => bar.inbox.some((m) => m.event === "assigned"))), "a ticket handed to Sofía reaches her phone", r.data);
  const gone2 = gone.raw.length;
  await place(T1, [{ productId: latte.id, quantity: 1, optionIds: defaults(latte) }]);
  await waitFor(() => bar.inbox.filter((m) => m.event === "new").length >= 2);
  await sleep(500);
  ok(gone.raw.length === gone2, "an expired device (410) is removed and never tried again", [gone.raw.length, gone2]);
  ok(bar.inbox.every((m) => !m.decryptError) && kit.inbox.every((m) => !m.decryptError), "every staff payload decrypts for its own device only");
  ok(bar.inbox.every((m) => !/\$|¢|Sofía|Mateo/.test(m.body ?? "")), "staff notifications carry no amounts or names", bar.inbox.map((m) => m.body));
  ok((await sofia("/api/me/push", { method: "DELETE", json: { endpoint: bar.endpoint } })).status === 200, "Sofía turns notifications off on her phone");
  const n0 = bar.inbox.length;
  await place(T1, [{ productId: latte.id, quantity: 1, optionIds: defaults(latte) }]);
  await sleep(1200);
  ok(bar.inbox.length === n0, "…and gets nothing more");

  // ─────────────────────────────────────────────────────────────────────────
  section("6. Customer push: 'preparing' only for the customer's own order");
  const cust = phone("customer");
  // A dish and a drink: the kitchen marking the dish READY while the drink is pending → "being prepared".
  const co = (await place(T2, [{ productId: canuck.id, quantity: 1, optionIds: defaults(canuck) }, { productId: latte.id, quantity: 1, optionIds: defaults(latte) }])).data;
  await anon(`/api/orders/${co.orderId}/push`, { json: { token: co.token, endpoint: cust.endpoint, keys: { p256dh: cust.p256dh, auth: cust.auth }, lang: "en" } });
  const kt = (await ana("/api/station/kitchen")).data.tickets.find((t) => t.order_number === co.orderNumber);
  await ana(`/api/tickets/${kt.id}`, { json: { action: "ready" } });
  ok(await waitFor(() => cust.inbox.some((m) => m.event === "preparing" && m.title === `Order #${co.orderNumber} is being prepared`)), "customer gets 'being prepared'", cust.inbox.map((m) => m.title));
  ok(cust.inbox.every((m) => m.order === co.orderNumber), "only messages about their own order", cust.inbox.map((m) => m.order));
} catch (e) {
  fail++;
  console.error(e);
} finally {
  await stopServer();
  pushServer.close();
  fs.rmSync(DB_FILE, { force: true });
  fs.rmSync(CERT_DIR, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
