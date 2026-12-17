// New-order sounds in a real browser: which file actually plays on the Barista
// and Kitchen boards when an order arrives (not just whether it was uploaded).
//
// Local demo server only (resets nothing, but uploads demo sounds):
//   BASE=http://localhost:3000 node tests/visual/alert-sounds.mjs
// Needs Google Chrome and `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i --no-save playwright-core`.
//
// The browser follows iPhone Safari's rule: an <audio> element may only start
// inside a tap, and audio is locked until the first tap. That rule is what
// made custom sounds fall back to the default chime on iPhones and iPads.
import { chromium } from "playwright-core";
import { mp3Bytes, framesFor } from "../fixtures/mp3.mjs";

const BASE = process.env.BASE ?? "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error("Local demo server only");
let passed = 0, failed = 0;
const ok = (c, m, x) => { console.log(c ? "  ✓" : "  ✗", m, c ? "" : JSON.stringify(x ?? "")); if (c) passed++; else failed++; };

const login = async (identifier) => {
  const r = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier, password: "demo1234" }) });
  if (r.status !== 200) throw new Error(`demo login ${identifier}: ${r.status}`);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
};
const api = async (cookie, path, init = {}) => {
  const r = await fetch(BASE + path, { ...init, headers: { cookie, ...(init.json ? { "content-type": "application/json" } : {}) }, body: init.json ? JSON.stringify(init.json) : init.body });
  return { status: r.status, data: await r.json().catch(() => null) };
};
const upload = (cookie, seconds, name) => {
  const fd = new FormData();
  fd.set("file", new File([mp3Bytes(framesFor(seconds))], name, { type: "audio/mpeg" }));
  return api(cookie, "/api/me/sound", { method: "POST", body: fd });
};

// ── Demo menu and orders ──
const home = await (await fetch(BASE + "/")).text();
const table = home.match(/\/menu\?table=([a-z0-9]+)/)?.[1];
const menu = (await (await fetch(`${BASE}/api/menu?table=${table}`)).json()).menu;
const products = menu.categories.flatMap((c) => c.products);
const byName = (n) => products.find((p) => p.name_en === n && p.available);
const defaults = (p) =>
  p.groups.flatMap((g) => {
    const avail = g.options.filter((o) => o.available);
    const picked = avail.filter((o) => o.is_default).slice(0, g.max_select);
    return (picked.length >= (g.min_select ?? 0) ? picked : avail.slice(0, Math.max(1, g.min_select))).map((o) => o.id);
  });
const order = async (product) => {
  const r = await fetch(BASE + "/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tableCode: table, clientRequestId: crypto.randomUUID(), language: "en", customerName: "Sound test", notes: null, items: [{ productId: product.id, quantity: 1, optionIds: defaults(product), extras: [], notes: null }] }) });
  if (r.status !== 200) throw new Error(`order ${r.status}`);
};
const latte = byName("Latte"); // Barista
const canuck = byName("The Canuck"); // Kitchen

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--autoplay-policy=user-gesture-required"] });

/** Opens a board as `who`, taps once (turns sounds on), and returns helpers. */
async function board(who, path) {
  const cookie = await login(who);
  const ctx = await browser.newContext();
  await ctx.addCookies(cookie.split("; ").map((c) => { const [name, ...v] = c.split("="); return { name, value: v.join("="), url: BASE }; }));
  await ctx.addInitScript(() => {
    window.__alerts = [];
    window.__media = [];
    window.addEventListener("em-alert-sound", (e) => window.__alerts.push(e.detail));
    // iPhone rule: <audio>.play() only inside a tap.
    let inTap = false;
    window.addEventListener("pointerdown", () => { inTap = true; setTimeout(() => (inTap = false), 0); }, true);
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      window.__media.push({ src: this.src, inTap });
      if (!inTap) return Promise.reject(new DOMException("Needs a tap", "NotAllowedError"));
      return play.call(this);
    };
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => ok(false, `no JS error on ${path}`, e.message));
  await page.goto(BASE + path, { waitUntil: "load" });
  await page.waitForTimeout(2000);
  await page.mouse.click(4, 400);
  await page.waitForFunction(() => !document.querySelector('[data-testid="sound-enable"]'), null, { timeout: 5000 }).catch(() => {});
  return {
    cookie,
    page,
    /** Places an order and returns what the board actually played for it. */
    async alertFor(product) {
      await page.evaluate(() => { window.__alerts = []; window.__media = []; });
      await order(product);
      await page.waitForFunction(() => window.__alerts.some((a) => a.kind === "new"), null, { timeout: 20000 }).catch(() => {});
      return page.evaluate(() => ({ alert: window.__alerts.find((a) => a.kind === "new") ?? null, media: window.__media }));
    },
    close: () => ctx.close(),
  };
}

console.log("■ Barista and Kitchen each play their employee's own MP3");
const B = await board("mateo", "/barista");
const K = await board("ana", "/kitchen");
const bUp = await upload(B.cookie, 1, "barista-bell.mp3");
const kUp = await upload(K.cookie, 2, "kitchen-gong.mp3");
ok(bUp.status === 200 && kUp.status === 200, "both employees uploaded a sound", [bUp.status, kUp.status]);
const bUrl = bUp.data.sound.url, kUrl = kUp.data.sound.url;
ok(bUrl !== kUrl, "different files for the two stations");
// The boards pick up the new sound when they come back into view (or reload).
await B.page.reload({ waitUntil: "load" }); await K.page.reload({ waitUntil: "load" });
await B.page.waitForTimeout(2000); await K.page.waitForTimeout(2000);
await B.page.mouse.click(4, 400); await K.page.mouse.click(4, 400);
await B.page.waitForTimeout(300);

let r = await B.alertFor(latte);
ok(r.alert?.source === "custom" && r.alert.url === bUrl, "new Barista order → the Barista's own file played", r.alert);
ok(r.media.length === 0, "played through Web Audio (no <audio> element that iPhone would refuse)", r.media);
r = await K.alertFor(canuck);
ok(r.alert?.source === "custom" && r.alert.url === kUrl, "new Kitchen order → the Kitchen employee's own file played", r.alert);

console.log("■ Volume and mute come from the employee's settings");
await api(B.cookie, "/api/me/sound", { method: "PATCH", json: { volume_pct: 35 } });
await B.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
await B.page.waitForTimeout(800);
r = await B.alertFor(latte);
ok(r.alert?.source === "custom" && Math.abs(r.alert.volume - 0.35) < 0.001, "plays at the employee's 35 % volume", r.alert);
await api(B.cookie, "/api/me/sound", { method: "PATCH", json: { muted: true } });
await B.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
await B.page.waitForTimeout(800);
r = await B.alertFor(latte);
ok(r.alert?.source === "muted", "muted → nothing plays", r.alert);
await api(B.cookie, "/api/me/sound", { method: "PATCH", json: { muted: false, volume_pct: 80 } });

console.log("■ A missing or broken file falls back to the default chime");
await B.page.route("**/api/me/sound/file**", (route) => route.fulfill({ status: 404, body: "gone" }));
await B.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
await B.page.reload({ waitUntil: "load" });
await B.page.waitForTimeout(2000);
await B.page.mouse.click(4, 400);
r = await B.alertFor(latte);
ok(r.alert?.source === "default" && r.alert.fallback === "unavailable", "file unavailable → default chime, and the reason is recorded", r.alert);
await B.page.unroute("**/api/me/sound/file**");
await B.page.route("**/api/me/sound/file**", (route) => route.fulfill({ status: 200, contentType: "audio/mpeg", body: "not really an mp3" }));
await B.page.reload({ waitUntil: "load" });
await B.page.waitForTimeout(2000);
await B.page.mouse.click(4, 400);
r = await B.alertFor(latte);
ok(r.alert?.source === "default" && r.alert.fallback === "unavailable", "file that isn't audio → default chime", r.alert);
await B.page.unroute("**/api/me/sound/file**");

console.log("■ The sound panel says what actually played");
await B.page.reload({ waitUntil: "load" });
await B.page.waitForTimeout(2000);
await B.page.mouse.click(4, 400);
await B.alertFor(latte);
await B.page.locator('[data-testid="sound-menu"]:visible').first().click();
const last = await B.page.getAttribute('[data-testid="last-alert"]', "data-source");
ok(last === "custom", "“Last order alert: Played your sound” shown in the panel", last);
ok(await B.page.isVisible('[data-testid="sound-background-note"]'), "panel explains the phone's own sound is used when the app is closed or locked");

console.log("■ No personal sound → default chime");
await api(K.cookie, "/api/me/sound", { method: "DELETE" });
await K.page.reload({ waitUntil: "load" });
await K.page.waitForTimeout(2000);
await K.page.mouse.click(4, 400);
r = await K.alertFor(canuck);
ok(r.alert?.source === "default" && !r.alert.fallback, "Kitchen without a sound → default chime", r.alert);

// Clean up the demo sounds.
await api(B.cookie, "/api/me/sound", { method: "DELETE" });
await B.close(); await K.close();
await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
