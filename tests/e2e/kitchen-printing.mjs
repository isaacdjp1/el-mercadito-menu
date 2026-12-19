// Kitchen auto-receipt, READY-only workflow and automatic kitchen printing with the
// real Windows print agent (network mode) against a fake ESC/POS printer.
// Needs the demo dev server: npm run dev   Run: node tests/e2e/kitchen-printing.mjs
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";

const B = process.env.BASE_URL ?? "http://localhost:3000";
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x).slice(0, 600)); } };
const section = (s) => console.log("\n■ " + s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 30000, step = 400) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return v; await sleep(step); }
}
async function session(email) {
  const r = await fetch(`${B}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "demo1234" }) });
  const cookie = r.headers.get("set-cookie").split(";")[0];
  return async (p, o = {}) => {
    const res = await fetch(B + p, { method: o.method ?? (o.json ? "POST" : "GET"), headers: { cookie, "content-type": "application/json" }, body: o.json ? JSON.stringify(o.json) : undefined });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
}
const anon = async (p, o = {}) => { const res = await fetch(B + p, { method: o.json ? "POST" : "GET", headers: { "content-type": "application/json", ...(o.headers ?? {}) }, body: o.json ? JSON.stringify(o.json) : undefined }); return { status: res.status, data: await res.json().catch(() => null) }; };

const A = await session("admin@demo.local"), K = await session("ana@demo.local"), L = await session("luis@demo.local"), S = await session("sofia@demo.local");
const tables = (await A("/api/admin/tables")).data.tables.filter((t) => t.active !== false);
const T = tables.find((t) => t.name === "Table 4") ?? tables[0];
const menu = (await anon(`/api/menu?table=${T.code}`)).data.menu;
const P = (n) => menu.categories.flatMap((c) => c.products).find((p) => p.name_en === n);
const can = P("The Canuck"), lat = P("Latte");
const defaults = (p) => p.groups.flatMap((g) => { const avail = g.options.filter((o) => o.available !== false); const d = avail.filter((o) => o.is_default); return (d.length ? d : avail).slice(0, Math.max(g.min_select, d.length ? d.length : 0)).map((o) => o.id); });
const canOpts = defaults(can);
const place = async (items, extra = {}) => (await anon("/api/orders", { json: { tableCode: T.code, clientRequestId: crypto.randomUUID(), items, ...extra } })).data;
const food = (qty = 2, notes = "No butter") => ({ productId: can.id, quantity: qty, optionIds: canOpts, notes });
const drink = { productId: lat.id, quantity: 1, optionIds: defaults(lat) };
const kitchenTicket = async (orderId) => (await K("/api/station/kitchen")).data.tickets.find((t) => t.order_id === orderId);
const orderOf = async (id) => (await A(`/api/admin/orders/${id}`)).data;
const jobsFor = async (ticketId) => (await A("/api/admin/printers")).data.jobs.filter((j) => j.ticket_id === ticketId);

section("1. Kitchen receives orders automatically (no Accept)");
const o1 = await place([food(2, "No butter"), drink], { notes: "Peanut allergy" });
const k1 = await kitchenTicket(o1.orderId);
ok(k1 && k1.status === "ACCEPTED" && !k1.assigned_employee_id && !k1.accepted_by && k1.accepted_at, "kitchen ticket arrives received at once, nobody had to press Accept", k1 && { s: k1.status, a: k1.assigned_employee_id });
ok(k1.items.every((i) => i.station === "KITCHEN") && k1.items.length === 1 && k1.items[0].quantity === 2 && k1.items[0].notes === "No butter" && k1.order_notes === "Peanut allergy", "kitchen ticket has only the food, quantity, item note and order notes");
ok(k1.order_type === null && k1.table_name === T.name, "regular table, no order type");
const od1 = await orderOf(o1.orderId);
ok(od1.order.status === "NEW" && !od1.order.accepted_at && od1.order.payment_status === "PENDING", "the customer's order is NOT accepted, paid or ready by the kitchen receipt", od1.order.status);
const bt1 = od1.tickets.find((t) => t.station === "BARISTA");
ok(bt1.status === "NEW", "the Barista ticket still waits for the Barista to accept it (workflow unchanged)");
const cust1 = (await anon(`/api/orders/${o1.orderId}?token=${o1.token}`)).data;
ok(cust1.order.status === "NEW" && cust1.tickets.every((t) => t.status === "NEW"), "customer tracking still shows the order as received/new", cust1.tickets);
ok(od1.activity.some((a) => a.action === "TICKET_AUTO_RECEIVED"), "automatic receipt is recorded in the order history");
const again = (await K("/api/station/kitchen")).data.tickets.filter((t) => t.order_id === o1.orderId);
ok(again.length === 1 && again[0].status === "ACCEPTED", "refreshing the board keeps one ticket in the same state");
ok((await S(`/api/tickets/${k1.id}`, { json: { action: "ready" } })).status === 403, "the Barista cannot mark kitchen tickets ready");
ok((await K(`/api/tickets/${bt1.id}`, { json: { action: "ready" } })).status === 403, "the kitchen cannot touch Barista tickets");
ok((await K("/api/counter")).status === 403 && (await K(`/api/payments/${o1.orderId}`, { json: { action: "confirm", method: "CASH" } })).status === 403, "kitchen still has no payment permissions");

section("2. Simultaneous orders, one ticket each");
const many = await Promise.all([1, 2, 3].map(() => place([food(1, null)])));
const board = (await K("/api/station/kitchen")).data.tickets;
ok(many.every((o) => board.filter((t) => t.order_id === o.orderId).length === 1), "3 orders at once → 3 independent kitchen tickets, none duplicated");
ok(new Set(many.map((o) => o.orderNumber)).size === 3, "each keeps its own order number");
const rid = crypto.randomUUID();
const [d1, d2] = await Promise.all([1, 2].map(() => anon("/api/orders", { json: { tableCode: T.code, clientRequestId: rid, items: [food(1, null)] } })));
ok(d1.data.orderId === d2.data.orderId && (await K("/api/station/kitchen")).data.tickets.filter((t) => t.order_id === d1.data.orderId).length === 1, "a retried submission is one order and one kitchen ticket");

section("3. READY is the only kitchen action");
const [r1, r2] = await Promise.all([K(`/api/tickets/${k1.id}`, { json: { action: "ready" } }), L(`/api/tickets/${k1.id}`, { json: { action: "ready" } })]);
ok([r1.status, r2.status].sort().join() === "200,409", "two cooks tap READY together: exactly one wins", [r1.status, r2.status]);
const k1r = (await K("/api/station/kitchen")).data.tickets.find((t) => t.id === k1.id);
const winner = r1.status === 200 ? "ana" : "luis";
ok(k1r.status === "READY" && k1r.ready_at && k1r.items.every((i) => i.status === "READY" && i.ready_by && i.ready_at), "ticket and items READY with employee and time");
const od1r = await orderOf(o1.orderId);
ok(od1r.activity.some((a) => a.action === "TICKET_READY" && a.employee_id), "READY recorded in history with the employee", winner);
ok(od1r.order.status === "PREPARING", "mixed order: customer order moves on (drinks still pending), not READY", od1r.order.status);
ok((await K(`/api/tickets/${k1.id}`, { json: { action: "ready" } })).status === 409, "pressing READY again does nothing (409)");
const solo = many[0];
const ks = await kitchenTicket(solo.orderId);
ok((await K(`/api/tickets/${ks.id}`, { json: { action: "ready" } })).status === 200, "food-only order: READY");
const soloCust = (await anon(`/api/orders/${solo.orderId}?token=${solo.token}`)).data;
ok(soloCust.order.status === "READY" && soloCust.order.payment_status === "PENDING", "customer tracking shows READY; payment untouched", soloCust.order.status);
ok((await K(`/api/tickets/${ks.id}`, { json: { action: "complete" } })).status === 200 && (await orderOf(solo.orderId)).order.status === "COMPLETED", "optional “Picked up” completes it; history kept");

section("4. Printer management is Boss-only");
for (const [who, name] of [[K, "kitchen"], [S, "barista"]]) ok((await who("/api/admin/printers")).status === 403 && (await who("/api/admin/printers", { json: { name: "x" } })).status === 403, `${name} cannot list or add printers`);
ok((await anon("/api/admin/printers")).status === 401, "signed out: 401");
ok((await anon("/api/print-agent/pair", { json: { code: "AAAA-BBBB" } })).status === 400, "a wrong pairing code is refused");
ok((await anon("/api/print-agent/poll", { json: {} })).status === 401 && (await anon("/api/print-agent/poll", { json: {}, headers: { authorization: "Bearer " + "x".repeat(43) } })).status === 401, "the agent API needs a valid device token");

section("5. Pair the real agent");
const created = (await A("/api/admin/printers", { json: { name: "Kitchen test printer" } })).data;
ok(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(created.pairing_code) && created.device.paired === false, "new printer: one-time pairing code shown once", created.pairing_code);
ok(!JSON.stringify((await A("/api/admin/printers")).data).match(/token_hash|pairing_code_hash/), "hashes never leave the server");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "em-agent-"));
const AGENT = path.resolve("public/print-agent/el-mercadito-print-agent.mjs");
const env = { ...process.env, EM_PRINT_AGENT_DIR: dir };
delete env.EM_PRINT_FILE_DIR;
execFileSync("node", [AGENT, "pair", "--server", B, "--code", created.pairing_code.toLowerCase().replace("-", " ")], { env, stdio: "pipe" });
const cfg = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
ok(cfg.token && cfg.token.length >= 40 && cfg.device.station === "KITCHEN", "agent paired (code typed in any case/spacing), token kept only on the PC");
ok((await anon("/api/print-agent/pair", { json: { code: created.pairing_code } })).status === 400, "the code works only once");
const devId = cfg.device.id;
const printerFor = async () => (await A("/api/admin/printers")).data.devices.find((d) => d.id === devId);

// Fake network ESC/POS printer.
let received = [];
let printer = null;
const startPrinter = (port = 0) => new Promise((res) => {
  printer = net.createServer((sock) => { const chunks = []; sock.on("data", (c) => chunks.push(c)); sock.on("end", () => received.push(Buffer.concat(chunks))); });
  printer.listen(port, "127.0.0.1", () => res(printer.address().port));
});
const stopPrinter = () => new Promise((res) => printer.close(() => res()));
const port = await startPrinter();
ok((await A(`/api/admin/printers/${devId}`, { method: "PATCH", json: { connection: "NETWORK", network_host: "127.0.0.1", network_port: port, paper_width_mm: 58, language: "en" } })).status === 200, "Boss sets network printer, 58 mm");
ok((await A(`/api/admin/printers/${devId}`, { method: "PATCH", json: { network_host: "bad host; rm -rf" } })).status === 400, "printer address is validated");
let agent = null;
const startAgent = () => { agent = spawn("node", [AGENT, "run"], { env, stdio: "pipe" }); agent.out = ""; agent.stdout.on("data", (d) => (agent.out += d)); agent.stderr.on("data", (d) => (agent.out += d)); };
const stopAgent = () => new Promise((res) => { agent.once("exit", res); agent.kill("SIGTERM"); });
startAgent();
ok(await until(async () => (await printerFor())?.online, 15000), "printer shows online in the admin");
const ticketText = (buf) => buf.toString("latin1");

section("6. New kitchen ticket prints automatically, once");
const before = received.length;
const o5 = await place([food(2, "Extra crispy"), drink], { notes: "Gluten free bread please" });
ok(await until(() => received.length > before, 20000), "a ticket reached the printer without anyone pressing Print");
await sleep(5000);
const mine = received.slice(before).map(ticketText).filter((t) => t.includes(`#${o5.orderNumber}`));
ok(mine.length === 1, "printed exactly once", received.slice(before).length);
const tx = mine[0] ?? "";
ok(tx.includes(`ORDER #${o5.orderNumber}`) && tx.includes("TABLE 4") && tx.includes("2 x THE CANUCK") && tx.includes("Extra crispy") && tx.includes("Gluten free bread please") && tx.includes("KITCHEN TICKET"), "printed: order number, table, quantity × product, notes");
const k5 = await kitchenTicket(o5.orderId);
const chosen = k5.items[0].modifiers.map((m) => m.name_en);
ok(chosen.every((c) => tx.toUpperCase().includes(c.toUpperCase().slice(0, 12))), "every selected modifier is printed", chosen);
ok(!/LATTE/i.test(tx) && !/\$|\bCASH\b|\bCARD\b|\bTOTAL\b|HST/i.test(tx), "no Barista items, prices or payment details on the kitchen ticket");
ok(tx.split("\n").every((l) => l.replace(/[\x00-\x1f]|\x1b.|\x1d../g, "").length <= 32 + 4), "58 mm layout");
const j5 = await jobsFor(k5.id);
ok(j5.length === 1 && j5[0].status === "PRINTED" && j5[0].kind === "ORIGINAL", "admin: one ORIGINAL job, PRINTED", j5);
ok((await printerFor()).last_print_at, "admin: last successful print time");
const poll = await anon("/api/print-agent/poll", { json: {}, headers: { authorization: `Bearer ${cfg.token}` } });
ok(poll.status === 200 && poll.data.jobs.length === 0, "polling again (reconnect) returns nothing to print");
ok(!JSON.stringify(poll.data).match(/token|hash|price|total_cents/), "agent receives no secrets or prices");

section("7. Barista-only orders never print");
const nBar = received.length;
const o6 = await place([drink]);
await sleep(9000);
ok(received.length === nBar, "a drinks-only order prints nothing on the kitchen printer");
const od6 = await orderOf(o6.orderId);
ok(od6.tickets.length === 1 && od6.tickets[0].station === "BARISTA" && od6.tickets[0].status === "NEW", "it goes to the Barista board only, waiting for acceptance");
ok((await K(`/api/tickets/${od6.tickets[0].id}`, { json: { action: "reprint" } })).status === 403 && (await A(`/api/tickets/${od6.tickets[0].id}`, { json: { action: "reprint" } })).status === 400, "a Barista ticket can't be reprinted on the kitchen printer, even by the Boss");

section("8. Printer offline → retried, nothing lost, board unaffected");
await stopPrinter();
const o7 = await place([food(1, null)]);
const k7 = await kitchenTicket(o7.orderId);
ok(k7 && k7.status === "ACCEPTED", "kitchen board shows the order while the printer is off");
const failed = await until(async () => { const j = (await jobsFor(k7.id))[0]; return j && j.attempts >= 1 && j.status === "PENDING" && j.last_error ? j : null; }, 20000);
ok(failed, "failed attempt recorded, job stays queued for retry", await jobsFor(k7.id));
ok((await printerFor()).last_error?.includes("127.0.0.1"), "admin shows the printer error");
ok((await K("/api/station/kitchen")).data.printers.some((p) => p.id === devId && p.pending >= 1), "kitchen board sees the waiting job");
const nBack = received.length;
await startPrinter(port);
ok(await until(async () => (await jobsFor(k7.id))[0]?.status === "PRINTED", 40000), "printer back → the waiting ticket prints (backoff retry)");
ok(received.slice(nBack).map(ticketText).filter((t) => t.includes(`#${o7.orderNumber}`)).length === 1, "and only once");

section("9. Agent restart and crash recovery");
await stopAgent();
const o8 = await place([food(1, null)]);
const k8 = await kitchenTicket(o8.orderId);
await sleep(1500);
ok((await jobsFor(k8.id))[0]?.status === "PENDING", "agent stopped: the job waits in the queue");
ok(await until(async () => (await printerFor()).online === false, 60000, 2000), "admin shows the printer offline (no heartbeat for 45 s)");
const nRestart = received.length;
startAgent();
ok(await until(async () => (await jobsFor(k8.id))[0]?.status === "PRINTED", 20000), "agent restarted → pending ticket prints");
ok(received.slice(nRestart).map(ticketText).filter((t) => t.includes(`#${o8.orderNumber}`)).length === 1, "once");
await stopAgent();
const o9 = await place([food(1, null)]);
const k9 = await kitchenTicket(o9.orderId);
await sleep(800);
const j9 = (await jobsFor(k9.id))[0];
// The PC printed it and crashed before reporting: the local journal knows.
const journal = JSON.parse(fs.readFileSync(path.join(dir, "journal.json"), "utf8"));
journal.printed.push(j9.id);
fs.writeFileSync(path.join(dir, "journal.json"), JSON.stringify(journal));
const nCrash = received.length;
startAgent();
ok(await until(async () => (await jobsFor(k9.id))[0]?.status === "PRINTED", 20000), "after a crash the agent reports the job it had already printed");
await sleep(2000);
ok(received.slice(nCrash).every((b) => !ticketText(b).includes(`#${o9.orderNumber}`)), "…without printing it a second time");

section("10. Reprint, test print, auto-print switch, cancel/retry");
const nRe = received.length;
ok((await K(`/api/tickets/${k5.id}`, { json: { action: "reprint" } })).status === 200, "kitchen reprints a ticket");
ok(await until(() => received.slice(nRe).some((b) => ticketText(b).includes("*** REPRINT ***") && ticketText(b).includes(`#${o5.orderNumber}`)), 20000), "reprint printed and clearly marked *** REPRINT ***");
ok((await orderOf(o5.orderId)).activity.some((a) => a.action === "TICKET_REPRINTED"), "reprint recorded in the order history");
ok((await S(`/api/tickets/${k5.id}`, { json: { action: "reprint" } })).status === 403, "the Barista cannot reprint kitchen tickets");
const nTest = received.length;
ok((await A(`/api/admin/printers/${devId}`, { json: { action: "test" } })).status === 200 && await until(() => received.slice(nTest).some((b) => ticketText(b).includes("TEST PRINT")), 20000), "Boss test print");
ok((await A(`/api/admin/printers/${devId}`, { method: "PATCH", json: { auto_print: false } })).status === 200, "automatic printing switched off");
const nOff = received.length;
const o10 = await place([food(1, null)]);
const k10 = await kitchenTicket(o10.orderId);
await sleep(6000);
ok(received.length === nOff && (await jobsFor(k10.id)).length === 0 && k10.status === "ACCEPTED", "auto print off: nothing printed, the board still gets the order");
await A(`/api/admin/printers/${devId}`, { method: "PATCH", json: { auto_print: true } });
await stopPrinter();
const o11 = await place([food(1, null)]);
const k11 = await kitchenTicket(o11.orderId);
const j11 = await until(async () => (await jobsFor(k11.id))[0], 15000);
ok(j11 && (await A(`/api/admin/print-jobs/${j11.id}`, { json: { action: "cancel" } })).status === 200 && (await jobsFor(k11.id))[0].status === "CANCELLED", "Boss cancels a waiting job");
ok((await K(`/api/admin/print-jobs/${j11.id}`, { json: { action: "retry" } })).status === 403, "kitchen cannot manage print jobs");
await startPrinter(port);
ok((await A(`/api/admin/print-jobs/${j11.id}`, { json: { action: "retry" } })).status === 200 && await until(async () => (await jobsFor(k11.id))[0]?.status === "PRINTED", 30000), "…and retries it: printed");
const audit = (await A("/api/admin/printers")).data;
ok(audit.jobs.filter((j) => j.ticket_id === k5.id && j.kind === "ORIGINAL").length === 1, "still exactly one ORIGINAL job for the first ticket");

section("11. Removing a printer revokes its token");
ok((await A(`/api/admin/printers/${devId}`, { json: { action: "revoke" } })).status === 200, "Boss removes the printer");
ok((await anon("/api/print-agent/poll", { json: {}, headers: { authorization: `Bearer ${cfg.token}` } })).status === 401, "the old token stops working immediately");
const o12 = await place([food(1, null)]);
ok((await kitchenTicket(o12.orderId))?.status === "ACCEPTED", "orders keep flowing to the kitchen board with no printer at all");

section("12. Accidental READY: only the Boss can undo it");
const o13 = await place([food(1, null)]);
const k13 = await kitchenTicket(o13.orderId);
ok((await A(`/api/payments/${o13.orderId}`, { json: { action: "confirm", method: "CARD" } })).status === 200, "(order paid by card first)");
const paid13 = (await orderOf(o13.orderId)).order;
ok((await A(`/api/tickets/${k13.id}`, { json: { action: "reopen", reason: "too early" } })).status === 409, "nothing to undo before READY (even for the Boss)");
ok((await K(`/api/tickets/${k13.id}`, { json: { action: "ready" } })).status === 200 && (await orderOf(o13.orderId)).order.status === "READY", "cook marks it READY by mistake → customer's order READY");
let r13 = await K(`/api/tickets/${k13.id}`, { json: { action: "reopen", reason: "my mistake" } });
ok(r13.status === 403 && r13.data.code === "BOSS_ONLY", "the cook cannot undo READY", r13);
ok((await L(`/api/tickets/${k13.id}`, { json: { action: "reopen", reason: "mistake" } })).status === 403, "no other kitchen employee can either");
ok((await S(`/api/tickets/${k13.id}`, { json: { action: "reopen", reason: "mistake" } })).status === 403, "the Barista cannot");
r13 = await A(`/api/tickets/${k13.id}`, { json: { action: "reopen" } });
ok(r13.status === 400 && r13.data.code === "REASON_REQUIRED", "the Boss must give a reason", r13);
const [u1, u2] = await Promise.all([1, 2].map(() => A(`/api/tickets/${k13.id}`, { json: { action: "reopen", reason: "Marked ready before plating" } })));
ok([u1.status, u2.status].sort().join() === "200,409", "Boss undoes it once (a double tap reopens only once)", [u1.status, u2.status]);
const k13b = await kitchenTicket(o13.orderId);
ok(k13b.status === "ACCEPTED" && !k13b.ready_at && !k13b.assigned_employee_id && k13b.items.every((i) => i.status === "ACCEPTED" && !i.ready_by), "the ticket is back in the kitchen queue, items back to received", k13b);
const od13 = await orderOf(o13.orderId);
ok(od13.order.status === "ACCEPTED" && !od13.order.ready_at, "the customer's order steps back from Ready", od13.order.status);
ok(od13.order.payment_status === "PAID" && od13.order.paid_amount_cents === paid13.paid_amount_cents && od13.order.total_cents === paid13.total_cents && od13.order.paid_method === "CARD", "payment, total and method untouched");
ok(od13.activity.some((a) => a.action === "TICKET_REOPENED" && a.details === "Marked ready before plating"), "recorded in the order history with the reason");
ok((await K(`/api/tickets/${k13.id}`, { json: { action: "ready" } })).status === 200 && (await orderOf(o13.orderId)).order.status === "READY", "the cook marks it READY again normally");
ok((await K(`/api/tickets/${k13.id}`, { json: { action: "complete" } })).status === 200, "…and Picked up");
r13 = await A(`/api/tickets/${k13.id}`, { json: { action: "reopen", reason: "Picked up the wrong plate" } });
ok(r13.status === 200 && (await kitchenTicket(o13.orderId)).status === "ACCEPTED", "the Boss can also undo a Picked up ticket", r13);
const bt13 = (await orderOf(o1.orderId)).tickets.find((t) => t.station === "BARISTA");
ok((await A(`/api/tickets/${bt13.id}`, { json: { action: "reopen", reason: "test" } })).status >= 400, "Barista tickets cannot be reopened this way");
const jobs13 = (await A("/api/admin/printers")).data.jobs.filter((j) => j.ticket_id === k13.id);
ok(jobs13.length === 0, "undoing READY prints nothing (no printer here) and never queues a duplicate");

await stopAgent();
await stopPrinter();
fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
