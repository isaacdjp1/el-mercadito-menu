import "server-only";
import { cookies } from "next/headers";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { takesPayments, type Employee, type Role, type StaffSession } from "@/lib/types";
import { db } from "./db";
import { demoState, hashPassword } from "./db/demo";
import { supabaseAdmin } from "./db/supabase";
import { isDemoMode, supabaseEnv } from "./env";
import { HttpError } from "./http";
import { audit } from "./audit";

/**
 * Staff sessions.
 *
 * Every signed-in employee carries an httpOnly cookie signed with a server
 * secret: employee id, the employee's session_version and an expiry. Bumping
 * session_version (deactivation, password reset, role change, "sign out
 * everywhere") ends every session at once. In Supabase mode the Supabase Auth
 * session must also be valid and belong to the same employee.
 */
const SESSION_COOKIE = "em_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 14; // one long shift
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const SEEN_THROTTLE_MS = 60_000;

function sessionSecret() {
  const explicit = process.env.SESSION_SECRET || process.env.DEMO_SESSION_SECRET;
  if (explicit) return explicit;
  const env = supabaseEnv();
  // Derived from the service-role key, which never leaves the server.
  if (env) return createHash("sha256").update(`em-session:${env.serviceKey}`).digest("hex");
  return "el-mercadito-demo-only-secret";
}
function sign(payload: string) {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}
function safeEqual(a: string, b: string) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** Supabase server client bound to the request's auth cookies (anon key). */
export async function supabaseServer() {
  const env = supabaseEnv()!;
  const store = await cookies();
  return createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Called from a Server Component: cookies are read-only there.
        }
      },
    },
  });
}

export function toSession(e: Employee): StaffSession {
  return {
    id: e.id,
    full_name: e.full_name,
    email: e.email,
    username: e.username,
    role: e.role,
    can_reassign: e.can_reassign,
    // Role rule: the Boss and the Barista (who runs the counter) take payments; Kitchen never.
    can_take_payments: takesPayments(e.role),
    must_change_password: !!e.must_change_password,
    preferred_language: e.preferred_language === "es" ? "es" : "en",
    // The Boss can do everything; station staff only what the Boss allows.
    can_manage_products: e.role === "ADMIN" || e.can_manage_products !== false,
    can_manage_promotions: e.role === "ADMIN" || !!e.can_manage_promotions,
    can_edit_prices: e.role === "ADMIN" || !!e.can_edit_prices,
  };
}

async function setSessionCookie(e: Employee) {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = `${e.id}.${e.session_version}.${exp}`;
  (await cookies()).set(SESSION_COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

async function readSessionCookie() {
  const raw = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 4) return null;
  const [id, version, exp, sig] = parts;
  if (!safeEqual(sign(`${id}.${version}.${exp}`), sig) || Number(exp) < Date.now()) return null;
  return { id, version: Number(version) };
}

export async function getStaff(): Promise<StaffSession | null> {
  const c = await readSessionCookie();
  if (!c) return null;
  const e = (await db().select("employees", { id: c.id }))[0];
  if (!e || !e.active || e.session_version !== c.version) return null;
  if (!isDemoMode()) {
    const sb = await supabaseServer();
    const { data } = await sb.auth.getUser();
    if (!data.user || data.user.id !== e.auth_user_id) return null;
  }
  if (!e.last_seen_at || Date.now() - Date.parse(e.last_seen_at) > SEEN_THROTTLE_MS)
    await db().update("employees", { id: e.id }, { last_seen_at: new Date().toISOString() });
  return toSession(e);
}

export async function requireStaff(roles?: Role[], opts: { allowPasswordChange?: boolean } = {}): Promise<StaffSession> {
  const s = await getStaff();
  if (!s) throw new HttpError(401, "Please sign in");
  if (s.must_change_password && !opts.allowPasswordChange)
    throw new HttpError(403, "Please choose a new password first", "PASSWORD_CHANGE_REQUIRED");
  if (roles && !roles.includes(s.role) && s.role !== "ADMIN")
    throw new HttpError(403, "Your role does not allow this action");
  return s;
}

/** Finds an account by email or username (case-insensitive). */
export async function findByIdentifier(identifier: string): Promise<Employee | null> {
  const id = identifier.trim().toLowerCase();
  if (!id) return null;
  const isEmail = id.includes("@");
  const rows = await db().select("employees", isEmail ? {} : { username: id });
  return rows.find((e) => (isEmail ? e.email?.toLowerCase() === id : e.username === id)) ?? null;
}

/** Supabase Auth login address: the employee's email, or the internal one of a username-only account. */
async function authEmail(e: Employee) {
  if (!e.auth_user_id) return e.email;
  const { data } = await supabaseAdmin().auth.admin.getUserById(e.auth_user_id);
  return data.user?.email ?? e.email;
}

async function checkPassword(e: Employee | null, password: string): Promise<boolean> {
  if (isDemoMode()) {
    const cred = e && demoState().credentials.find((c) => c.employee_id === e.id);
    // Hash even when the account is unknown, so timing doesn't reveal which accounts exist.
    const h = hashPassword(password, cred?.salt ?? "0".repeat(32)).hash;
    return !!cred && safeEqual(h, cred.hash);
  }
  if (!e?.auth_user_id) return false;
  const email = await authEmail(e);
  if (!email) return false;
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  return !error && data.user?.id === e.auth_user_id;
}

const BAD_LOGIN = "Incorrect email, username or password";

export async function login(identifier: string, password: string): Promise<StaffSession> {
  const d = db();
  const e = await findByIdentifier(identifier);
  if (e?.locked_until && Date.parse(e.locked_until) > Date.now()) {
    const mins = Math.ceil((Date.parse(e.locked_until) - Date.now()) / 60000);
    throw new HttpError(429, `Too many failed attempts. Try again in ${mins} min or ask your manager.`, "LOCKED");
  }
  const ok = await checkPassword(e, password);
  if (!e || !ok) {
    if (e) {
      const failed = (e.failed_login_count ?? 0) + 1;
      const lock = failed >= MAX_FAILED;
      await d.update("employees", { id: e.id }, {
        failed_login_count: lock ? 0 : failed,
        locked_until: lock ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null,
      });
      await audit(e.id, null, lock ? "ACCOUNT_LOCKED" : "LOGIN_FAILED", lock ? { minutes: LOCK_MINUTES } : null);
    }
    throw new HttpError(401, BAD_LOGIN, "BAD_LOGIN");
  }
  if (!e.active) {
    if (!isDemoMode()) await (await supabaseServer()).auth.signOut().catch(() => {});
    await audit(e.id, null, "LOGIN_BLOCKED", { reason: "deactivated" });
    throw new HttpError(403, "This account is deactivated. Ask your manager.", "DEACTIVATED");
  }
  const now = new Date().toISOString();
  await d.update("employees", { id: e.id }, { failed_login_count: 0, locked_until: null, last_login_at: now, last_seen_at: now });
  await audit(e.id, e.id, "LOGIN", null);
  await setSessionCookie(e);
  return toSession(e);
}

export async function logout() {
  const c = await readSessionCookie();
  if (c) {
    // Bump the version only when the cookie is current, so the signed token is
    // dead server-side too (a copied cookie can't be replayed after sign-out).
    // Trade-off: signing out ends this person's sessions on every device.
    const e = (await db().select("employees", { id: c.id }))[0];
    if (e && (e.session_version ?? 1) === c.version) {
      await db().update("employees", { id: c.id, session_version: e.session_version }, { last_logout_at: new Date().toISOString(), session_version: (e.session_version ?? 1) + 1 });
      await audit(c.id, c.id, "LOGOUT", null);
    }
  }
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  store.delete("em_demo_session"); // cookie name used before this upgrade
  if (!isDemoMode()) await (await supabaseServer()).auth.signOut();
}

/** Re-issues the caller's cookie after their own session_version changed (own password change). */
export async function refreshOwnSession(employeeId: string) {
  const e = (await db().select("employees", { id: employeeId }))[0];
  if (e) await setSessionCookie(e);
}

/** Cashier access: the Boss, the Cashier role, or staff with the take-payments permission. */
export async function requireCashier(): Promise<StaffSession> {
  const s = await requireStaff();
  if (!s.can_take_payments) throw new HttpError(403, "You don't have permission to take payments");
  return s;
}

export function homeFor(role: Role) {
  return role === "ADMIN" ? "/admin" : role === "KITCHEN" ? "/kitchen" : "/barista";
}
