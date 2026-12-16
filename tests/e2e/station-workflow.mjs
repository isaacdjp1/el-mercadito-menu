const B = process.env.BASE_URL ?? "http://localhost:3000";
let f = 0; const ok = (c, m, x) => { console.log(c ? "  ✓" : "  ✗", m, c ? "" : JSON.stringify(x ?? "")); if (!c) f++; };
async function session(email) {
  const r = await fetch(`${B}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "demo1234" }) });
  const cookie = r.headers.get("set-cookie").split(";")[0];
  return async (p, o = {}) => { const res = await fetch(B + p, { ...o, headers: { cookie, "content-type": "application/json" }, body: o.json ? JSON.stringify(o.json) : undefined }); return { status: res.status, data: await res.json().catch(() => null) }; };
}
const A = await session("admin@demo.local"), K = await session("ana@demo.local"), L = await session("luis@demo.local"), S = await session("sofia@demo.local");
const T = (await A("/api/admin/tables")).data.tables[2];
const m = (await (await fetch(`${B}/api/menu?table=${T.code}`)).json()).menu;
const P = (n) => m.categories.flatMap((c) => c.products).find((p) => p.name_en === n);
const lat = P("Latte"), can = P("The Canuck");
const rid = crypto.randomUUID();
const body = { tableCode: T.code, clientRequestId: rid, items: [
  { productId: lat.id, quantity: 1, optionIds: lat.groups.map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id) },
  { productId: can.id, quantity: 1, optionIds: can.groups.map((g) => g.options[0].id) } ] };
const place = () => fetch(`${B}/api/orders`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const [o1, o2] = await Promise.all([place(), place()]);
ok(o1.orderId === o2.orderId, "double-submit returns one order (idempotent)");
const kt = (await K("/api/station/KITCHEN")).data.tickets.find((t) => t.order_id === o1.orderId);
const bt = (await S("/api/station/BARISTA")).data.tickets.find((t) => t.order_id === o1.orderId);
ok(kt && bt, "split into kitchen + barista tickets");
const [a1, a2] = await Promise.all([K(`/api/tickets/${kt.id}`, { method: "POST", json: { action: "accept" } }), L(`/api/tickets/${kt.id}`, { method: "POST", json: { action: "accept" } })]);
ok([a1.status, a2.status].sort().join() === "200,409", "concurrent accept: one wins, one blocked", [a1.status, a2.status]);
const owner = a1.status === 200 ? K : L;
// luis has can_reassign; use sofia-on-kitchen check instead
ok((await S(`/api/tickets/${kt.id}`, { method: "POST", json: { action: "start" } })).status >= 400, "barista blocked from kitchen ticket");
ok((await owner(`/api/tickets/${kt.id}`, { method: "POST", json: { action: "complete" } })).status === 409, "cannot complete before ready");
await owner(`/api/tickets/${kt.id}`, { method: "POST", json: { action: "start" } });
await owner(`/api/tickets/${kt.id}`, { method: "POST", json: { action: "ready_all" } });
await S(`/api/tickets/${bt.id}`, { method: "POST", json: { action: "accept" } });
await S(`/api/tickets/${bt.id}`, { method: "POST", json: { action: "start" } });
let ord = (await A(`/api/admin/orders/${o1.orderId}`)).data.order;
ok(ord.status === "PREPARING", "master stays PREPARING until all stations ready", ord.status);
await S(`/api/tickets/${bt.id}`, { method: "POST", json: { action: "ready_all" } });
ord = (await A(`/api/admin/orders/${o1.orderId}`)).data.order;
ok(ord.status === "READY", "master READY when all ready");
await owner(`/api/tickets/${kt.id}`, { method: "POST", json: { action: "complete" } });
await S(`/api/tickets/${bt.id}`, { method: "POST", json: { action: "complete" } });
ord = (await A(`/api/admin/orders/${o1.orderId}`)).data.order;
ok(ord.status === "COMPLETED" && ord.payment_status === "PENDING", "COMPLETED; payment still PENDING until cashier confirms");
const c = await (await fetch(`${B}/api/orders/${o1.orderId}?token=${o1.token}`)).json();
ok(c.order.status === "COMPLETED" && c.order.payment_status === "PENDING" && c.order.payment_method_selected === null, "customer page reflects status; unpaid until the counter");
// Ownership: the first person to accept owns the order; the barista accepting later does not take it over.
ok(ord.handled_by && ord.handled_by !== (await A(`/api/admin/orders/${o1.orderId}`)).data.tickets.find((t) => t.station === "BARISTA").accepted_by, "owner = first acceptor (kitchen), not the later barista", ord);
console.log(f ? `${f} failed` : "all regression checks passed");
process.exit(f ? 1 : 0);
