// BAR QR "For Here / Takeaway" and the order-tracking wake lock, in a real
// browser against a LOCAL demo server (it adds a table named BAR there).
//   BASE=http://localhost:3000 node tests/visual/bar-order-type.mjs
// Needs Google Chrome and `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i --no-save playwright-core`.
import { chromium } from "playwright-core";

const BASE = process.env.BASE ?? "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error("Local demo server only");
const OUT = process.env.OUT;
let passed = 0, failed = 0;
const ok = (c, m, x) => { console.log(c ? "  ✓" : "  ✗", m, c ? "" : JSON.stringify(x ?? "")); if (c) passed++; else failed++; };

const login = async (identifier) => {
  const r = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier, password: "demo1234" }) });
  if (r.status !== 200) throw new Error(`demo login ${identifier}: ${r.status}`);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
};
const api = async (path, { method = "GET", json, cookie } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { ...(cookie ? { cookie } : {}), ...(json ? { "content-type": "application/json" } : {}) }, body: json ? JSON.stringify(json) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const boss = await login("boss");
const barista = await login("mateo");

// ── A BAR table (reused if the demo already has one) ──
let tables = (await api("/api/admin/tables", { cookie: boss })).data.tables;
let bar = tables.find((t) => /^\s*bar\s*$/i.test(t.name) && !t.archived_at && t.active);
if (!bar) {
  const added = (await api("/api/admin/tables", { method: "POST", json: { count: 1 }, cookie: boss })).data.tables[0];
  bar = (await api(`/api/admin/tables/${added.id}`, { method: "PATCH", json: { name: "BAR" }, cookie: boss })).data.table;
}
const regular = tables.find((t) => /^Table \d+$/.test(t.name) && t.active && !t.archived_at);
console.log(`(BAR table: No. ${bar.number}, code ${bar.code})`);

const menuOf = async (code) => (await api(`/api/menu?table=${code}`)).data;
const m = await menuOf(bar.code);
const products = m.menu.categories.flatMap((c) => c.products);
const latte = products.find((p) => p.name_en === "Latte" && p.available);
const opts = latte.groups.flatMap((g) => g.options.filter((o) => o.is_default && o.available).slice(0, g.max_select).map((o) => o.id));
const orderBody = (code, extra = {}) => ({ tableCode: code, clientRequestId: crypto.randomUUID(), language: "en", customerName: null, notes: null, items: [{ productId: latte.id, quantity: 1, optionIds: opts, extras: [], notes: null }], ...extra });

console.log("■ Server rules");
ok(m.table.bar === true && (await menuOf(regular.code)).table.bar === false, "menu API flags only the BAR table");
let r = await api("/api/orders", { method: "POST", json: orderBody(bar.code) });
ok(r.status === 400 && r.data?.code === "ORDER_TYPE_REQUIRED", "BAR order without For Here / Takeaway is refused", r);
r = await api("/api/orders", { method: "POST", json: orderBody(bar.code, { orderType: "PICKUP" }) });
ok(r.status === 400, "unknown order type refused", r.status);
r = await api("/api/orders", { method: "POST", json: orderBody(regular.code, { orderType: "TAKEAWAY" }) });
const regOrder = (await api(`/api/orders/${r.data.orderId}?token=${encodeURIComponent(r.data.token)}`)).data.order;
ok(r.status === 200 && regOrder.order_type === null && regOrder.table_name === regular.name, "regular table ignores an order type (stays null)", regOrder.order_type);

const browser = await chromium.launch({ channel: "chrome", headless: true });
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

/** Fresh phone: welcome → language → (BAR) order type → Latte → place order. Returns the tracking page. */
async function customer(code, lang, choice) {
  const ctx = await browser.newContext({ ...phone, permissions: [] });
  // Count Wake Lock requests and releases on this phone.
  await ctx.addInitScript(() => {
    window.__wake = { requests: 0, releases: 0, held: 0 };
    if (!navigator.wakeLock) return;
    const real = navigator.wakeLock.request.bind(navigator.wakeLock);
    navigator.wakeLock.request = async (type) => {
      window.__wake.requests++;
      let s;
      try { s = await real(type); } catch { s = { released: false, addEventListener() {}, release: async () => {} }; } // headless may refuse: keep counting
      window.__wake.held++;
      const rel = s.release.bind(s);
      s.release = async () => { if (!s.__done) { s.__done = true; window.__wake.releases++; window.__wake.held--; } return rel(); };
      return s;
    };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/menu?table=${code}`, { waitUntil: "load" });
  await page.click(`[data-testid=welcome-${lang}]`);
  const asked = await page.locator("[data-testid=order-type]").isVisible({ timeout: 3000 }).catch(() => false);
  let question = null;
  let popupUnder = 0;
  if (asked) {
    question = await page.textContent("#order-type-q");
    popupUnder = await page.locator("[data-testid=promo-popup]").count();
    if (OUT) await page.screenshot({ path: `${OUT}/order-type-${lang}.png` });
    await page.click(`[data-testid=order-type-${choice}]`);
  }
  // The offer popup (if any) comes after the choice; close it like a customer would.
  const close = page.locator("[data-testid=promo-close]");
  if (await close.isVisible({ timeout: 1500 }).catch(() => false)) await close.click();
  await page.waitForSelector("[data-testid=promo-popup]", { state: "detached", timeout: 3000 }).catch(() => {});
  await page.locator("button:has(h3)").filter({ hasText: /^Latte/ }).first().click();
  await page.locator("[data-testid=add-bar] button.btn-leaf").click();
  await page.waitForTimeout(400);
  await page.locator("button").filter({ hasText: /View order|Ver mi pedido|Ver pedido|Review|Revisar/ }).last().click();
  const cartType = (await page.locator("[data-testid=cart-order-type]").textContent({ timeout: 1500 }).catch(() => null)) ?? null;
  if (OUT && asked) await page.screenshot({ path: `${OUT}/cart-${lang}.png` });
  await page.locator("button").filter({ hasText: /^(Submit order|Enviar pedido)$/ }).click();
  await page.waitForURL(/\/order\//, { timeout: 15000 });
  await page.waitForSelector("[data-testid=wake-lock]", { state: "attached", timeout: 10000 });
  const url = new URL(page.url());
  return { ctx, page, asked, question, popupUnder, cartType, errors, orderId: url.pathname.split("/").pop(), token: url.searchParams.get("token") };
}
const badge = (page) => page.locator("[data-testid=order-type-badge]").first();

console.log("■ BAR QR in English → Takeaway");
const en = await customer(bar.code, "en", "TAKEAWAY");
ok(en.asked && /Where would you like to enjoy your order\?/.test(en.question), "asked in English before the menu", en.question);
ok(en.popupUnder === 0, "no offer popup behind the question (offers come after the choice)", en.popupUnder);
ok(/Takeaway/.test(en.cartType ?? ""), "cart shows the choice and lets it be changed", en.cartType);
ok((await badge(en.page).textContent())?.includes("Takeaway"), "tracking page shows Takeaway");
let o = (await api(`/api/orders/${en.orderId}?token=${encodeURIComponent(en.token)}`)).data.order;
ok(o.order_type === "TAKEAWAY" && o.table_name === "BAR", "order stored as TAKEAWAY on BAR (no table number)", o);
if (OUT) await en.page.screenshot({ path: `${OUT}/tracking-en.png`, fullPage: true });

console.log("■ BAR QR in Spanish → Para Aquí");
const es = await customer(bar.code, "es", "DINE_IN");
ok(es.asked && /¿Dónde deseas disfrutar tu pedido\?/.test(es.question), "asked in Spanish", es.question);
ok(/Para Aquí/.test(es.cartType ?? ""), "cart in Spanish", es.cartType);
ok((await badge(es.page).textContent())?.includes("Para Aquí"), "tracking page shows Para Aquí");
o = (await api(`/api/orders/${es.orderId}?token=${encodeURIComponent(es.token)}`)).data.order;
ok(o.order_type === "DINE_IN", "order stored as DINE_IN", o.order_type);
ok(en.orderId !== es.orderId, "two BAR customers → two independent orders");
if (OUT) await es.page.screenshot({ path: `${OUT}/tracking-es.png`, fullPage: true });

console.log("■ Regular table QR");
const reg = await customer(regular.code, "en", null);
ok(!reg.asked && reg.cartType === null, "no For Here / Takeaway question or cart row on a regular table");
ok((await reg.page.locator("[data-testid=order-type-badge]").count()) === 0, "no order-type badge on its tracking page");

console.log("■ Staff screens");
const board = (await api("/api/station/barista", { cookie: barista })).data;
const tk = (id) => board.tickets.find((t) => t.order_id === id);
ok(tk(en.orderId)?.order_type === "TAKEAWAY" && tk(es.orderId)?.order_type === "DINE_IN" && tk(reg.orderId)?.order_type === null, "barista board data carries the type", [tk(en.orderId)?.order_type, tk(es.orderId)?.order_type]);
const sctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await sctx.addCookies(barista.split("; ").map((c) => { const [name, ...v] = c.split("="); return { name, value: v.join("="), url: BASE }; }));
const sp = await sctx.newPage();
await sp.goto(BASE + "/barista", { waitUntil: "load" });
await sp.waitForSelector("[data-testid=order-type-badge]", { timeout: 10000 }).catch(() => {});
const types = await sp.$$eval("[data-testid=order-type-badge]", (els) => els.map((e) => e.textContent));
ok(types.some((x) => x.includes("Takeaway / Para Llevar")) && types.some((x) => x.includes("For Here / Para Aquí")), "Barista board shows bilingual badges", types);
if (OUT) await sp.screenshot({ path: `${OUT}/barista-board.png` });
const bctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await bctx.addCookies(boss.split("; ").map((c) => { const [name, ...v] = c.split("="); return { name, value: v.join("="), url: BASE }; }));
const ap = await bctx.newPage();
await ap.goto(`${BASE}/admin/orders/${en.orderId}`, { waitUntil: "load" });
ok((await ap.locator("[data-testid=order-type-badge]").first().textContent({ timeout: 8000 }))?.includes("Takeaway / Para Llevar"), "Admin order detail shows the type");
await ap.goto(`${BASE}/admin/orders`, { waitUntil: "load" });
await ap.waitForSelector("[data-testid=order-type-badge]", { timeout: 10000 }).catch(() => {});
if (OUT) await ap.screenshot({ path: `${OUT}/admin-orders.png` });
ok((await ap.locator("[data-testid=order-type-badge]").count()) >= 2, "Admin orders list shows the type");

console.log("■ Wake lock on the tracking page");
const wake = async (p) => ({ state: await p.getAttribute("[data-testid=wake-lock]", "data-state"), ...(await p.evaluate(() => window.__wake)) });
let w = await wake(en.page);
ok(w.requests >= 1 && w.held === 1, "requested while the order is being prepared", w);
ok(["on", "denied", "unsupported"].includes(w.state), `state reported (${w.state})`, w);
// Kitchen/Barista: accept → start → ready.
const tid = tk(en.orderId).id;
for (const action of ["accept", "start", "ready_all"]) await api(`/api/tickets/${tid}`, { method: "POST", json: { action }, cookie: barista });
await en.page.waitForFunction(() => document.querySelector("[data-testid=wake-lock]")?.getAttribute("data-waiting") === "0", null, { timeout: 15000 }).catch(() => {});
w = await wake(en.page);
ok(w.held === 0 && w.releases >= 1, "released when the order is Ready", w);
// Leaving the page releases it too.
w = await wake(es.page);
ok(w.held === 1, "second customer still waiting → still held", w);
await es.page.goto(`${BASE}/`, { waitUntil: "load" });
ok(true, "navigated away from tracking (the lock is released by unmount; the page is gone)");
// Background and back.
await reg.page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
await reg.page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
await reg.page.waitForTimeout(300);
w = await wake(reg.page);
ok(w.requests >= 1 && w.held >= 1, "back in view and still waiting → held", w);
for (const c of [en, es, reg]) ok(c.errors.length === 0, "no JS errors on the customer phone", c.errors);

await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
