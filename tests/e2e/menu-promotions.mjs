// Menu options, station availability & products, Promotions & Specials.
// Demo mode only (resets the demo database).
//   node tests/e2e/menu-promotions.mjs        (dev server on BASE_URL, default :3000)
import { pngBytes, jpegHeader } from "../fixtures/images.mjs";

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
const fileForm = (bytes, name, type) => { const f = new FormData(); f.append("file", new Blob([bytes], { type }), name); return f; };

section("Setup");
let A = await login("boss");
ok((await A("/api/admin/demo-reset", { method: "POST" })).status === 200, "demo reset");
A = await login("boss");
const K = await login("ana"), L = await login("luis"), S = await login("sofia"), M = await login("mateo");
const emps = (await A("/api/admin/employees")).data.employees;
const empId = (u) => emps.find((e) => e.username === u).id;
const T1 = (await A("/api/admin/tables")).data.tables[0];
const getMenu = async () => (await anon(`/api/menu?table=${T1.code}`)).data.menu;
let menu = await getMenu();
const prod = (m, n) => m.categories.flatMap((c) => c.products).find((p) => p.name_en === n);
const G = (p, n) => p.groups.find((g) => g.name_en === n);
const opt = (p, g, n) => G(p, g).options.find((o) => o.name_en.startsWith(n))?.id;
const defaults = (p) => p.groups.filter((g) => g.min_select > 0).map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id);
const order = (items, extra = {}) => anon("/api/orders", { json: { tableCode: T1.code, clientRequestId: crypto.randomUUID(), items, ...extra } });
const detail = async (orderId) => (await A(`/api/admin/orders/${orderId}`)).data;

section("1. Phase 1 menu: protein, yogurt, coffee type, milks");
const can = prod(menu, "The Canuck");
const canOpts = (extra) => [opt(can, "Eggs", "Over Easy"), opt(can, "Bread", "White"), ...extra];
let r = await order([
  { productId: can.id, quantity: 1, optionIds: canOpts([opt(can, "Protein", "Bacon"), opt(can, "Side", "Potatoes")]) },
  { productId: can.id, quantity: 1, optionIds: canOpts([opt(can, "Protein", "Sausage"), opt(can, "Side", "Potatoes")]) },
  { productId: can.id, quantity: 1, optionIds: canOpts([opt(can, "Protein", "Both"), opt(can, "Side", "Potatoes")]) },
  { productId: can.id, quantity: 1, optionIds: canOpts([opt(can, "Side", "Yogurt")]) },
]);
ok(r.status === 200, "bacon / sausage / both / no protein all accepted", r.data);
let od = await detail(r.data.orderId);
const prot = od.items.map((i) => i.modifiers.filter((m) => m.group_name_en === "Protein").map((m) => m.name_en).join("+"));
ok(JSON.stringify(prot) === JSON.stringify(["Bacon", "Sausage", "Both (bacon & sausage)", "No protein"]), "each line has exactly one protein line (No protein when none)", prot);
ok(od.items[3].modifiers.some((m) => m.name_en === "Yogurt instead of potatoes") && !od.items[3].modifiers.some((m) => m.name_en.startsWith("Potatoes")), "yogurt replaces potatoes (no potatoes line)");
ok(od.order.subtotal_cents === can.price_cents * 4, "default prices: options $0.00", od.order.subtotal_cents);
let kt = (await L("/api/station/kitchen")).data.tickets.find((t) => t.order_number === r.data.orderNumber);
const none = kt.items[3].modifiers.find((m) => m.none);
ok(none && none.name_es === "Sin proteína" && none.name_en === "No protein", "kitchen receives No protein / Sin proteína for the Spanish screen", kt.items[3].modifiers);

const latte = prod(menu, "Latte"), esp = prod(menu, "Espresso"), matcha = prod(menu, "Matcha");
ok(latte.groups.map((g) => g.name_en).join("|") === "Temperature|Coffee flavour|Milk|Coffee" && G(latte, "Coffee").options.map((o) => o.name_en).join("|") === "Regular (caffeinated)|Decaf (decaffeinated)", "Latte: temperature → flavour → milk → regular/decaf", latte.groups.map((g) => g.name_en));
ok(G(latte, "Coffee").options.find((o) => o.is_default).name_en.startsWith("Regular"), "regular is pre-selected");
ok(G(esp, "Coffee") && !G(esp, "Milk"), "Espresso: coffee type, no milk selector");
ok(G(matcha, "Milk") && !G(matcha, "Coffee"), "Matcha: milk, no coffee type");
ok(G(latte, "Milk").options.map((o) => o.name_en).join("|") === "Regular Milk|3.25% Milk|Oat Milk|Almond Milk|Soy Milk", "milks: Regular (free, default) / 3.25% / Oat / Almond / Soy", G(latte, "Milk").options.map((o) => o.name_en));
ok(G(latte, "Milk").options.every((o) => (o.name_en === "Regular Milk" ? o.price_delta_cents === 0 && o.is_default : o.price_delta_cents === 50 && !o.is_default)), "Regular Milk free; every other milk +$0.50");
const latteWith = (coffee, milk) => ({ productId: latte.id, quantity: 1, optionIds: latte.groups.filter((g) => g.min_select > 0).map((g) => g.name_en === "Coffee" ? opt(latte, "Coffee", coffee) : g.name_en === "Milk" ? opt(latte, "Milk", milk) : (g.options.find((o) => o.is_default) ?? g.options[0]).id) });
r = await order([latteWith("Decaf", "Oat"), latteWith("Regular", "Almond"), latteWith("Regular", "Soy"), latteWith("Decaf", "3.25")]);
ok(r.status === 200, "decaf / regular with each milk accepted", r.data);
od = await detail(r.data.orderId);
const oat = G(latte, "Milk").options.find((o) => o.name_en === "Oat Milk").price_delta_cents;
ok(od.order.subtotal_cents === latte.price_cents * 4 + 4 * 50, "server adds +50¢ once per non-regular milk (never twice)", od.order.subtotal_cents);
ok(od.items[0].modifiers.map((m) => m.name_en).includes("Decaf (decaffeinated)") && od.items[0].modifiers.map((m) => m.name_en).includes("Oat Milk"), "Decaf + Oat stored on the line");
ok((await order([{ productId: esp.id, quantity: 1, optionIds: [...defaults(esp), opt(latte, "Milk", "Oat")] }])).status === 400, "milk on an Espresso (no milk group) → 400");

section("2. Per-product options (Boss leaves Soy off the Matcha)");
const adminMenu = (await A("/api/admin/menu")).data.menu;
const mAdmin = adminMenu.categories.flatMap((c) => c.products.map((p) => ({ category_id: c.id, ...p }))).find((p) => p.name_en === "Matcha");
const milkG = G(matcha, "Milk");
const soyId = milkG.options.find((o) => o.name_en === "Soy Milk").id;
r = await A(`/api/admin/products/${mAdmin.id}`, { method: "PATCH", json: {
  category_id: mAdmin.category_id, name_en: mAdmin.name_en, name_es: mAdmin.name_es, description_en: mAdmin.description_en, description_es: mAdmin.description_es,
  price_cents: mAdmin.price_cents, station: mAdmin.station, available: mAdmin.available, image_url: mAdmin.image_url ?? null, sort: mAdmin.sort ?? 0,
  group_links: matcha.groups.map((g) => ({ group_id: g.id, excluded_option_ids: g.id === milkG.id ? [soyId] : [] })),
} });
ok(r.status === 200, "Boss excludes Soy from the Matcha only", r.data);
menu = await getMenu();
ok(!G(prod(menu, "Matcha"), "Milk").options.some((o) => o.name_en === "Soy Milk") && G(prod(menu, "Latte"), "Milk").options.some((o) => o.name_en === "Soy Milk"), "Matcha hides Soy; Latte still offers it");
r = await order([{ productId: matcha.id, quantity: 1, optionIds: defaults(matcha).map((id) => (milkG.options.some((o) => o.id === id) ? soyId : id)) }]);
ok(r.status === 400 && r.data.code === "BAD_OPTION", "server rejects Soy on the Matcha", r.data);

section("3. Availability by station");
const sCat = (await S("/api/manage/catalog")).data;
ok(sCat.station === "BARISTA" && sCat.products.every((p) => p.station === "BARISTA"), "Barista sees only barista products");
const sMilk = sCat.groups.find((g) => g.name_en === "Milk");
const oatOpt = sMilk.options.find((o) => o.name_en === "Oat Milk");
ok((await S(`/api/manage/options/${oatOpt.id}`, { json: { available: false } })).status === 200, "Barista switches Oat Milk off");
menu = await getMenu();
ok(!G(prod(menu, "Latte"), "Milk").options.some((o) => o.name_en === "Oat Milk" && o.available), "Oat Milk disappears from the QR menu at once");
r = await order([latteWith("Regular", "Oat")]);
ok(r.status === 409 && r.data.code === "OPTION_UNAVAILABLE", "server refuses a stale order with Oat Milk", r.data);
ok((await K(`/api/manage/options/${oatOpt.id}`, { json: { available: true } })).status === 403, "Kitchen can't switch barista options");
await S(`/api/manage/options/${oatOpt.id}`, { json: { available: true } });
ok((await order([latteWith("Regular", "Oat")])).status === 200, "Oat Milk orderable again once back on");

const kCat = (await K("/api/manage/catalog")).data;
ok(kCat.station === "KITCHEN" && kCat.groups.some((g) => g.name_en === "Protein"), "Kitchen manages kitchen products and their options");
ok((await K(`/api/manage/products/${latte.id}/availability`, { json: { available: false } })).status === 403, "Kitchen can't switch a barista product");
ok((await L(`/api/manage/products/${can.id}/availability`, { json: { available: false } })).status === 200, "Luis (kitchen) switches The Canuck off");
menu = await getMenu();
ok(!prod(menu, "The Canuck") || prod(menu, "The Canuck").available === false, "The Canuck shown as unavailable on the menu");
r = await order([{ productId: can.id, quantity: 1, optionIds: canOpts([opt(can, "Side", "Potatoes")]) }]);
ok(r.status === 409, "server refuses The Canuck while off", r.data);
const bacon = kCat.groups.find((g) => g.name_en === "Protein").options.find((o) => o.name_en === "Bacon");
ok((await L(`/api/manage/options/${bacon.id}`, { json: { available: false } })).status === 200, "Kitchen switches Bacon off (out of stock)");
await L(`/api/manage/products/${can.id}/availability`, { json: { available: true } });
r = await order([{ productId: can.id, quantity: 1, optionIds: canOpts([opt(can, "Protein", "Bacon"), opt(can, "Side", "Potatoes")]) }]);
ok(r.status === 409 && r.data.code === "OPTION_UNAVAILABLE", "Bacon refused while out", r.data);
await L(`/api/manage/options/${bacon.id}`, { json: { available: true } });
ok((await anon(`/api/manage/catalog`)).status === 401, "signed-out → 401");

section("4. Station staff create products");
const cat = kCat.categories[0];
const newDish = { category_id: cat.id, name_en: "Breakfast Burrito", name_es: "Burrito de desayuno", description_en: "Test", description_es: "Prueba", price_cents: 1350, available: true, group_ids: [G(can, "Side").id] };
r = await L("/api/manage/products", { json: newDish });
ok(r.status === 200 && r.data.product.station === "KITCHEN" && r.data.product.created_by === empId("luis"), "Luis creates a kitchen product (station forced, author recorded)", r.data);
const dishId = r.data.product.id;
ok((await L("/api/manage/products", { json: { ...newDish, station: "BARISTA" } })).status === 403, "kitchen can't create a barista product");
ok((await L("/api/manage/products", { json: { ...newDish, price_cents: -1 } })).status === 400, "negative price rejected");
ok((await L("/api/manage/products", { json: { ...newDish, tax_rate_bps: 0 } })).status === 400, "unknown fields (tax etc.) rejected — no sensitive settings");
menu = await getMenu();
const burrito = prod(menu, "Breakfast Burrito");
ok(burrito && burrito.name_es === "Burrito de desayuno" && G(burrito, "Side"), "new product on the QR menu with its options, bilingual");
r = await order([{ productId: dishId, quantity: 1, optionIds: [opt(burrito, "Side", "Yogurt")] }]);
ok(r.status === 200 && (await detail(r.data.orderId)).order.subtotal_cents === 1350, "new product orders at the server price", r.data);
ok((await K(`/api/manage/products/${dishId}`, { method: "PATCH", json: { ...newDish, name_en: "Breakfast Burrito XL" } })).status === 200, "another cook edits the staff-made product's text");
ok((await K(`/api/manage/products/${dishId}`, { method: "PATCH", json: { ...newDish, price_cents: 1400 } })).data?.code === "PRICE_FORBIDDEN", "…but a price change needs the Boss's permission");
ok((await S(`/api/manage/products/${dishId}`, { method: "PATCH", json: { ...newDish, price_cents: 1 } })).status === 403, "barista can't edit a kitchen product");
ok((await L(`/api/manage/products/${can.id}`, { method: "PATCH", json: { ...newDish, name_en: "Hacked" } })).data?.code === "PRODUCT_LOCKED", "Boss-made menu items are locked for staff (availability only)");
r = await L(`/api/manage/products/${dishId}`, { method: "DELETE" });
ok(r.status === 200, "ordered staff product removed (archived, history kept)", r.data);
ok(!prod(await getMenu(), "Breakfast Burrito"), "gone from the menu");
await A(`/api/admin/employees/${empId("luis")}`, { method: "PATCH", json: { can_manage_products: false } });
const L2 = await login("luis");
ok((await L2("/api/manage/products", { json: newDish })).data?.code === "PRODUCTS_FORBIDDEN", "Boss revokes Luis's product permission → create refused");
ok((await L2(`/api/manage/products/${can.id}/availability`, { json: { available: true } })).status === 200, "…but Luis still manages availability");
ok((await L2("/api/manage/upload", { form: fileForm(pngBytes(400, 400), "x.png", "image/png") })).status === 403, "…and can't upload product photos");
await A(`/api/admin/employees/${empId("luis")}`, { method: "PATCH", json: { can_manage_products: true } });

section("5. Promotions: permissions");
ok((await K("/api/promotions")).data.canManage === false, "Kitchen: view only");
ok((await K("/api/promotions", { json: { internal_name: "x", title_en: "x", title_es: "x", pricing: "NONE", pricing_value: 0, active: false, auto_popup: false } })).data?.code === "PROMO_FORBIDDEN", "Kitchen can't create a promotion");
ok((await S("/api/promotions")).data.canManage === false && (await S("/api/promotions/upload", { form: fileForm(pngBytes(1080, 1920), "f.png", "image/png") })).status === 403, "Barista without permission: no create, no flyer upload");
ok((await M("/api/promotions")).data.canManage === true, "Mateo (Barista with permission) manages promotions");
ok((await anon("/api/promotions")).status === 401, "signed-out → 401");

section("6. Flyer upload");
r = await A("/api/promotions/upload", { form: fileForm(pngBytes(1080, 1920), "flyer.png", "image/png") });
ok(r.status === 200 && r.data.nineBySixteen === true && /\.png$/.test(r.data.url), "1080×1920 PNG accepted as 9:16", r.data);
const flyer = r.data.url;
ok((await anon(flyer)).status === 200 || (await fetch(B + flyer)).status === 200, "flyer served");
r = await A("/api/promotions/upload", { form: fileForm(pngBytes(1080, 1080), "square.png", "image/png") });
ok(r.status === 200 && r.data.nineBySixteen === false, "square image accepted but flagged as not 9:16 (shown uncropped)", r.data);
ok((await A("/api/promotions/upload", { form: fileForm(new TextEncoder().encode("<svg onload=alert(1)></svg>"), "evil.png", "image/png") })).status === 400, "SVG/text renamed .png rejected");
ok((await A("/api/promotions/upload", { form: fileForm(new TextEncoder().encode("GIF89a........................"), "a.gif", "image/gif") })).status === 400, "GIF rejected");
ok((await A("/api/promotions/upload", { form: fileForm(pngBytes(100, 178), "tiny.png", "image/png") })).status === 400, "too small rejected");
const big = new Uint8Array(7 * 1024 * 1024); big.set(jpegHeader(1080, 1920));
ok((await A("/api/promotions/upload", { form: fileForm(big, "big.jpg", "image/jpeg") })).status === 400, "over 6 MB rejected");

section("7. Boss creates a promotion; customer sees it");
menu = await getMenu();
const canP = prod(menu, "The Canuck"), latteP = prod(menu, "Latte");
const regular = canP.price_cents + latteP.price_cents;
const body = {
  internal_name: "Dec breakfast", title_en: "Breakfast Special", title_es: "Desayuno especial", description_en: "Canuck + latte", description_es: "Canuck + latte",
  image_url: flyer, pricing: "PRICE", pricing_value: 1500, starts_at: null, ends_at: null, active: true, auto_popup: true, priority: 10,
  cta_en: null, cta_es: null, station: null, products: [{ product_id: canP.id, excluded_group_ids: [] }, { product_id: latteP.id, excluded_group_ids: [] }],
};
ok((await A("/api/promotions", { json: { ...body, pricing_value: regular + 100 } })).data?.code === "PROMO_PRICE", "special price above the regular price rejected");
ok((await A("/api/promotions", { json: { ...body, pricing: "PERCENT", pricing_value: 120 } })).status === 400, "percent over 100 rejected");
ok((await A("/api/promotions", { json: { ...body, starts_at: "2026-12-20T10:00:00Z", ends_at: "2026-12-19T10:00:00Z" } })).status === 400, "end before start rejected");
ok((await A("/api/promotions", { json: { ...body, products: [{ product_id: canP.id, excluded_group_ids: [G(canP, "Eggs").id] }] } })).data?.code === "PROMO_GROUP_REQUIRED", "a required group can't be left out of an offer");
r = await A("/api/promotions", { json: body });
ok(r.status === 200, "Boss creates and publishes the offer", r.data);
const promoId = r.data.promotion.id;
menu = await getMenu();
let pv = menu.promotions.find((p) => p.id === promoId);
ok(pv && pv.regular_cents === regular && pv.price_cents === 1500 && pv.orderable, "menu: offer with regular and promo price, orderable", pv);
ok(pv.image_url === flyer && pv.title_es === "Desayuno especial", "menu: flyer and Spanish title");

section("8. ORDER NOW → server-priced promo order");
const comp = [
  { productId: canP.id, optionIds: [opt(canP, "Protein", "Bacon"), opt(canP, "Eggs", "Scrambled"), opt(canP, "Bread", "White"), opt(canP, "Side", "Potatoes")] },
  { productId: latteP.id, optionIds: latteWith("Decaf", "Oat").optionIds },
];
r = await order([{ promotionId: promoId, quantity: 2, components: comp, notes: "extra hot" }]);
ok(r.status === 200, "promo order accepted", r.data);
od = await detail(r.data.orderId);
ok(od.order.subtotal_cents === (1500 + oat) * 2, `subtotal = 2 × ($15.00 + oat ${oat}¢)`, od.order.subtotal_cents);
ok(od.items.length === 2 && od.items.every((i) => i.promotion_id === promoId && i.promotion?.title_es === "Desayuno especial"), "each item keeps the promotion snapshot");
ok(od.items.reduce((s, i) => s + i.promotion.discount_cents, 0) === regular - 1500 && od.items[0].promotion.bundle === od.items[1].promotion.bundle, "discount split across the bundle adds up exactly");
ok(od.items.find((i) => i.name_en === "Latte").modifiers.some((m) => m.name_en === "Decaf (decaffeinated)"), "modifiers kept on promo items");
kt = (await K("/api/station/kitchen")).data.tickets.find((t) => t.order_number === r.data.orderNumber);
const bt = (await S("/api/station/barista")).data.tickets.find((t) => t.order_number === r.data.orderNumber);
ok(kt.items[0].promotion?.title_en === "Breakfast Special" && bt.items[0].promotion, "kitchen and barista tickets show the offer");
ok(kt.items[0].notes === "extra hot", "customer note passed through untranslated");
ok((await order([{ promotionId: promoId, quantity: 1, components: [comp[0]] }])).data?.code === "PROMO_CHANGED", "missing a component → refused");
ok((await order([{ promotionId: promoId, quantity: 1, components: [comp[1], comp[0]] }])).data?.code === "PROMO_CHANGED", "components in the wrong order/product → refused");
ok((await order([{ promotionId: promoId, quantity: 1, components: comp, price_cents: 1 }])).status === 400, "client-sent price field rejected");

section("9. Promotion rules on the server");
await S(`/api/manage/products/${latteP.id}/availability`, { json: { available: false } });
ok(!(await getMenu()).promotions.find((p) => p.id === promoId)?.orderable, "latte off → offer marked unavailable on the menu");
r = await order([{ promotionId: promoId, quantity: 1, components: comp }]);
ok(r.status === 409 && r.data.code === "PROMO_PRODUCT_UNAVAILABLE", "and the server refuses it with a clear code", r.data);
await S(`/api/manage/products/${latteP.id}/availability`, { json: { available: true } });
const upd = (b) => A(`/api/promotions/${promoId}`, { method: "PATCH", json: b });
await upd({ ...body, starts_at: "2026-01-01T00:00:00Z", ends_at: "2026-01-31T00:00:00Z" });
ok(!(await getMenu()).promotions.some((p) => p.id === promoId), "expired offer hidden from the menu");
ok((await order([{ promotionId: promoId, quantity: 1, components: comp }])).data?.code === "PROMO_UNAVAILABLE", "expired offer refused");
await upd({ ...body, starts_at: "2099-01-01T00:00:00Z", ends_at: null });
ok((await order([{ promotionId: promoId, quantity: 1, components: comp }])).data?.code === "PROMO_UNAVAILABLE", "scheduled (future) offer refused");
await upd(body);
ok((await A(`/api/promotions/${promoId}/active`, { json: { active: false } })).status === 200 && (await order([{ promotionId: promoId, quantity: 1, components: comp }])).data?.code === "PROMO_UNAVAILABLE", "unpublished offer refused");
await A(`/api/promotions/${promoId}/active`, { json: { active: true } });
const before = (await detail(od.order.id)).order.subtotal_cents;
await upd({ ...body, pricing_value: 1200 });
ok((await detail(od.order.id)).order.subtotal_cents === before, "changing the offer price never changes past orders");

section("10. Barista with permission; staff limits");
const mBody = { ...body, internal_name: "Latte deal", title_en: "Latte deal", title_es: "Oferta latte", pricing: "PERCENT", pricing_value: 20, auto_popup: false, products: [{ product_id: latteP.id, excluded_group_ids: [] }] };
r = await M("/api/promotions", { json: mBody });
ok(r.status === 200 && r.data.promotion.station === "BARISTA", "Mateo creates a barista offer (own station)", r.data);
const mPromo = r.data.promotion.id;
ok((await M("/api/promotions", { json: { ...mBody, products: [{ product_id: canP.id, excluded_group_ids: [] }] } })).data?.code === "PROMO_STATION", "Mateo can't promote kitchen products");
ok((await M(`/api/promotions/${promoId}`, { method: "PATCH", json: body })).status === 403, "Mateo can't edit the Boss's offer");
ok((await M(`/api/promotions/${mPromo}`, { method: "DELETE" })).status === 403, "only the Boss deletes offers");
r = await order([{ promotionId: mPromo, quantity: 1, components: [comp[1]] }]);
ok(r.status === 200 && (await detail(r.data.orderId)).order.subtotal_cents === latteP.price_cents - Math.round(latteP.price_cents * 0.2) + oat, "20% off the latte (oat surcharge not discounted)", r.data);
await A(`/api/admin/employees/${empId("mateo")}`, { method: "PATCH", json: { can_manage_promotions: false } });
const M2 = await login("mateo");
ok((await M2(`/api/promotions/${mPromo}/active`, { json: { active: false } })).data?.code === "PROMO_FORBIDDEN", "permission revoked → Mateo can no longer change offers");
const mAudit = (await A(`/api/admin/employees/${empId("mateo")}`)).data.audit;
ok(mAudit.some((a) => a.action === "PERMISSIONS_CHANGED" && JSON.stringify(a.details ?? "").includes("promotion")), "permission change audited on Mateo's account", mAudit.slice(0, 3));
ok((await A(`/api/promotions/${mPromo}`, { method: "DELETE" })).status === 200, "Boss deletes an offer (sold → archived, history kept)");
ok((await detail(r.data.orderId)).items[0].promotion?.title_es === "Oferta latte", "past order still shows the deleted offer's snapshot");

section("11. Popup settings");
ok((await A("/api/admin/settings", { method: "PATCH", json: { promo_popup: { mode: "off", sequence: false } } })).status === 200 && (await getMenu()).promo_popup.mode === "off", "Boss turns the popup off");
ok((await A("/api/admin/settings", { method: "PATCH", json: { promo_popup: { mode: "sometimes", sequence: false } } })).status === 400, "invalid popup mode rejected");
ok((await S("/api/admin/settings", { method: "PATCH", json: { promo_popup: { mode: "every_visit", sequence: true } } })).status === 403, "staff can't change popup settings");
await A("/api/admin/settings", { method: "PATCH", json: { promo_popup: { mode: "once_per_session", sequence: false } } });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
