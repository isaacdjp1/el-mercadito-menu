// First-time setup: exactly two primary Boss accounts, then normal operation.
// Starts its own production server (`next start`) on an EMPTY demo database
// (no accounts), so it never touches the normal demo data. Needs a build:
//   npm run build && npm run test:setup
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.SETUP_TEST_PORT ?? 3100);
const B = `http://localhost:${PORT}`;
const DB_FILE = ".data/setup-e2e.json";
const CODE_FILE = ".data/setup-e2e.setup-code.txt";
let pass = 0, fail = 0;
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log("  ✓", msg); }
  else { fail++; console.log("  ✗", msg, extra !== undefined ? JSON.stringify(extra) : ""); }
};
const section = (t) => console.log(`\n■ ${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server = null;
async function startServer() {
  server = spawn(path.join("node_modules", ".bin", "next"), ["start", "-p", String(PORT)], {
    env: { ...process.env, DEMO_DB_FILE: DB_FILE, DEMO_STAFF: "none", SETUP_LOCK_MINUTES: "0.05", PORT: String(PORT),
      // Never let a real Supabase connection leak into this test.
      NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "", SUPABASE_SERVICE_ROLE_KEY: "", SUPABASE_URL: "", SUPABASE_SECRET_KEY: "" },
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
  server = null;
}

const cookieOf = (res) => (res.headers.get("set-cookie") ?? "").split(/,(?=\s*\w+=)/).map((c) => c.split(";")[0].trim()).find((c) => c.startsWith("em_session=") && c.length > 12) ?? null;
async function call(cookie, p, opts = {}) {
  const res = await fetch(B + p, {
    method: opts.method ?? (opts.json ? "POST" : "GET"),
    redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(opts.json ? { "content-type": "application/json" } : {}), ...(opts.headers ?? {}) },
    body: opts.body ?? (opts.json ? JSON.stringify(opts.json) : undefined),
  });
  let data = null, text = null;
  try { text = await res.text(); data = JSON.parse(text); } catch {}
  return { status: res.status, data, text, cookie: cookieOf(res), location: res.headers.get("location") };
}
const anon = (p, opts) => call(null, p, opts);
async function login(identifier, password) {
  const r = await call(null, "/api/auth/login", { json: { identifier, password } });
  const fn = (p, opts) => call(r.cookie, p, opts);
  return Object.assign(fn, { status: r.status, data: r.data, cookie: r.cookie });
}
const boss = (n, extra = {}) => ({
  full_name: `Boss Number ${n}`, email: `boss${n}@elmercadito.test`, username: `boss${n}`,
  password: `Mercadito${n}Seguro2026`, password_confirm: `Mercadito${n}Seguro2026`, preferred_language: n === 1 ? "es" : "en", ...extra,
});

fs.mkdirSync(".data", { recursive: true });
for (const f of [DB_FILE, CODE_FILE]) fs.rmSync(f, { force: true });

try {
  await startServer();

  section("1. Empty database → initial setup is shown");
  let r = await anon("/api/setup");
  ok(r.status === 200 && r.data.needed === true && r.data.connection.mode === "demo", "GET /api/setup: setup needed; honestly reports demo mode (not Supabase)", r.data);
  ok(!JSON.stringify(r.data).match(/code_hash|setup-code|[A-Z0-9]{4}-[A-Z0-9]{4}-/), "status never reveals the code or its hash");
  r = await anon("/");
  ok([307, 308].includes(r.status) && r.location?.endsWith("/setup"), "home page redirects to /setup", { s: r.status, l: r.location });
  r = await anon("/login");
  ok([307, 308].includes(r.status) && r.location?.endsWith("/setup"), "sign-in page redirects to /setup", { s: r.status, l: r.location });
  r = await anon("/setup");
  ok(r.status === 200 && r.text.includes("EL MERCADITO — INITIAL SETUP") && r.text.includes("CREATE ADMINISTRATOR ACCOUNT"), "/setup shows EL MERCADITO — INITIAL SETUP and CREATE ADMINISTRATOR ACCOUNT");
  ok(fs.existsSync(CODE_FILE), "demo server issued a one-time code into a private file");
  const CODE = fs.readFileSync(CODE_FILE, "utf8").trim();
  ok(/^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/.test(CODE), "code format XXXX-XXXX-XXXX-XXXX");
  ok((fs.statSync(CODE_FILE).mode & 0o077) === 0, "code file readable by its owner only (600)");
  await sleep(500); // the demo database is saved to disk shortly after each change
  ok(!fs.readFileSync(DB_FILE, "utf8").includes(CODE.replace(/-/g, "")) && !fs.readFileSync(DB_FILE, "utf8").includes(CODE), "database stores only the hash, never the code");
  ok((await anon("/api/admin/employees")).status === 401, "no anonymous access to staff APIs");
  for (const p of ["/register", "/signup", "/api/auth/register", "/api/auth/signup"])
    ok([404, 405].includes((await anon(p)).status), `${p} does not exist (no public registration)`);

  section("2. The setup code protects the page");
  r = await anon("/api/setup/verify", { json: { code: "AAAA-BBBB-CCCC-DDDD" } });
  ok(r.status === 401 && r.data.code === "BAD_SETUP_CODE", "wrong code → 401", r.data);
  r = await anon("/api/setup/complete", { json: { code: "AAAA-BBBB-CCCC-DDDD", bosses: [boss(1), boss(2)] } });
  ok(r.status === 401, "complete with a wrong code → 401, nothing created", r.data);
  r = await anon("/api/setup/verify", { body: JSON.stringify({ code: CODE }), headers: { "content-type": "text/plain" }, method: "POST" });
  ok(r.status === 415, "non-JSON request refused (no cross-site form posts)", r.status);
  r = await anon("/api/setup/verify", { json: { code: CODE }, headers: { origin: "https://evil.example" } });
  ok(r.status === 403 && r.data.code === "BAD_ORIGIN", "cross-origin request refused", r.data);
  for (let i = 0; i < 7; i++) await anon("/api/setup/verify", { json: { code: "WRONG-CODE" } });
  r = await anon("/api/setup/verify", { json: { code: "WRONG-CODE-AGAIN" } });
  ok(r.status === 429 && r.data.code === "SETUP_LOCKED", "10 wrong codes lock the setup", r.data);
  r = await anon("/api/setup/verify", { json: { code: CODE } });
  ok(r.status === 429, "even the right code is refused while locked", r.status);
  await sleep(3500);
  r = await anon("/api/setup/verify", { json: { code: CODE.toLowerCase().replace(/-/g, " ") } });
  ok(r.status === 200 && r.data.ok, "after the lock expires the right code works (any case/spacing)", r.data);

  section("3. Validation: both Bosses, complete and different");
  const tryComplete = (body) => anon("/api/setup/complete", { json: { code: CODE, ...body } });
  ok((await tryComplete({ bosses: [boss(1)] })).status === 400, "only one Boss → 400 (two are required)");
  ok((await tryComplete({ bosses: [boss(1), boss(2, { password_confirm: "Different2026xx" })] })).status === 400, "password confirmation mismatch → 400");
  ok((await tryComplete({ bosses: [boss(1), boss(2, { username: "boss1" })] })).status === 400, "same username for both → 400");
  ok((await tryComplete({ bosses: [boss(1), boss(2, { email: "BOSS1@elmercadito.test" })] })).status === 400, "same email for both (any case) → 400");
  ok((await tryComplete({ bosses: [boss(1), boss(2, { password: boss(1).password, password_confirm: boss(1).password })] })).status === 400, "same password for both → 400");
  ok((await tryComplete({ bosses: [boss(1), boss(2, { password: "short1", password_confirm: "short1" })] })).status === 400, "weak password → 400");
  ok((await tryComplete({ bosses: [boss(1, { email: "not-an-email" }), boss(2)] })).status === 400, "invalid email → 400");
  ok((await tryComplete({ bosses: [boss(1, { full_name: "" }), boss(2)] })).status === 400, "missing name → 400");
  r = await anon("/api/setup");
  ok(r.data.needed === true, "after all rejected attempts the setup is still open and nothing was created");

  section("4. Simultaneous attempts: exactly one wins");
  const attempts = await Promise.all([1, 2, 3, 4, 5].map((k) =>
    tryComplete({ bosses: [boss(1, { full_name: `Boss One ${k}` }), boss(2, { full_name: `Boss Two ${k}` })] })));
  const wins = attempts.filter((a) => a.status === 200);
  ok(wins.length === 1, "5 parallel submissions → exactly one succeeds", attempts.map((a) => a.status));
  ok(attempts.filter((a) => a.status !== 200).every((a) => [409, 410].includes(a.status)), "the others get 409 (in progress) or 410 (closed)", attempts.map((a) => a.data?.code));
  const created = wins[0]?.data;
  ok(created?.bosses?.length === 2 && created.bosses.every((b) => b.role === "ADMIN") && created.bosses.map((b) => b.primary_admin_slot).join() === "1,2", "both Bosses created as ADMIN in primary slots 1 and 2", created);
  ok(!JSON.stringify(created).match(/Mercadito\dSeguro|password|hash/i), "response contains no passwords or hashes");
  ok(!fs.existsSync(CODE_FILE), "the setup code file is deleted after use");

  section("5. Setup is closed for good");
  r = await anon("/api/setup");
  ok(r.data.needed === false && r.data.connection.mode === "demo" && !r.data.connection.env, "status: setup no longer needed (and no details shown)", r.data);
  ok((await tryComplete({ bosses: [boss(3), boss(4)] })).status === 410, "a third/fourth Boss can't be created through setup (410)");
  ok((await anon("/api/setup/verify", { json: { code: CODE } })).status === 410, "the used code no longer verifies (410)");
  r = await anon("/setup");
  ok([307, 308].includes(r.status) && r.location?.endsWith("/login"), "/setup now redirects to sign in", { s: r.status, l: r.location });
  r = await anon("/login");
  ok(r.status === 200, "sign-in page is shown normally");

  section("6. Both Bosses sign in with email or username and have full access");
  const B1 = await login("boss1", boss(1).password);
  const B2 = await login("BOSS2@elmercadito.test", boss(2).password);
  ok(B1.status === 200 && B1.data.staff.role === "ADMIN" && B1.data.redirect === "/admin" && !B1.data.staff.must_change_password, "Boss 1 signs in with username → /admin", B1.data);
  ok(B2.status === 200 && B2.data.staff.role === "ADMIN" && B2.data.redirect === "/admin", "Boss 2 signs in with email → /admin", B2.data);
  ok(B1.data.staff.preferred_language === "es" && B2.data.staff.preferred_language === "en", "each Boss keeps the language chosen at setup");
  ok((await login("boss1", boss(2).password)).status === 401, "independent credentials: Boss 2's password doesn't open Boss 1");
  for (const [who, S] of [["Boss 1", B1], ["Boss 2", B2]]) {
    const perms = S.data.staff;
    ok(perms.can_take_payments && perms.can_manage_products && perms.can_manage_promotions && perms.can_reassign, `${who}: payments, products, promotions, reassign`, perms);
    const paths = ["/api/admin/employees", "/api/admin/menu", "/api/admin/tables", "/api/admin/settings", "/api/admin/analytics?from=2026-01-01&to=2026-12-31", "/api/admin/orders", "/api/admin/time?from=2026-01-01&to=2026-12-31", "/api/cashier", "/api/promotions", "/api/admin/overview"];
    const res = await Promise.all(paths.map((p) => S(p)));
    ok(res.every((x) => x.status === 200), `${who}: staff accounts, menu, tables, settings, analytics, orders, hours, payments, promotions`, paths.map((p, i) => `${p}:${res[i].status}`));
    ok((await S("/admin")).status === 200, `${who}: Boss dashboard page opens`);
  }
  let emps = (await B1("/api/admin/employees")).data.employees;
  ok(emps.length === 2 && emps.every((e) => e.primary_admin_slot), "the restaurant has exactly the two primary Bosses", emps.map((e) => e.username));
  const b1 = emps.find((e) => e.username === "boss1"), b2 = emps.find((e) => e.username === "boss2");
  const log = (await B1(`/api/admin/employees/${b2.id}`)).data.audit;
  ok(log.some((l) => l.action === "ACCOUNT_CREATED" && l.details?.via === "initial_setup") && log.some((l) => l.action === "LOGIN"), "audit log: created by initial setup, then signed in", log.map((l) => l.action));

  section("7. Primary Boss accounts are protected");
  r = await B1(`/api/admin/employees/${b2.id}`, { method: "PATCH", json: { active: false } });
  ok(r.status === 400 && r.data.code === "PRIMARY_ADMIN", "Boss 1 can't deactivate Boss 2", r.data);
  r = await B2(`/api/admin/employees/${b1.id}`, { method: "PATCH", json: { role: "BARISTA" } });
  ok(r.status === 400 && r.data.code === "PRIMARY_ADMIN", "Boss 2 can't demote Boss 1", r.data);
  r = await B1(`/api/admin/employees/${b1.id}`, { method: "PATCH", json: { active: false } });
  ok(r.status === 400, "a Boss can't deactivate themself", r.data);
  r = await B1(`/api/admin/employees/${b2.id}`, { method: "PATCH", json: { full_name: "Boss Number Two", role: "ADMIN", active: true } });
  ok(r.status === 200 && r.data.employee.full_name === "Boss Number Two", "profile edits on a primary Boss still work (the edit form re-sends role/active unchanged)", r.data);

  section("8. Boss creates Barista and Kitchen accounts");
  r = await B1("/api/admin/employees", { json: { full_name: "Carla Barista", username: "carla", email: "carla@elmercadito.test", role: "BARISTA", preferred_language: "es", access: { mode: "password", password: "Temporal2026bar", must_change: true } } });
  ok(r.status === 200 && r.data.employee.role === "BARISTA" && r.data.employee.can_take_payments && r.data.employee.must_change_password, "Barista with a temporary password (takes counter payments)", r.data);
  const carlaId = r.data.employee.id;
  r = await B2("/api/admin/employees", { json: { full_name: "Ana Cocina", username: "ana", role: "KITCHEN", preferred_language: "es", access: { mode: "invite" } } });
  ok(r.status === 200 && r.data.employee.role === "KITCHEN" && !r.data.employee.can_take_payments && /\/account\/setup\?token=/.test(r.data.invite?.link ?? ""), "Kitchen with a private invitation link (no payments)", r.data);
  const anaId = r.data.employee.id, invite = r.data.invite.link;
  ok(r.data.employee.created_by === b2.id, "creator recorded (Boss 2)");

  section("9. Employees sign in; temporary passwords must be changed");
  let C = await login("carla@elmercadito.test", "Temporal2026bar");
  ok(C.status === 200 && C.data.redirect === "/account/password" && C.data.staff.must_change_password, "Barista signs in with email → forced to change the temporary password");
  ok((await C("/api/cashier")).status === 403, "…and can't use anything until she does");
  r = await C("/api/account/password", { json: { current: "Temporal2026bar", next: "CarlaCafe2026" } });
  ok(r.status === 200, "password changed");
  C = await login("carla", "CarlaCafe2026");
  ok(C.status === 200 && C.data.redirect === "/barista", "Barista signs in with username → /barista");
  const token = new URL(invite).searchParams.get("token");
  r = await anon("/api/account/setup", { json: { token, password: "AnaCocina2026" } });
  ok(r.status === 200, "Kitchen accepts the invitation and sets her own password", r.data);
  ok((await anon("/api/account/setup", { json: { token, password: "AnaCocina2027" } })).status === 404, "the invitation can't be reused");
  let K = await login("ana", "AnaCocina2026");
  ok(K.status === 200 && K.data.redirect === "/kitchen" && K.data.staff.preferred_language === "es", "Kitchen signs in → /kitchen, in Spanish");

  section("10. Permissions are enforced by the backend");
  ok((await C("/api/cashier")).status === 200, "Barista: counter payments allowed");
  ok((await K("/api/cashier")).status === 403, "Kitchen: no payment access (403)");
  r = await K("/api/admin/employees", { json: { full_name: "Hacker", username: "hacker", role: "ADMIN", access: { mode: "password", password: "Hacker2026xyz", must_change: false } } });
  ok(r.status === 403, "Kitchen can't create a Boss (403)");
  r = await C("/api/admin/employees", { json: { full_name: "Hacker", username: "hacker2", role: "ADMIN", access: { mode: "invite" } } });
  ok(r.status === 403, "Barista can't create a Boss (403)");
  ok((await C(`/api/admin/employees/${carlaId}`, { method: "PATCH", json: { role: "ADMIN" } })).status === 403, "Barista can't promote herself (403)");
  ok((await K("/api/setup/complete", { json: { code: CODE, bosses: [boss(5), boss(6)] } })).status === 410, "signed-in staff can't reopen the setup (410)");
  ok((await K("/api/admin/settings")).status === 403 && (await C("/api/admin/analytics")).status === 403, "settings and analytics are Boss-only");
  for (const [who, S, st] of [["Barista", C, "BARISTA"], ["Kitchen", K, "KITCHEN"]]) {
    r = await S("/api/time", { json: { action: "in", station: st } });
    const inOk = r.status === 200;
    r = await S("/api/time");
    const hours = r.status === 200;
    r = await S("/api/time", { json: { action: "out" } });
    ok(inOk && hours && r.status === 200, `${who}: Clock In, My Hours, Clock Out`);
  }
  emps = (await B1("/api/admin/employees")).data.employees;
  ok(emps.filter((e) => e.role === "ADMIN").length === 2, "still exactly two Boss accounts");

  section("11. Password resets and session revocation");
  r = await B2(`/api/admin/employees/${anaId}/reset`, { json: { mode: "temporary", password: "Reinicio2026k" } });
  ok(r.status === 200, "Boss 2 sets a temporary password for Kitchen");
  ok((await K("/api/station/KITCHEN")).status === 401, "Kitchen's existing session ended by the reset");
  ok((await login("ana", "AnaCocina2026")).status === 401, "old password no longer works");
  K = await login("ana", "Reinicio2026k");
  ok(K.status === 200 && K.data.staff.must_change_password, "temporary password works and must be changed");
  await K("/api/account/password", { json: { current: "Reinicio2026k", next: "AnaCocina2028" } });
  K = await login("ana", "AnaCocina2028");
  ok(K.status === 200 && (await K("/api/station/KITCHEN")).status === 200, "Kitchen back at the board with her new password");
  r = await B1(`/api/admin/employees/${carlaId}/sessions`, { method: "DELETE" });
  ok(r.status === 200 && (await C("/api/cashier")).status === 401, "Boss 1 signs Carla out everywhere → her session is dead");
  r = await B1(`/api/admin/employees/${carlaId}`, { method: "PATCH", json: { active: false } });
  ok(r.status === 200 && (await login("carla", "CarlaCafe2026")).status === 403, "deactivated Barista can't sign in");
  r = await B1(`/api/admin/employees/${carlaId}`, { method: "PATCH", json: { active: true } });
  C = await login("carla", "CarlaCafe2026");
  ok(r.status === 200 && C.status === 200, "reactivated Barista signs in again");
  r = await B2(`/api/admin/employees/${b1.id}/reset`, { json: { mode: "link" } });
  ok(r.status === 200 && /\/account\/setup\?token=/.test(r.data.link ?? ""), "a Boss can send the other Boss a reset link (forgotten password)");
  ok((await B1("/api/admin/employees")).status === 401, "…which signs Boss 1 out until the link is used");

  section("12. The restaurant keeps working");
  const tables = (await B2("/api/admin/tables")).data.tables;
  ok(tables.length > 0, "tables & QR codes available", tables.length);
  const menu = (await anon(`/api/menu?table=${tables[0].code}`)).data.menu;
  const prod = (n) => menu.categories.flatMap((c) => c.products).find((p) => p.name_en === n);
  const lat = prod("Latte"), can = prod("The Canuck");
  ok(lat && can, "bilingual menu loads for a table (Latte, The Canuck)");
  r = await anon("/api/orders", { json: { tableCode: tables[0].code, clientRequestId: crypto.randomUUID(), items: [
    { productId: lat.id, quantity: 1, optionIds: lat.groups.map((g) => (g.options.find((o) => o.is_default) ?? g.options[0]).id) },
    { productId: can.id, quantity: 1, optionIds: can.groups.map((g) => g.options[0].id) }] } });
  ok(r.status === 200 && r.data.orderId, "QR order placed", r.data);
  const kt = (await K("/api/station/KITCHEN")).data.tickets.find((t) => t.order_id === r.data.orderId);
  ok(!!kt, "Kitchen sees the ticket");
  ok((await K(`/api/tickets/${kt.id}`, { json: { action: "accept" } })).status === 200, "Kitchen accepts it (attributed to her)");
  const q = (await C("/api/cashier")).data;
  ok(JSON.stringify(q).includes(r.data.orderId), "Barista sees it in the counter payment queue");

  section("13. Saved, not in memory: a restart keeps everything");
  await stopServer();
  await startServer();
  r = await anon("/api/setup");
  ok(r.data.needed === false, "after a restart the setup stays closed");
  ok((await login("boss2", boss(2).password)).status === 200, "Boss 2 still signs in after a restart");
  ok((await login("carla", "CarlaCafe2026")).status === 200, "the Barista (changed password, reactivated) still signs in after a restart");
  ok((await login("ana", "AnaCocina2028")).status === 200, "the Kitchen employee (reset, then changed password) still signs in after a restart");
} catch (e) {
  fail++;
  console.error("  ✗ test aborted:", e);
} finally {
  await stopServer();
  for (const f of [DB_FILE, CODE_FILE]) fs.rmSync(f, { force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
