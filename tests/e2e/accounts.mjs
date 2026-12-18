// Private staff accounts, authentication, sessions and employee sales attribution.
// Demo mode only (it resets the demo database). Run with the dev server up:
//   node tests/e2e/accounts.mjs
const B = process.env.BASE_URL ?? "http://localhost:3000";
let pass = 0, fail = 0;
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log("  ✓", msg); }
  else { fail++; console.log("  ✗", msg, extra !== undefined ? JSON.stringify(extra) : ""); }
};
const section = (t) => console.log(`\n■ ${t}`);

const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(/,(?=\s*\w+=)/).map((c) => c.split(";")[0].trim()).find((c) => c.startsWith("em_session=") && c.length > 12) ?? null;
async function call(cookie, path, opts = {}) {
  const res = await fetch(B + path, {
    method: opts.method ?? (opts.json ? "POST" : "GET"),
    redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(opts.json ? { "content-type": "application/json" } : {}) },
    body: opts.json ? JSON.stringify(opts.json) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data, cookie: cookieOf(res), location: res.headers.get("location") };
}
async function login(identifier, password) {
  const r = await call(null, "/api/auth/login", { json: { identifier, password } });
  const c = r.cookie;
  const fn = (path, opts) => call(c, path, opts);
  return Object.assign(fn, { status: r.status, data: r.data, cookie: c });
}
const anon = (path, opts) => call(null, path, opts);

section("Setup: reset demo data");
let A = await login("boss", "demo1234");
ok(A.status === 200 && A.data.staff.role === "ADMIN", "Boss signs in with a username", A.data);
ok((await A("/api/admin/demo-reset", { method: "POST" })).status === 200, "demo reset");
A = await login("admin@demo.local", "demo1234");
ok(A.status === 200, "Boss signs in with an email too");
const K = await login("ana", "demo1234");
const L = await login("luis", "demo1234");
const S = await login("sofia", "demo1234");
const C = await login("carla", "demo1234");
ok(C.status === 200 && C.data.staff.role === "BARISTA" && C.data.staff.can_take_payments && C.data.redirect === "/barista", "former Cashier (Carla) is a Barista who takes payments and lands on /barista", C.data);
ok((await login("ANA", "demo1234")).status === 200, "username is case-insensitive");

section("1. No public registration; only the Boss manages accounts");
for (const p of ["/api/auth/register", "/api/auth/signup", "/register", "/signup"])
  ok([404, 405].includes((await anon(p)).status), `${p} does not exist`);
ok((await anon("/api/admin/employees", { json: { full_name: "X", username: "x1", role: "ADMIN", access: { mode: "invite" } } })).status === 401, "anonymous create → 401");
ok((await K("/api/admin/employees", { json: { full_name: "Hacker", username: "hacker", role: "ADMIN", access: { mode: "invite" } } })).status === 403, "kitchen staff cannot create accounts (403)");
ok((await C("/api/admin/employees")).status === 403, "barista cannot list accounts (403)");
const list0 = (await A("/api/admin/employees")).data.employees;
const carla = list0.find((e) => e.username === "carla"), ana = list0.find((e) => e.username === "ana"), sofia = list0.find((e) => e.username === "sofia"), boss = list0.find((e) => e.username === "boss");
ok((await C(`/api/admin/employees/${carla.id}`, { method: "PATCH", json: { role: "ADMIN" } })).status === 403, "staff cannot elevate their own role (403)");
ok(!JSON.stringify(list0).match(/password_hash|password_salt|session_version|auth_user_id/), "account list never exposes password hashes or session internals");

section("2. Create an account with a temporary password → forced change");
let r = await A("/api/admin/employees", { json: { full_name: "Pedro Ruiz", username: "pedro", role: "KITCHEN", can_reassign: false, can_take_payments: false, access: { mode: "password", password: "short1" } } });
ok(r.status === 400, "weak password rejected (min 10, letter + number)", r.data);
r = await A("/api/admin/employees", { json: { full_name: "Pedro Ruiz", username: "Bad Name!", role: "KITCHEN", access: { mode: "password", password: "Temporal2026x" } } });
ok(r.status === 400, "invalid username rejected");
r = await A("/api/admin/employees", { json: { full_name: "Pedro Ruiz", role: "KITCHEN", access: { mode: "password", password: "Temporal2026x" } } });
ok(r.status === 400, "an account needs an email or a username");
r = await A("/api/admin/employees", { json: { full_name: "Pedro Ruiz", username: "pedro", role: "KITCHEN", can_reassign: false, can_take_payments: false, access: { mode: "password", password: "Temporal2026x", must_change: true } } });
ok(r.status === 200 && r.data.employee.username === "pedro" && r.data.employee.must_change_password === true && r.data.invite === null, "Boss creates Pedro (KITCHEN) with a temporary password", r.data);
const pedroId = r.data.employee.id;
ok(!JSON.stringify(r.data).match(/password_hash|Temporal2026x/), "response does not echo the password or its hash");
r = await A("/api/admin/employees", { json: { full_name: "Otro Pedro", username: "PEDRO", role: "KITCHEN", access: { mode: "password", password: "Temporal2026x" } } });
ok(r.status === 409 && r.data.code === "USERNAME_TAKEN", "duplicate username rejected (409)");
let P = await login("pedro", "Temporal2026x");
ok(P.status === 200 && P.data.redirect === "/account/password" && P.data.staff.must_change_password, "first sign-in is sent to /account/password");
r = await P("/api/station/KITCHEN");
ok(r.status === 403 && r.data.code === "PASSWORD_CHANGE_REQUIRED", "staff APIs blocked until the password is changed", r.data);
r = await P("/kitchen");
ok([302, 303, 307, 308].includes(r.status) && /\/account\/password/.test(r.location ?? ""), "staff pages redirect to /account/password", { s: r.status, l: r.location });
r = await P("/api/account/password", { json: { current: "WrongOne2026", next: "Cocina2026segura" } });
ok(r.status === 400 && r.data.code === "BAD_PASSWORD", "wrong current password rejected");
r = await P("/api/account/password", { json: { current: "Temporal2026x", next: "Cocina2026segura" } });
ok(r.status === 200 && r.cookie, "password changed; a fresh session cookie is issued");
const P2 = (path, opts) => call(r.cookie, path, opts);
ok((await P2("/api/station/KITCHEN")).status === 200, "new session reaches the kitchen board");
ok((await P("/api/station/KITCHEN")).status === 401, "the old session (pre-change) no longer works");
ok((await login("pedro", "Temporal2026x")).status === 401, "temporary password no longer works");
ok((await login("pedro", "Cocina2026segura")).data?.redirect === "/kitchen", "new password signs in straight to /kitchen");
ok((await P2("/api/admin/employees")).status === 403 && (await P2("/api/admin/analytics/employees?from=2026-01-01&to=2026-12-31")).status === 403, "kitchen staff have no admin or sales access");

section("3. Invitation link (no password set by the Boss)");
r = await A("/api/admin/employees", { json: { full_name: "Valeria Gómez", email: "Valeria@Demo.local", role: "BARISTA", can_reassign: false, can_take_payments: false, access: { mode: "invite" } } });
ok(r.status === 200 && r.data.invite?.link?.includes("/account/setup?token="), "Boss creates Valeria with a one-time invitation link", r.data);
const valId = r.data.employee.id;
const inviteToken = new URL(r.data.invite.link).searchParams.get("token");
ok(r.data.employee.email === "valeria@demo.local", "email stored lower-case");
ok((await login("valeria@demo.local", "anything123")).status === 401, "cannot sign in before accepting the invitation");
let list = (await A("/api/admin/employees")).data.employees;
ok(list.find((e) => e.id === valId)?.pending_invite === true, "staff list shows the invitation as pending");
r = await anon(`/api/account/setup?token=${inviteToken}`);
ok(r.status === 200 && r.data.kind === "INVITE" && r.data.full_name === "Valeria Gómez" && !("token_hash" in r.data), "setup page can read who the link is for", r.data);
ok((await anon("/api/account/setup?token=not-a-real-token-aaaaaaaaaaaaaaaaaaaaaaaa")).status === 404, "unknown token → 404");
ok((await anon("/api/account/setup", { json: { token: inviteToken, password: "weak" } })).status === 400, "weak password rejected on setup");
r = await anon("/api/account/setup", { json: { token: inviteToken, password: "Barista2026fuerte" } });
ok(r.status === 200, "Valeria sets her own password");
ok((await anon("/api/account/setup", { json: { token: inviteToken, password: "Otra2026clave" } })).status >= 400, "invitation link works only once");
let V = await login("VALERIA@demo.local", "Barista2026fuerte");
ok(V.status === 200 && V.data.redirect === "/barista" && !V.data.staff.must_change_password, "Valeria signs in by email (case-insensitive), no forced change");

section("4. Lockout after 5 failed attempts; Boss unlock");
for (let i = 1; i <= 5; i++) r = await login("valeria@demo.local", "wrong-password-1");
ok(r.status === 401, "five wrong passwords → still the generic error");
r = await login("valeria@demo.local", "Barista2026fuerte");
ok(r.status === 429 && r.data.code === "LOCKED", "6th attempt is blocked even with the right password (locked 15 min)", r.data);
const u1 = await login("nobody-here", "x1234567890"), u2 = await login("pedro", "x1234567890");
ok(u1.status === 401 && u2.status === 401 && u1.data.error === u2.data.error, "unknown account and wrong password get the same generic message");
list = (await A("/api/admin/employees")).data.employees;
ok(list.find((e) => e.id === valId)?.locked === true, "Boss sees the account as locked");
ok((await K(`/api/admin/employees/${valId}/unlock`, { method: "POST" })).status === 403, "kitchen staff cannot unlock (403)");
ok((await A(`/api/admin/employees/${valId}/unlock`, { method: "POST" })).status === 200, "Boss unlocks");
V = await login("valeria@demo.local", "Barista2026fuerte");
ok(V.status === 200, "sign-in works again after unlock");

section("5. Session revocation, deactivation and logout");
ok((await V("/api/station/BARISTA")).status === 200, "Valeria's session reaches the barista board");
const V_second = await login("valeria", "Barista2026fuerte").catch(() => null);
ok((await A(`/api/admin/employees/${valId}/sessions`, { method: "DELETE" })).status === 200, "Boss signs Valeria out everywhere");
ok((await V("/api/station/BARISTA")).status === 401, "existing session rejected after revocation");
ok(!V_second || V_second.status !== 200 || (await V_second("/api/station/BARISTA")).status === 401, "every other session rejected too");
V = await login("valeria@demo.local", "Barista2026fuerte");
ok((await V("/api/station/BARISTA")).status === 200, "she can sign in again");
r = await A(`/api/admin/employees/${valId}`, { method: "PATCH", json: { active: false } });
ok(r.status === 200 && r.data.employee?.active === false, "Boss deactivates Valeria", r.data);
ok((await V("/api/station/BARISTA")).status === 401, "deactivation ends her open session");
r = await login("valeria@demo.local", "Barista2026fuerte");
ok(r.status === 403 && r.data.code === "DEACTIVATED", "deactivated account cannot sign in", r.data);
await A(`/api/admin/employees/${valId}`, { method: "PATCH", json: { active: true } });
V = await login("valeria@demo.local", "Barista2026fuerte");
ok(V.status === 200, "reactivated account can sign in");
ok((await V("/api/auth/logout", { method: "POST" })).status === 200, "secure logout");
ok((await V("/api/station/BARISTA")).status === 401, "logged-out cookie no longer works");

section("6. Role change revokes sessions; self-protection");
V = await login("valeria@demo.local", "Barista2026fuerte");
r = await A(`/api/admin/employees/${valId}`, { method: "PATCH", json: { role: "KITCHEN" } });
ok(r.status === 200 && r.data.employee.role === "KITCHEN", "Boss changes Valeria's role to Kitchen");
ok((await V("/api/station/BARISTA")).status === 401, "role change signs her out (new permissions on next sign-in)");
V = await login("valeria@demo.local", "Barista2026fuerte");
ok((await V("/api/station/BARISTA")).status === 403 && (await V("/api/station/KITCHEN")).status === 200, "new role applies");
r = await A(`/api/admin/employees/${boss.id}`, { method: "PATCH", json: { role: "KITCHEN" } });
ok(r.status === 400 && r.data.code === "SELF_LOCKOUT", "Boss cannot demote their own account", r.data);
r = await A(`/api/admin/employees/${boss.id}`, { method: "PATCH", json: { active: false } });
ok(r.status === 400 && r.data.code === "SELF_LOCKOUT", "Boss cannot deactivate their own account");

section("7. Password resets (temporary password and one-time link)");
r = await A(`/api/admin/employees/${valId}/reset`, { json: { mode: "temporary", password: "Reinicio2026ok" } });
ok(r.status === 200 && r.data.link === null, "Boss sets a temporary password");
ok((await V("/api/station/KITCHEN")).status === 401, "reset signs out existing sessions");
ok((await login("valeria@demo.local", "Barista2026fuerte")).status === 401, "old password no longer works");
V = await login("valeria@demo.local", "Reinicio2026ok");
ok(V.status === 200 && V.data.staff.must_change_password, "temporary password forces a change");
r = await A(`/api/admin/employees/${valId}/reset`, { json: { mode: "link" } });
ok(r.status === 200 && r.data.link?.includes("/account/setup?token="), "Boss creates a one-time reset link");
const resetToken = new URL(r.data.link).searchParams.get("token");
ok((await anon(`/api/account/setup?token=${resetToken}`)).data?.kind === "RESET", "link is recognised as a reset");
ok((await anon("/api/account/setup", { json: { token: resetToken, password: "Final2026clave" } })).status === 200, "Valeria sets a new password via the link");
ok((await anon("/api/account/setup", { json: { token: resetToken, password: "Final2026clave2" } })).status >= 400, "reset link works only once");
V = await login("valeria@demo.local", "Final2026clave");
ok(V.status === 200 && !V.data.staff.must_change_password, "signs in with the new password, no forced change");

section("8. Forgot password (no account enumeration)");
const f1 = await anon("/api/auth/forgot", { json: { identifier: "sofia" } });
const f2 = await anon("/api/auth/forgot", { json: { identifier: "no-such-person" } });
ok(f1.status === 200 && f2.status === 200 && JSON.stringify(f1.data) === JSON.stringify(f2.data), "same answer whether or not the account exists", [f1.data, f2.data]);
list = (await A("/api/admin/employees")).data.employees;
ok(!!list.find((e) => e.id === sofia.id)?.reset_requested_at, "Boss sees Sofía's reset request");

section("9. Audit history");
const det = (await A(`/api/admin/employees/${valId}`)).data;
const actions = det.audit.map((a) => a.action);
for (const a of ["ACCOUNT_CREATED", "INVITE_CREATED", "INVITE_ACCEPTED", "LOGIN", "LOGIN_FAILED", "ACCOUNT_LOCKED", "UNLOCKED", "SESSIONS_REVOKED", "DEACTIVATED", "ACTIVATED", "LOGIN_BLOCKED", "LOGOUT", "ROLE_CHANGED", "PASSWORD_RESET_BY_BOSS", "RESET_LINK_CREATED", "PASSWORD_RESET_COMPLETED"])
  ok(actions.includes(a), `audit records ${a}`, actions);
ok(det.audit.some((a) => a.action === "DEACTIVATED" && a.actor_name), "audit shows who did it");
ok(!!det.employee.last_login_at && !!det.employee.last_seen_at, "last login and last seen timestamps recorded");
ok(!JSON.stringify(det).match(/password_hash|token_hash|session_version/), "detail never exposes hashes");
ok((await K(`/api/admin/employees/${valId}`)).status === 403, "staff cannot read the audit log (403)");
ok((await call(P2.cookie, `/api/admin/employees/${pedroId}`)).status !== 200, "staff cannot read their own audit via the admin API");

section("10. Sales attribution: owner = first person to act on the order (Barista accept or Kitchen READY)");
const tables = (await A("/api/admin/tables")).data.tables;
const T1 = tables[0], T2 = tables[1], T3 = tables[2];
const menu = (await anon(`/api/menu?table=${T1.code}`)).data.menu;
const prod = (n) => menu.categories.flatMap((c) => c.products).find((p) => p.name_en === n);
const lat = prod("Latte"), can = prod("The Canuck");
const latteItem = { productId: lat.id, quantity: 1, optionIds: lat.groups.map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id) };
const canItem = { productId: can.id, quantity: 1, optionIds: can.groups.map((g) => g.options[0].id) };
const place = async (code, items) => (await anon("/api/orders", { json: { tableCode: code, clientRequestId: crypto.randomUUID(), items } })).data;
const ticketsOf = async (orderId) => (await A(`/api/admin/orders/${orderId}`)).data.tickets;
const act = (who, t, action) => who(`/api/tickets/${t.id}`, { json: { action } });

// Order 1: Ana (kitchen) marks it READY first, Sofía (barista) accepts second → owner Ana. Carla confirms cash.
// (Kitchen tickets are received automatically: that alone sets no owner.)
const o1 = await place(T1.code, [latteItem, canItem]);
let tk = await ticketsOf(o1.orderId);
const k1 = tk.find((t) => t.station === "KITCHEN"), b1 = tk.find((t) => t.station === "BARISTA");
ok(!(await A(`/api/admin/orders/${o1.orderId}`)).data.order.handled_by, "automatic kitchen receipt sets no owner");
await act(K, k1, "ready");
let od = (await A(`/api/admin/orders/${o1.orderId}`)).data;
ok(od.order.handled_by === ana.id && od.order.handled_at, "first action (Ana, READY) sets orders.handled_by");
await act(S, b1, "accept");
od = (await A(`/api/admin/orders/${o1.orderId}`)).data;
ok(od.order.handled_by === ana.id, "Sofía accepting the barista ticket does not change the owner");
ok(od.activity.filter((a) => a.action === "ORDER_OWNER_SET").length === 1, "owner assignment logged exactly once");
await act(K, k1, "complete");
await act(S, b1, "start"); await act(S, b1, "ready_all"); await act(S, b1, "complete");
r = await C(`/api/payments/${o1.orderId}`, { json: { action: "confirm", method: "CASH" } });
ok(r.status === 200 && r.data.order.paid_by === carla.id, "Carla (Barista) confirms the cash payment", r.data);
const o1Order = r.data.order;

// Order 2: Sofía accepts the barista ticket first, then Luis the kitchen ticket → owner Sofía. Boss confirms card + tip.
const o2 = await place(T2.code, [canItem, latteItem]);
tk = await ticketsOf(o2.orderId);
await act(S, tk.find((t) => t.station === "BARISTA"), "accept");
await act(L, tk.find((t) => t.station === "KITCHEN"), "ready");
od = (await A(`/api/admin/orders/${o2.orderId}`)).data;
ok(od.order.handled_by === sofia.id, "owner = whichever station accepted first (Sofía), not the kitchen");
r = await A(`/api/payments/${o2.orderId}`, { json: { action: "confirm", method: "CARD", tipCents: 200 } });
const o2Order = r.data.order;
ok(o2Order.tip_cents === 200 && o2Order.paid_by !== sofia.id, "Boss confirms card with a $2.00 tip");

// Order 3: nobody accepted; Carla takes payment → unattributed.
const o3 = await place(T3.code, [latteItem]);
r = await C(`/api/payments/${o3.orderId}`, { json: { action: "confirm", method: "CARD" } });
const o3Order = r.data.order;
ok(r.status === 200 && o3Order.handled_by === null, "an order nobody accepted stays unattributed");
// Order 4: Ana marked it ready, unpaid → counts as handled, not as sales.
const o4 = await place(T3.code, [canItem]);
await act(K, (await ticketsOf(o4.orderId))[0], "ready");

section("11. Employee sales reports (no double counting)");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date());
for (const [who, name] of [[K, "kitchen"], [S, "barista"], [C, "cashier"]])
  ok((await who(`/api/admin/analytics/employees?from=${today}&to=${today}`)).status === 403, `${name} cannot read employee sales (403)`);
let es = (await A(`/api/admin/analytics/employees?from=${today}&to=${today}&granularity=day`)).data;
const row = (id) => es.employees.find((e) => e.id === id);
ok(row(ana.id).sales === o1Order.subtotal_cents && row(ana.id).collected === o1Order.total_cents, "Ana's sales = order 1 (owner), even though Carla took the payment");
ok(row(ana.id).ordersHandled === 2 && row(ana.id).completed === 1 && row(ana.id).paidOrders === 1, "Ana: 2 handled, 1 completed, 1 paid", row(ana.id));
ok(row(sofia.id).sales === o2Order.subtotal_cents && row(sofia.id).ordersHandled === 1, "Sofía's sales = order 2 only (accepting order 1's barista ticket adds nothing)");
ok(row(carla.id).sales === 0 && row(carla.id).paymentsConfirmed === 2 && row(carla.id).amountConfirmed === o1Order.total_cents + o3Order.total_cents, "Carla: 0 sales, 2 payments confirmed (reported separately)", row(carla.id));
ok(row(sofia.id).itemsPrepared === 1 && row(ana.id).itemsPrepared === 2 && row(ana.id).ticketsCompleted === 1 && row(ana.id).ticketsAccepted === 0, "preparation activity reported separately (Ana readied orders 1 and 4; kitchen accepts nothing by hand)", [row(ana.id), row(sofia.id)]);
ok(es.unattributed.sales === o3Order.subtotal_cents && es.unattributed.paidOrders === 1, "unpaid-by-nobody order shown as unattributed");
const ownedSum = es.employees.reduce((s, e) => s + e.sales, 0) + es.unattributed.sales;
ok(ownedSum === es.totals.sales && es.reconciles, `Σ employees + unattributed = total sales (${es.totals.sales}¢), no double counting`);
const an = (await A(`/api/admin/analytics?from=${today}&to=${today}`)).data;
ok(an.range.sales === es.totals.sales && an.range.collected === es.totals.collected, "employee report total = business analytics total");
ok(an.headline.ordersInProgress >= 1 && an.headline.outstanding.count >= 1 && an.ordersCompleted >= 1, "Boss dashboard has pending orders, outstanding payments and completed orders", { p: an.headline.ordersInProgress, o: an.headline.outstanding, c: an.ordersCompleted });
const wk = (await A(`/api/admin/analytics/employees?from=${today}&to=${today}&granularity=week`)).data;
const mo = (await A(`/api/admin/analytics/employees?from=2026-11-01&to=${today}&granularity=month`)).data;
ok(wk.employees.find((e) => e.id === ana.id).series.reduce((s, b) => s + b.sales, 0) === row(ana.id).sales && mo.employees.find((e) => e.id === ana.id).series.length === 2, "weekly and monthly series agree");
ok((await A(`/api/admin/analytics/employees?from=2020-01-01&to=2020-01-31`)).data.totals.sales === 0, "custom range outside activity is empty");

section("12. Employee detail & Boss owner override");
let ed = (await A(`/api/admin/analytics/employees/${ana.id}?from=${today}&to=${today}`)).data;
ok(ed.employee.full_name && ed.history.length === 2 && ed.history.some((h) => h.id === o1.orderId), "Ana's detail lists her order history", ed.history);
ok((await K(`/api/admin/analytics/employees/${ana.id}?from=${today}&to=${today}`)).status === 403, "Ana cannot read even her own detail via the Boss API");
ok((await K(`/api/admin/orders/${o3.orderId}`, { json: { action: "owner", employeeId: ana.id } })).status === 403, "staff cannot reassign order ownership (403)");
r = await A(`/api/admin/orders/${o3.orderId}`, { json: { action: "owner", employeeId: sofia.id } });
ok(r.status === 200, "Boss assigns order 3 to Sofía");
es = (await A(`/api/admin/analytics/employees?from=${today}&to=${today}`)).data;
ok(row(sofia.id).sales === o2Order.subtotal_cents + o3Order.subtotal_cents && es.unattributed.sales === 0 && es.reconciles, "revenue moves to Sofía; totals unchanged");
const oa = (await A(`/api/admin/orders/${o3.orderId}`)).data.activity;
ok(oa.some((a) => a.action === "ORDER_OWNER_CHANGED"), "override is logged on the order");

section("13. No Cashier role: Barista takes counter payments, Kitchen never");
ok((await C("/api/cashier")).status === 200 && (await S("/api/cashier")).status === 200, "Baristas open the counter payment queue");
ok((await C("/api/station/BARISTA")).status === 200 && (await C("/api/station/KITCHEN")).status === 403, "Barista works the barista board, not the kitchen board");
ok((await K("/api/cashier")).status === 403 && (await L("/api/cashier")).status === 403, "Kitchen cannot open the payment queue");
ok((await C(`/api/payments/${o1.orderId}`, { json: { action: "refund", reason: "x" } })).status === 403, "Barista cannot refund (Boss only)");
ok((await C("/api/admin/analytics?from=2026-01-01&to=2026-12-31")).status === 403, "Barista cannot read business analytics");
r = await A("/api/admin/employees", { json: { full_name: "Old Style", username: "oldcash", role: "CASHIER", access: { mode: "invite" } } });
ok(r.status === 400, "a CASHIER account can no longer be created", r.data);
ok((await A(`/api/admin/employees/${sofia.id}`, { method: "PATCH", json: { role: "CASHIER" } })).status === 400, "nobody can be switched to CASHIER");
r = await A(`/api/admin/employees/${ana.id}`, { method: "PATCH", json: { can_take_payments: true } });
ok((await A("/api/admin/employees")).data.employees.find((e) => e.id === ana.id).can_take_payments === false, "payment permission can't be granted to Kitchen (role rule)", r.data);
r = await A("/api/admin/employees", { json: { full_name: "Nueva Barista", username: "nueva", role: "BARISTA", preferred_language: "es", access: { mode: "password", password: "Temporal2026x", must_change: false } } });
ok(r.status === 200 && r.data.employee.can_take_payments === true && r.data.employee.preferred_language === "es", "a new Barista takes payments automatically; language saved", r.data);
r = await A(`/api/admin/employees/${r.data.employee.id}`, { method: "PATCH", json: { role: "KITCHEN" } });
ok((await A("/api/admin/employees")).data.employees.find((e) => e.username === "nueva").can_take_payments === false, "moving a Barista to Kitchen removes payment access");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
