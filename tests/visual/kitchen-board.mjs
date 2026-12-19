// The Kitchen screen in a real browser: orders appear on their own, the sound
// activation step, READY as the only action, and the layout at every width
// (phones, 10–11" tablets in landscape/portrait, iPad, desktop monitors).
// Also checks Admin → Devices & Printers renders without overflow.
//   BASE=http://localhost:3000 node tests/visual/kitchen-board.mjs [shotsDir]
import { chromium } from "playwright-core";
import fs from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error("Local demo server only");
const SHOTS = process.argv[2] ?? null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0, failed = 0;
const ok = (c, m, x) => { console.log(c ? "  ✓" : "  ✗", m, c ? "" : JSON.stringify(x ?? "").slice(0, 400)); if (c) passed++; else failed++; };

const login = async (identifier) => {
  const r = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier, password: "demo1234" }) });
  if (r.status !== 200) throw new Error(`demo login ${identifier}: ${r.status}`);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
};
const home = await (await fetch(BASE + "/")).text();
const tableCodes = [...home.matchAll(/\/menu\?table=([a-z0-9]+)/g)].map((m) => m[1]);
const table = tableCodes[3] ?? tableCodes[0];
const barCode = [...home.matchAll(/href="\/menu\?table=([a-z0-9]+)"[^>]*>(?:<[^>]+>)*BAR</g)].map((m) => m[1])[0] ?? null;
const menu = (await (await fetch(`${BASE}/api/menu?table=${table}`)).json()).menu;
const products = menu.categories.flatMap((c) => c.products);
const byName = (n) => products.find((p) => p.name_en === n && p.available);
const defaults = (p) => p.groups.flatMap((g) => { const avail = g.options.filter((o) => o.available); const picked = avail.filter((o) => o.is_default).slice(0, g.max_select); return (picked.length >= (g.min_select ?? 0) ? picked : avail.slice(0, Math.max(1, g.min_select))).map((o) => o.id); });
const order = async (items, extra = {}, code = table) => {
  const r = await fetch(BASE + "/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tableCode: code, clientRequestId: crypto.randomUUID(), language: "en", items, ...extra }) });
  if (r.status !== 200) throw new Error(`order ${r.status} ${await r.text()}`);
  return r.json();
};
const canuck = byName("The Canuck"), latte = byName("Latte");
const food = (q, notes) => ({ productId: canuck.id, quantity: q, optionIds: defaults(canuck), extras: [], notes });

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--autoplay-policy=user-gesture-required"] });
const cookie = await login("ana");
const setLang = (c, language) => fetch(BASE + "/api/account/preferences", { method: "POST", headers: { cookie: c, "content-type": "application/json" }, body: JSON.stringify({ language }) });
await setLang(cookie, "en"); // the Spanish step below saves the employee's language on the server
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addCookies(cookie.split("; ").map((c) => { const [name, ...v] = c.split("="); return { name, value: v.join("="), url: BASE }; }));
await ctx.addInitScript(() => { if (!sessionStorage.getItem("__langSet")) { localStorage.setItem("em_lang", "en"); localStorage.setItem("em_staff_lang", "en"); sessionStorage.setItem("__langSet", "1"); } window.__alerts = []; window.addEventListener("em-alert-sound", (e) => window.__alerts.push(e.detail)); });
const page = await ctx.newPage();
page.on("pageerror", (e) => ok(false, "no JS error on /kitchen", e.message));

console.log("■ Arrives by itself, sound, READY");
await page.goto(BASE + "/kitchen", { waitUntil: "load" });
await page.waitForSelector('[data-testid="kitchen-board"]');
await page.waitForFunction(() => document.querySelector('[data-testid="kitchen-board"]')?.innerText.includes("To prepare"));
ok(await page.locator('[data-testid="sound-banner"]').isVisible(), "before any tap: a clear “tap once to turn on order sounds” step is shown");
ok((await page.locator('[data-testid="ticket-accept"]').count()) === 0, "no Accept button on the kitchen screen");
await page.waitForSelector('[data-testid="kitchen-ticket"]'); // board data loaded (the demo always has open tickets here)
const firstTop = async () => page.evaluate(() => Math.round(document.querySelector('[data-testid="kitchen-ticket"]').getBoundingClientRect().top + window.scrollY));
const topBefore = await firstTop();
await page.locator('[data-testid="sound-banner"]').click();
await page.waitForFunction(() => !document.querySelector('[data-testid="sound-banner"]'), null, { timeout: 5000 }).catch(() => {});
ok(!(await page.locator('[data-testid="sound-banner"]').isVisible().catch(() => false)), "one tap turns sounds on and the banner goes away");
const topAfter = await firstTop();
ok(topBefore === topAfter, "hiding the banner moves nothing on screen (a first tap can never land on another ticket)", { topBefore, topAfter });
await page.evaluate(() => (window.__alerts = []));
const placed = await order([food(2, "No onions — allergy"), { productId: latte.id, quantity: 1, optionIds: defaults(latte), extras: [], notes: null }], { notes: "Celiac: gluten-free bread" });
const card = page.locator(`[data-testid="kitchen-ticket"][data-order="${placed.orderNumber}"]`);
await card.waitFor({ timeout: 20000 });
ok(await card.isVisible(), "the new order appears without touching the tablet");
await page.waitForFunction(() => window.__alerts.some((a) => a.kind === "new"), null, { timeout: 10000 }).catch(() => {});
const alert = await page.evaluate(() => window.__alerts.find((a) => a.kind === "new"));
ok(alert && alert.source !== "muted" && alert.source !== "blocked", "the notification sound played for it", alert);
ok((await card.getAttribute("data-new")) === "true" && (await card.locator("text=NEW").count()) > 0, "highlighted as NEW");
const text = await card.innerText();
ok(text.includes(`#${placed.orderNumber}`) && /Table 4|Mesa 4/.test(text) && text.includes("2×") && text.includes("The Canuck") && text.includes("No onions") && text.includes("Celiac"), "order number, table, quantity, product, item note and order notes all on the card");
ok(!/Latte/.test(text) && !/\$|Paid|Pagado|Unpaid/i.test(text), "no drinks and no payment information on the kitchen card");
const choices = await card.locator('[data-testid="kitchen-choice"]').allInnerTexts();
ok(choices.length >= 2 && choices.every((c) => c.includes(":")), "every choice shown as “Group: Option”", choices);
const sizes = await card.evaluate((el) => ({
  num: parseFloat(getComputedStyle(el.querySelector('[data-testid="order-number"]')).fontSize),
  item: parseFloat(getComputedStyle(el.querySelector('[data-testid="kitchen-item"] p')).fontSize),
  choice: parseFloat(getComputedStyle(el.querySelector('[data-testid="kitchen-choice"]')).fontSize),
  btn: el.querySelector('[data-testid="kitchen-ready"]').getBoundingClientRect().height,
}));
ok(sizes.num >= 44 && sizes.item >= 22 && sizes.choice >= 17 && sizes.btn >= 60, "readable from a distance: number ≥44px, items ≥22px, choices ≥17px, READY ≥60px tall", sizes);
if (SHOTS) await page.screenshot({ path: `${SHOTS}/kitchen-first-1280x800.png` });
await card.locator('[data-testid="kitchen-ready"]').click();
await page.locator(`[data-testid="ready-ticket"][data-order="${placed.orderNumber}"]`).waitFor({ timeout: 10000 });
ok((await card.count()) === 0, "READY: leaves the preparation queue and moves to the ready rail");
console.log("■ Undo READY: Boss only");
ok((await page.locator('[data-testid="undo-ready"]').count()) === 0, "the cook sees no Undo READY button");
{
  const bctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const bc = await login("boss");
  await bctx.addCookies(bc.split("; ").map((c) => { const [name, ...v] = c.split("="); return { name, value: v.join("="), url: BASE }; }));
  const bp = await bctx.newPage();
  await bp.goto(BASE + "/kitchen", { waitUntil: "load" });
  const rt = bp.locator(`[data-testid="ready-ticket"][data-order="${placed.orderNumber}"]`);
  await rt.waitFor({ timeout: 15000 });
  ok((await rt.locator('[data-testid="undo-ready"]').count()) === 1, "the Boss sees Undo READY on ready tickets");
  bp.once("dialog", (d) => d.accept("Marked ready by mistake"));
  const resp = bp.waitForResponse((r) => r.url().includes("/api/tickets/") && r.request().method() === "POST", { timeout: 10000 }).catch(() => null);
  await rt.locator('[data-testid="undo-ready"]').click();
  const rr = await resp;
  ok(rr && rr.status() === 200, "undo request accepted", rr ? `${rr.status()} ${await rr.text()}` : "no request sent");
  await bp.locator(`[data-testid="kitchen-ticket"][data-order="${placed.orderNumber}"]`).waitFor({ timeout: 10000 });
  ok(true, "after the Boss gives a reason the ticket is back in the kitchen queue");
  await page.locator(`[data-testid="kitchen-ticket"][data-order="${placed.orderNumber}"]`).waitFor({ timeout: 20000 });
  ok(true, "…and on the cook's screen too, live");
  await bctx.close();
}
await page.locator(`[data-testid="kitchen-ticket"][data-order="${placed.orderNumber}"] [data-testid="kitchen-ready"]`).click();
await page.locator(`[data-testid="ready-ticket"][data-order="${placed.orderNumber}"]`).waitFor({ timeout: 10000 });
const others = await Promise.all([1, 2, 3, 4, 5].map((n) => order([food(n % 3 + 1, n % 2 ? "Extra hot sauce on the side" : null)])));
if (barCode) others.push(await order([food(1, null)], { orderType: "TAKEAWAY" }, barCode));
await page.locator(`[data-testid="kitchen-ticket"][data-order="${others.at(-1).orderNumber}"]`).waitFor({ timeout: 20000 });
ok((await page.locator('[data-testid="kitchen-ticket"]').count()) >= others.length, "several orders at once: all stay visible, none pushed away");
if (barCode) {
  const bar = page.locator(`[data-testid="kitchen-ticket"][data-order="${others.at(-1).orderNumber}"]`);
  ok((await bar.innerText()).includes("BAR") && (await bar.locator('[data-testid="order-type-badge"][data-type="TAKEAWAY"]').count()) === 1, "BAR order shows BAR and Takeaway");
}
await page.reload({ waitUntil: "load" });
await page.waitForSelector('[data-testid="kitchen-ticket"]');
ok((await page.locator(`[data-testid="ready-ticket"][data-order="${placed.orderNumber}"]`).count()) === 1 && (await page.locator('[data-testid="kitchen-ticket"]').count()) >= others.length, "after a refresh every ticket keeps its state");

console.log("■ Layout at every width");
const sizesList = [[320, 640], [360, 760], [375, 812], [390, 844], [412, 915], [430, 932], [768, 1024], [1024, 768], [1280, 800], [800, 1280], [1340, 800], [1440, 900], [1920, 1080]];
for (const [w, h] of sizesList) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(250);
  const m = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    const cards = [...document.querySelectorAll('[data-testid="kitchen-ticket"]')];
    const clipped = cards.filter((c) => c.getBoundingClientRect().right > window.innerWidth + 1).length;
    const btn = cards[0]?.querySelector('[data-testid="kitchen-ready"]')?.getBoundingClientRect();
    const cols = new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size;
    return { overflow, clipped, btnH: btn?.height ?? 0, btnW: btn?.width ?? 0, cols };
  });
  ok(m.overflow <= 0 && m.clipped === 0 && m.btnH >= 60 && m.btnW >= 200, `${w}×${h}: no sideways scroll, nothing cut off, READY ${Math.round(m.btnW)}×${Math.round(m.btnH)}, ${m.cols} column(s)`, m);
  if (SHOTS && [390, 800, 1280, 1920].includes(w)) await page.screenshot({ path: `${SHOTS}/kitchen-${w}x${h}.png` });
}
await page.setViewportSize({ width: 1280, height: 800 });
const cols1280 = await page.evaluate(() => new Set([...document.querySelectorAll('[data-testid="kitchen-ticket"]')].map((c) => Math.round(c.getBoundingClientRect().left))).size);
ok(cols1280 >= 3, "10–11\" landscape tablet: at least 3 tickets side by side", cols1280);

console.log("■ Spanish");
await page.evaluate(() => localStorage.setItem("em_staff_lang", "es"));
await page.getByRole("button", { name: /^es$/i }).first().click();
await page.waitForFunction(() => document.querySelector('[data-testid="kitchen-board"]')?.innerText.includes("Por preparar"), null, { timeout: 5000 }).catch(() => {});
const es = await page.locator('[data-testid="kitchen-board"]').innerText();
ok(/Por preparar/.test(es) && /LISTO/.test(es), "kitchen screen in Spanish: “Por preparar”, “✓ LISTO”");

console.log("■ Admin → Devices & Printers");
const boss = await login("boss");
const actx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await actx.addCookies(boss.split("; ").map((c) => { const [name, ...v] = c.split("="); return { name, value: v.join("="), url: BASE }; }));
const ap = await actx.newPage();
ap.on("pageerror", (e) => ok(false, "no JS error on /admin/devices", e.message));
await ap.goto(BASE + "/admin/devices", { waitUntil: "load" });
await ap.waitForSelector('[data-testid="printer-add"]');
ap.once("dialog", (d) => d.accept("Kitchen printer (test)"));
await ap.locator('[data-testid="printer-add"]').click();
await ap.locator('[data-testid="pairing-code"]').waitFor({ timeout: 10000 });
ok(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test((await ap.locator('[data-testid="pairing-code"]').innerText()).trim()), "Add kitchen printer → one-time pairing code with the PC command");
if (SHOTS) await ap.screenshot({ path: `${SHOTS}/devices-pairing-1280.png` });
await ap.locator('button:has-text("Done"), button:has-text("Listo")').first().click();
await ap.locator('[data-testid="printer-card"]').first().waitFor();
ok((await ap.locator('[data-testid="printer-state"]').first().innerText()).match(/Not paired|Aún no/), "the new printer shows “Not paired yet”");
for (const [w, h] of [[390, 844], [768, 1024], [1280, 900]]) {
  await ap.setViewportSize({ width: w, height: h });
  await ap.waitForTimeout(250);
  const ov = await ap.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(ov <= 0, `devices page ${w}px: no sideways scroll`, ov);
  if (SHOTS) await ap.screenshot({ path: `${SHOTS}/devices-${w}.png`, fullPage: true });
}
// Clean up the unpaired test printer.
const list = await (await fetch(BASE + "/api/admin/printers", { headers: { cookie: boss } })).json();
for (const d of list.devices.filter((x) => x.name === "Kitchen printer (test)")) await fetch(`${BASE}/api/admin/printers/${d.id}`, { method: "POST", headers: { cookie: boss, "content-type": "application/json" }, body: JSON.stringify({ action: "revoke" }) });

await setLang(cookie, "en");
await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
