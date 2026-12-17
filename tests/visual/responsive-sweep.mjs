// Responsive sweep: opens every customer and staff screen at each viewport
// width, reports horizontal overflow and clipped text, and saves screenshots.
//
// Runs against a local demo server only (it signs in with the demo accounts
// and places demo orders). Needs Google Chrome and playwright-core, which is
// not a project dependency:
//   PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i --no-save playwright-core
//   BASE=http://localhost:3000 OUT=/tmp/shots node tests/visual/responsive-sweep.mjs
// Optional: ONLY=menu,product (page names), WIDTHS=320,375, LANG=es.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.BASE ?? "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error("The sweep runs against a local demo server only.");
const OUT = process.env.OUT ?? "responsive-shots";
const LANG = process.env.LANG_UI ?? process.env.LANG_SWEEP ?? "en";
const ONLY = process.env.ONLY?.split(",");
const VIEWPORTS = [
  [320, 568],
  [360, 740],
  [375, 812],
  [390, 844],
  [412, 915],
  [430, 932],
  [480, 854],
  [768, 1024],
  [1024, 768],
  [1280, 800],
  [1440, 900],
  [1920, 1080],
  [844, 390], // phone landscape
  [1024, 1366], // iPad Pro portrait
].filter(([w]) => !process.env.WIDTHS || process.env.WIDTHS.split(",").includes(String(w)));
mkdirSync(OUT, { recursive: true });

const j = async (path, init = {}, cookie = "") => {
  const r = await fetch(BASE + path, { ...init, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...(init.headers ?? {}) } });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, data, headers: r.headers };
};
const login = async (identifier) => {
  const r = await fetch(BASE + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier, password: "demo1234" }) });
  if (r.status !== 200) throw new Error(`demo login ${identifier}: ${r.status}`);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
};

// ── Demo data: a table, a placed order and its token ──
const home = await (await fetch(BASE + "/")).text();
const table = home.match(/\/menu\?table=([a-z0-9]+)/)?.[1];
if (!table) throw new Error("No demo table link on /");
const menu = (await j(`/api/menu?table=${table}`)).data.menu;
const products = menu.categories ? menu.categories.flatMap((c) => c.products) : menu.products;
const latte = products.find((p) => p.name_en === "Latte" && p.available) ?? products.find((p) => p.available);
const defaults = (p) => p.groups.flatMap((g) => g.options.filter((o) => o.is_default && o.available).slice(0, g.max_select).map((o) => o.id));
const placed = (
  await j("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      tableCode: table,
      clientRequestId: crypto.randomUUID(),
      language: LANG,
      customerName: "Responsive sweep",
      notes: null,
      items: [{ productId: latte.id, quantity: 2, optionIds: defaults(latte), extras: [], notes: "Extra hot, please — a deliberately long note to test wrapping" }],
    }),
  })
).data;
if (!placed?.orderId) throw new Error("Could not place a demo order");
const boss = await login("boss");
const barista = await login("mateo");

// A live offer with a long name and two products, so the popup, offer card and
// offer sheet are always on screen (demo database only).
const canuck = products.find((p) => p.name_en === "The Canuck" && p.available);
if (canuck && !menu.promotions?.some((p) => p.title_en.startsWith("Sweep"))) {
  const r = await j(
    "/api/promotions",
    {
      method: "POST",
      body: JSON.stringify({
        internal_name: "Responsive sweep",
        title_en: "Sweep Weekend Breakfast Combo",
        title_es: "Combo de desayuno de fin de semana",
        description_en: "The Canuck with a latte made your way.",
        description_es: "The Canuck con un latte a tu gusto.",
        pricing: "PRICE",
        pricing_value: 1500,
        active: true,
        auto_popup: true,
        priority: 10,
        starts_at: null,
        ends_at: null,
        products: [{ product_id: canuck.id, excluded_group_ids: [] }, { product_id: latte.id, excluded_group_ids: [] }],
      }),
    },
    boss,
  );
  if (r.status !== 200) console.log("(could not create the sweep offer:", r.status, JSON.stringify(r.data)?.slice(0, 200), ")");
}

const browser = await chromium.launch({ channel: "chrome", headless: true });

/** Elements wider than the viewport or whose text is cut off (not counting deliberate truncation / scrollers). */
const AUDIT = () => {
  const vw = document.documentElement.clientWidth;
  const out = { docOverflow: document.documentElement.scrollWidth - vw, offenders: [] };
  const scrollerAncestor = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) return true;
    }
    return false;
  };
  const describe = (el) => {
    const id = el.getAttribute("data-testid");
    const cls = (el.getAttribute("class") || "").split(/\s+/).slice(0, 4).join(".");
    return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ""}${cls ? "." + cls : ""} "${(el.innerText || el.value || "").trim().slice(0, 50).replace(/\s+/g, " ")}"`;
  };
  for (const el of document.body.querySelectorAll("*")) {
    if (el.closest("nextjs-portal, [data-nextjs-toast]")) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.position === "fixed" && r.right <= 0) continue;
    if ((r.right > vw + 1 || r.left < -1) && !scrollerAncestor(el) && s.position !== "fixed") {
      out.offenders.push(`off-screen ${Math.round(r.left)}..${Math.round(r.right)} ${describe(el)}`);
      continue;
    }
    const clips = s.overflowX === "hidden" || s.overflow === "hidden" || s.overflowX === "clip";
    const intentional = s.textOverflow === "ellipsis" || s.webkitLineClamp !== "none" || /(auto|scroll)/.test(s.overflowX);
    if (clips && !intentional && el.scrollWidth > el.clientWidth + 2 && el.children.length === 0 && (el.innerText || "").trim()) {
      out.offenders.push(`clipped text ${el.scrollWidth}>${el.clientWidth} ${describe(el)}`);
    }
    // Text spilling out of its own (fixed-width) box into whatever sits next to it.
    if (!clips && !intentional && !s.display.startsWith("inline") && s.display !== "table-cell" && el.children.length === 0 && (el.innerText || "").trim() && el.scrollWidth > el.clientWidth + 2) {
      out.offenders.push(`text spills ${el.scrollWidth}>${el.clientWidth} ${describe(el)}`);
    }
    // Overlapping siblings with text (the bug from the brief): flex children that overlap each other.
    if (s.display.includes("flex") && el.children.length >= 2) {
      const kids = [...el.children].filter((k) => k.getBoundingClientRect().width > 0 && getComputedStyle(k).position !== "absolute");
      for (let i = 0; i + 1 < kids.length; i++) {
        const a = kids[i].getBoundingClientRect();
        const b = kids[i + 1].getBoundingClientRect();
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (overlapX > 2 && overlapY > 2 && kids[i].innerText?.trim() && kids[i + 1].innerText?.trim())
          out.offenders.push(`overlap ${Math.round(overlapX)}×${Math.round(overlapY)} ${describe(kids[i])} / ${describe(kids[i + 1])}`);
      }
    }
  }
  // Dialogs must fit the viewport.
  for (const d of document.querySelectorAll("[role=dialog]")) {
    const r = d.getBoundingClientRect();
    if (r.top < -1 || r.bottom > innerHeight + 1 || r.left < -1 || r.right > vw + 1) out.offenders.push(`dialog outside viewport ${JSON.stringify([r.left, r.top, r.right, r.bottom].map(Math.round))}`);
    if (d.scrollWidth > d.clientWidth + 1) out.offenders.push(`dialog scrolls sideways ${d.scrollWidth}>${d.clientWidth}`);
  }
  out.offenders = [...new Set(out.offenders)].slice(0, 25);
  return out;
};

const wait = (page, ms = 400) => page.waitForTimeout(ms);

// Serialized into the page, so it may only use its argument.
const customerInit = ({ lang, welcome, popup }) => {
  if (!welcome) localStorage.setItem("em_lang", lang);
  else localStorage.removeItem("em_lang");
  if (popup) sessionStorage.removeItem("em_promo_seen");
  else sessionStorage.setItem("em_promo_seen", "1");
};

/** name → { url, cookie, init, act } */
const PAGES = {
  landing: { url: "/" },
  welcome: { url: `/menu?table=${table}`, welcome: true },
  menu: { url: `/menu?table=${table}` },
  "promo-popup": { url: `/menu?table=${table}`, popup: true, act: async (p) => p.waitForTimeout(1500) },
  "menu-scrolled": { url: `/menu?table=${table}`, act: async (p) => p.evaluate(() => window.scrollTo(0, 1400)) },
  product: {
    url: `/menu?table=${table}`,
    act: async (p) => {
      await p.locator("button:has(h3)").filter({ hasText: /^Latte/ }).first().click();
      await wait(p, 600);
      await p.evaluate(() => {
        const d = document.querySelector("[role=dialog]");
        const milk = [...d.querySelectorAll("[data-testid=option-group]")].find((f) => /Milk|Leche/.test(f.textContent));
        milk?.scrollIntoView({ block: "start" });
      });
    },
  },
  "product-extras": {
    url: `/menu?table=${table}`,
    act: async (p) => {
      await p.locator("button:has(h3)").filter({ hasText: /Huevos|Rancheros/ }).first().click();
      await wait(p, 600);
      await p.evaluate(() => document.querySelector("[role=dialog]")?.scrollTo(0, 99999));
    },
  },
  promo: {
    url: `/menu?table=${table}`,
    act: async (p) => {
      const offer = p.locator("[data-testid=offer-card] button").last();
      if (await offer.count()) {
        await offer.scrollIntoViewIfNeeded();
        await offer.click();
        await wait(p, 700);
      }
    },
  },
  cart: {
    url: `/menu?table=${table}`,
    act: async (p) => {
      await p.locator("button:has(h3)").filter({ hasText: /^Latte/ }).first().click();
      await wait(p, 500);
      await p.locator("[data-testid=add-bar] button.btn-leaf").click();
      await wait(p, 500);
      await p.locator("button").filter({ hasText: /View order|Ver mi pedido|Ver pedido|Review|Revisar/ }).last().click();
      await wait(p, 600);
    },
  },
  order: { url: `/order/${placed.orderId}?token=${encodeURIComponent(placed.token)}&table=${table}` },
  login: { url: "/login" },
  forgot: { url: "/login/forgot" },
  admin: { url: "/admin", cookie: boss },
  "admin-orders": { url: "/admin/orders", cookie: boss },
  "admin-order": { url: `/admin/orders/${placed.orderId}`, cookie: boss },
  "admin-products": { url: "/admin/products", cookie: boss },
  "admin-extras": { url: "/admin/extras", cookie: boss },
  "admin-promotions": { url: "/admin/promotions", cookie: boss },
  "admin-staff": { url: "/admin/staff", cookie: boss },
  "admin-time": { url: "/admin/time", cookie: boss },
  "admin-settings": { url: "/admin/settings", cookie: boss },
  "admin-analytics": { url: "/admin/analytics", cookie: boss },
  "admin-balances": { url: "/admin/balances", cookie: boss },
  "admin-cashier": { url: "/admin/cashier", cookie: boss },
  "admin-tables": { url: "/admin/tables", cookie: boss },
  kitchen: { url: "/kitchen", cookie: boss },
  barista: { url: "/barista", cookie: barista },
  cashier: { url: "/cashier", cookie: barista },
  "cashier-pay": {
    url: "/cashier",
    cookie: barista,
    act: async (p) => {
      // Open the first unpaid order, choose Cash → No tax, so the whole dialog is on screen.
      await p.locator("button.card").filter({ hasText: /#\d+/ }).first().click();
      await wait(p, 600);
      const none = p.locator("[data-testid=tax-none]");
      if (await none.count()) {
        await none.click();
        await wait(p, 300);
      }
    },
  },
  manage: { url: "/manage", cookie: barista },
  time: { url: "/time", cookie: barista },
};

const report = [];
for (const [name, cfg] of Object.entries(PAGES)) {
  if (ONLY && !ONLY.includes(name)) continue;
  for (const [w, h] of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: w < 768, hasTouch: w < 1024 });
    if (cfg.cookie) {
      await ctx.addCookies(cfg.cookie.split("; ").map((c) => ({ name: c.slice(0, c.indexOf("=")), value: c.slice(c.indexOf("=") + 1), url: BASE })));
    }
    await ctx.addInitScript(({ lang, staff }) => {
      localStorage.setItem("em_staff_lang", lang);
      if (!staff) return;
    }, { lang: LANG, staff: !!cfg.cookie });
    if (!cfg.cookie && name !== "landing") await ctx.addInitScript(customerInit, { lang: LANG, welcome: !!cfg.welcome, popup: !!cfg.popup });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    try {
      await page.goto(BASE + cfg.url, { waitUntil: "load", timeout: 45000 });
      await wait(page, 1200);
      if (cfg.act) await cfg.act(page);
      await wait(page, 400);
      const a = await page.evaluate(AUDIT);
      const file = join(OUT, `${name}-${w}x${h}.png`);
      await page.screenshot({ path: file, fullPage: false });
      const bad = a.docOverflow > 0 || a.offenders.length || errors.length;
      report.push({ name, w, h, docOverflow: a.docOverflow, offenders: a.offenders, errors });
      console.log(`${bad ? "✗" : "✓"} ${name} ${w}×${h}${a.docOverflow > 0 ? ` doc+${a.docOverflow}px` : ""}${a.offenders.length ? ` · ${a.offenders.length} issue(s)` : ""}${errors.length ? ` · JS: ${errors[0]}` : ""}`);
      for (const o of a.offenders.slice(0, 6)) console.log("    " + o);
    } catch (e) {
      report.push({ name, w, h, error: String(e.message ?? e) });
      console.log(`! ${name} ${w}×${h} ${String(e.message ?? e).split("\n")[0]}`);
    }
    await ctx.close();
  }
}
await browser.close();
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
const failing = report.filter((r) => r.error || r.docOverflow > 0 || r.offenders?.length || r.errors?.length);
console.log(`\n${report.length - failing.length}/${report.length} clean · screenshots in ${OUT}`);
process.exit(failing.length ? 1 : 0);
