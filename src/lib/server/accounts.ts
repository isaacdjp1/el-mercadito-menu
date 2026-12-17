import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { takesPayments, type Employee, type EmployeePublic, type Lang, type Role, type StaffSession, type TokenKind } from "@/lib/types";
import { db } from "./db";
import { demoState, hashPassword, touchDemo } from "./db/demo";
import { supabaseAdmin } from "./db/supabase";
import { isDemoMode, publicBaseUrl } from "./env";
import { HttpError } from "./http";
import { audit } from "./audit";
import { findByIdentifier, refreshOwnSession, supabaseServer } from "./auth";
import { endShift } from "./timeclock";
import { localDayStart } from "./time";

/**
 * Private staff accounts. There is no public sign-up: only an active Boss
 * (ADMIN) reaches these functions (checked in the route handlers), and the
 * Boss can't demote or deactivate themself or remove the last active Boss.
 */

const ROLE_ENUM = z.enum(["ADMIN", "KITCHEN", "BARISTA"]);
const LANG_ENUM = z.enum(["en", "es"]);
const INVITE_TTL_H = 72;
const RESET_TTL_H = 24;
const ONLINE_WINDOW_MS = 10 * 60_000;
/** Domain of the internal Supabase Auth address given to username-only accounts. Never shown. */
const LOGIN_DOMAIN = process.env.STAFF_LOGIN_DOMAIN || "staff.elmercadito.invalid";

export const passwordSchema = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(72, "Use at most 72 characters")
  .regex(/[A-Za-z]/, "Include at least one letter")
  .regex(/\d/, "Include at least one number");

const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, "Username: 3–32 letters, numbers, dots, dashes or underscores");

const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(200)
  .nullish()
  .or(z.literal("").transform(() => null));
const optionalUsername = usernameSchema.nullish().or(z.literal("").transform(() => null));

export const accountCreateSchema = z
  .object({
    full_name: z.string().trim().min(2).max(80),
    email: optionalEmail,
    username: optionalUsername,
    role: ROLE_ENUM,
    can_reassign: z.boolean().default(false),
    can_manage_products: z.boolean().default(true),
    can_manage_promotions: z.boolean().default(false),
    can_edit_prices: z.boolean().default(false),
    preferred_language: LANG_ENUM.default("en"),
    access: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("password"), password: passwordSchema, must_change: z.boolean().default(true) }),
      z.object({ mode: z.literal("invite") }),
    ]),
  })
  .refine((b) => b.email || b.username, { message: "Enter an email or a username", path: ["username"] });

export const accountPatchSchema = z.object({
  full_name: z.string().trim().min(2).max(80).optional(),
  email: optionalEmail.optional(),
  username: optionalUsername.optional(),
  role: ROLE_ENUM.optional(),
  can_reassign: z.boolean().optional(),
  can_manage_products: z.boolean().optional(),
  can_manage_promotions: z.boolean().optional(),
  can_edit_prices: z.boolean().optional(),
  active: z.boolean().optional(),
  preferred_language: LANG_ENUM.optional(),
});

export const resetSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("temporary"), password: passwordSchema }),
  z.object({ mode: z.literal("link") }),
]);

export const toPublic = (e: Employee): EmployeePublic => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { session_version, auth_user_id, ...rest } = e;
  return rest;
};

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function getEmployee(id: string) {
  const e = (await db().select("employees", { id }))[0];
  if (!e) throw new HttpError(404, "Employee not found");
  return e;
}

export async function assertUnique(email: string | null | undefined, username: string | null | undefined, exceptId?: string) {
  const all = await db().select("employees", {});
  if (email && all.some((e) => e.id !== exceptId && e.email?.toLowerCase() === email))
    throw new HttpError(409, "Another account already uses this email", "EMAIL_TAKEN");
  if (username && all.some((e) => e.id !== exceptId && e.username === username))
    throw new HttpError(409, "Another account already uses this username", "USERNAME_TAKEN");
}

export async function setPassword(e: Employee, password: string) {
  if (isDemoMode()) {
    const st = demoState();
    st.credentials = st.credentials.filter((c) => c.employee_id !== e.id);
    st.credentials.push({ employee_id: e.id, ...hashPassword(password) });
    touchDemo();
    return;
  }
  if (!e.auth_user_id) throw new HttpError(400, "This account has no sign-in identity");
  const { error } = await supabaseAdmin().auth.admin.updateUserById(e.auth_user_id, { password });
  if (error) throw new HttpError(400, error.message);
}

/** Creates a one-time link; earlier unused links of the same kind stop working. */
async function createToken(employeeId: string, kind: TokenKind, actorId: string | null, requestUrl?: string) {
  const d = db();
  const now = new Date();
  await d.update("account_tokens", { employee_id: employeeId, kind, used_at: null }, { used_at: now.toISOString() });
  const raw = randomBytes(32).toString("base64url");
  const ttl = kind === "INVITE" ? INVITE_TTL_H : RESET_TTL_H;
  const expires = new Date(now.getTime() + ttl * 3600_000).toISOString();
  await d.insert("account_tokens", {
    employee_id: employeeId,
    kind,
    token_hash: sha256(raw),
    expires_at: expires,
    used_at: null,
    created_by: actorId,
    created_at: now.toISOString(),
  });
  return { link: `${publicBaseUrl(requestUrl)}/account/setup?token=${raw}`, expires_at: expires };
}

async function bumpSessions(e: Employee) {
  await db().update("employees", { id: e.id }, { session_version: (e.session_version ?? 1) + 1 });
}

async function activeAdmins() {
  return (await db().select("employees", { role: "ADMIN", active: true })).length;
}

// ───────────────────────────── Boss actions ─────────────────────────────────

export async function createAccount(actor: StaffSession, body: z.infer<typeof accountCreateSchema>, requestUrl?: string) {
  const d = db();
  await assertUnique(body.email, body.username);
  const password = body.access.mode === "password" ? body.access.password : null;
  let authUserId: string | null = null;
  if (!isDemoMode()) {
    const { data, error } = await supabaseAdmin().auth.admin.createUser({
      email: body.email ?? `${body.username}@${LOGIN_DOMAIN}`,
      // Invited accounts get an unguessable password nobody knows until they set their own.
      password: password ?? randomBytes(32).toString("base64url"),
      email_confirm: true,
      user_metadata: { full_name: body.full_name },
    });
    if (error || !data.user) throw new HttpError(400, error?.message ?? "Could not create account");
    authUserId = data.user.id;
  }
  const now = new Date().toISOString();
  const [emp] = await d.insert("employees", {
    auth_user_id: authUserId,
    full_name: body.full_name,
    email: body.email ?? null,
    username: body.username ?? null,
    role: body.role,
    can_reassign: body.can_reassign,
    can_manage_products: body.can_manage_products,
    can_manage_promotions: body.can_manage_promotions,
    can_edit_prices: body.can_edit_prices,
    // Role rule, not a toggle: Boss and Barista take counter payments, Kitchen never.
    can_take_payments: takesPayments(body.role),
    preferred_language: body.preferred_language,
    active: true,
    created_at: now,
    created_by: actor.id,
    last_login_at: null,
    last_seen_at: null,
    last_logout_at: null,
    failed_login_count: 0,
    locked_until: null,
    session_version: 1,
    must_change_password: body.access.mode === "password" ? body.access.must_change : false,
    password_changed_at: password ? now : null,
    reset_requested_at: null,
    deactivated_at: null,
  });
  if (isDemoMode() && password) await setPassword(emp, password);
  await audit(emp.id, actor.id, "ACCOUNT_CREATED", { role: body.role, access: body.access.mode });
  const invite = body.access.mode === "invite" ? await createToken(emp.id, "INVITE", actor.id, requestUrl) : null;
  if (invite) await audit(emp.id, actor.id, "INVITE_CREATED", { expires_at: invite.expires_at });
  return { employee: toPublic(emp), invite };
}

export async function updateAccount(actor: StaffSession, id: string, body: z.infer<typeof accountPatchSchema>) {
  const d = db();
  const e = await getEmployee(id);
  if (id === actor.id && (body.active === false || (body.role && body.role !== "ADMIN")))
    throw new HttpError(400, "You can't deactivate or demote your own account", "SELF_LOCKOUT");
  // The two Boss accounts created by the initial setup are the restaurant's
  // primary administrators: they always stay active Bosses.
  if (e.primary_admin_slot && (body.active === false || (body.role && body.role !== "ADMIN")))
    throw new HttpError(400, "This is one of the two primary Boss accounts: it can't be deactivated or given another role", "PRIMARY_ADMIN");
  if (e.role === "ADMIN" && e.active && (body.active === false || (body.role && body.role !== "ADMIN")) && (await activeAdmins()) <= 1)
    throw new HttpError(400, "Keep at least one active Boss account", "LAST_ADMIN");
  if (body.email !== undefined || body.username !== undefined) {
    const email = body.email === undefined ? e.email : body.email;
    const username = body.username === undefined ? e.username : body.username;
    if (!email && !username) throw new HttpError(400, "An account needs an email or a username");
    await assertUnique(body.email, body.username, id);
  }
  const fields: Partial<Employee> = {};
  for (const k of ["full_name", "email", "username", "role", "can_reassign", "can_manage_products", "can_manage_promotions", "can_edit_prices", "active", "preferred_language"] as const)
    if (body[k] !== undefined) (fields as Record<string, unknown>)[k] = body[k];
  const role: Role = body.role ?? e.role;
  if (takesPayments(role) !== !!e.can_take_payments) fields.can_take_payments = takesPayments(role);
  if (body.active === false) fields.deactivated_at = new Date().toISOString();
  if (body.active === true) Object.assign(fields, { deactivated_at: null, failed_login_count: 0, locked_until: null });
  // Losing access or changing role ends the employee's current sessions.
  const revoke = body.active === false || (body.role !== undefined && body.role !== e.role);
  if (revoke) fields.session_version = (e.session_version ?? 1) + 1;
  if (Object.keys(fields).length) await d.update("employees", { id }, fields);

  if (!isDemoMode() && e.auth_user_id) {
    const upd: Record<string, unknown> = {};
    if (body.active !== undefined) upd.ban_duration = body.active ? "none" : "876000h";
    if (body.email) upd.email = body.email;
    if (Object.keys(upd).length) {
      const { error } = await supabaseAdmin().auth.admin.updateUserById(e.auth_user_id, { ...upd, email_confirm: true } as never);
      if (error) throw new HttpError(400, error.message);
    }
  }
  if (body.active === false) await endShift(id, actor.id);
  if (body.role && body.role !== e.role) await audit(id, actor.id, "ROLE_CHANGED", { from: e.role, to: body.role });
  if (body.active !== undefined && body.active !== e.active) await audit(id, actor.id, body.active ? "ACTIVATED" : "DEACTIVATED", null);
  const perms = (["can_reassign", "can_manage_products", "can_manage_promotions", "can_edit_prices"] as const).filter((k) => body[k] !== undefined && body[k] !== e[k]);
  if (perms.length) await audit(id, actor.id, "PERMISSIONS_CHANGED", Object.fromEntries(perms.map((k) => [k, body[k]])));
  const profile = (["full_name", "email", "username", "preferred_language"] as const).filter((k) => body[k] !== undefined && body[k] !== e[k]);
  if (profile.length) await audit(id, actor.id, "PROFILE_UPDATED", { fields: profile });
  return toPublic(await getEmployee(id));
}

export async function resetPassword(actor: StaffSession, id: string, body: z.infer<typeof resetSchema>, requestUrl?: string) {
  const e = await getEmployee(id);
  const common = { reset_requested_at: null, failed_login_count: 0, locked_until: null, session_version: (e.session_version ?? 1) + 1 };
  if (body.mode === "temporary") {
    await setPassword(e, body.password);
    await db().update("employees", { id }, { ...common, must_change_password: true, password_changed_at: new Date().toISOString() });
    await audit(id, actor.id, "PASSWORD_RESET_BY_BOSS", { mode: "temporary" });
    return { link: null };
  }
  await db().update("employees", { id }, common);
  const link = await createToken(id, "RESET", actor.id, requestUrl);
  await audit(id, actor.id, "RESET_LINK_CREATED", { expires_at: link.expires_at });
  return link;
}

export async function revokeSessions(actor: StaffSession, id: string) {
  const e = await getEmployee(id);
  await bumpSessions(e);
  await audit(id, actor.id, "SESSIONS_REVOKED", null);
}

export async function unlockAccount(actor: StaffSession, id: string) {
  await getEmployee(id);
  await db().update("employees", { id }, { failed_login_count: 0, locked_until: null });
  await audit(id, actor.id, "UNLOCKED", null);
}

// ───────────────────────────── Employee self-service ────────────────────────

async function findToken(raw: string) {
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(raw)) return null;
  const t = (await db().select("account_tokens", { token_hash: sha256(raw) }))[0];
  if (!t || t.used_at || Date.parse(t.expires_at) < Date.now()) return null;
  const e = (await db().select("employees", { id: t.employee_id }))[0];
  if (!e || !e.active) return null;
  return { t, e };
}

export async function tokenInfo(raw: string) {
  const r = await findToken(raw);
  if (!r) throw new HttpError(404, "This link is invalid, used or expired. Ask your manager for a new one.", "BAD_TOKEN");
  return { kind: r.t.kind, full_name: r.e.full_name, login: r.e.username ?? r.e.email, expires_at: r.t.expires_at };
}

export async function redeemToken(raw: string, password: string) {
  const r = await findToken(raw);
  if (!r) throw new HttpError(404, "This link is invalid, used or expired. Ask your manager for a new one.", "BAD_TOKEN");
  const now = new Date().toISOString();
  // Mark used first so the link can't be replayed.
  const won = await db().update("account_tokens", { id: r.t.id, used_at: null }, { used_at: now });
  if (!won.length) throw new HttpError(409, "This link was already used", "BAD_TOKEN");
  await setPassword(r.e, password);
  await db().update("employees", { id: r.e.id }, {
    must_change_password: false,
    password_changed_at: now,
    reset_requested_at: null,
    failed_login_count: 0,
    locked_until: null,
    session_version: (r.e.session_version ?? 1) + 1,
  });
  await audit(r.e.id, r.e.id, r.t.kind === "INVITE" ? "INVITE_ACCEPTED" : "PASSWORD_RESET_COMPLETED", null);
  return { login: r.e.username ?? r.e.email };
}

export async function changeOwnPassword(staff: StaffSession, current: string, next: string) {
  const e = await getEmployee(staff.id);
  if (current === next) throw new HttpError(400, "Choose a password different from the current one");
  let ok: boolean;
  if (isDemoMode()) {
    const cred = demoState().credentials.find((c) => c.employee_id === e.id);
    ok = !!cred && hashPassword(current, cred.salt).hash === cred.hash;
  } else {
    const { data } = await supabaseAdmin().auth.admin.getUserById(e.auth_user_id!);
    const res = await (await supabaseServer()).auth.signInWithPassword({ email: data.user!.email!, password: current });
    ok = !res.error;
  }
  if (!ok) throw new HttpError(400, "Your current password is not correct", "BAD_PASSWORD");
  await setPassword(e, next);
  await db().update("employees", { id: e.id }, {
    must_change_password: false,
    password_changed_at: new Date().toISOString(),
    session_version: (e.session_version ?? 1) + 1,
  });
  await refreshOwnSession(e.id); // keep this device signed in; others are signed out
  await audit(e.id, e.id, "PASSWORD_CHANGED", null);
}

/**
 * "Forgot password": flags the account for the Boss, who then sends a reset
 * link or a temporary password. The answer is the same whether or not the
 * account exists, so it can't be used to discover staff accounts.
 */
export async function requestReset(identifier: string) {
  const e = await findByIdentifier(identifier);
  if (!e || !e.active) return;
  if (e.reset_requested_at && Date.now() - Date.parse(e.reset_requested_at) < 10 * 60_000) return;
  await db().update("employees", { id: e.id }, { reset_requested_at: new Date().toISOString() });
  await audit(e.id, null, "PASSWORD_RESET_REQUESTED", null);
}

// ───────────────────────────── Listing ──────────────────────────────────────

export async function listAccounts() {
  const d = db();
  const since = localDayStart().toISOString();
  const [emps, shifts, acts, tickets, tokens] = await Promise.all([
    d.select("employees", {}, { order: [{ col: "full_name" }] }),
    d.select("employee_shifts", { ended_at: null }),
    d.select("order_activity", { created_at: { gte: since }, employee_id: { notNull: true } }),
    d.select("station_tickets", { status: { in: ["ACCEPTED", "PREPARING", "READY"] } }),
    d.select("account_tokens", { used_at: null }),
  ]);
  const now = Date.now();
  return emps.map((e) => {
    const mine = acts.filter((a) => a.employee_id === e.id);
    const signedOut = e.last_logout_at && (!e.last_login_at || e.last_logout_at >= e.last_login_at);
    return {
      ...toPublic(e),
      online: !!e.active && !!e.last_seen_at && now - Date.parse(e.last_seen_at) < ONLINE_WINDOW_MS && !signedOut,
      locked: !!e.locked_until && Date.parse(e.locked_until) > now,
      pending_invite: tokens.some((t) => t.employee_id === e.id && t.kind === "INVITE" && Date.parse(t.expires_at) > now),
      on_shift: shifts.find((s) => s.employee_id === e.id) ?? null,
      actions_today: mine.length,
      orders_today: new Set(mine.map((a) => a.order_id)).size,
      assigned_now: tickets
        .filter((t) => t.assigned_employee_id === e.id)
        .map((t) => ({ id: t.id, order_number: t.order_number, table_name: t.table_name, station: t.station, status: t.status })),
    };
  });
}
export type AccountRow = Awaited<ReturnType<typeof listAccounts>>[number];

export async function accountDetail(id: string) {
  const d = db();
  const e = await getEmployee(id);
  const [acts, shifts, log, emps] = await Promise.all([
    d.select("order_activity", { employee_id: id }, { order: [{ col: "created_at", asc: false }], limit: 200 }),
    d.select("employee_shifts", { employee_id: id }, { order: [{ col: "started_at", asc: false }], limit: 20 }),
    d.select("staff_audit_log", { employee_id: id }, { order: [{ col: "created_at", asc: false }], limit: 100 }),
    d.select("employees", {}),
  ]);
  const orderIds = [...new Set(acts.map((a) => a.order_id))];
  const orders = orderIds.length ? await d.select("orders", { id: { in: orderIds } }) : [];
  const name = (eid: string | null) => (eid ? (emps.find((x) => x.id === eid)?.full_name ?? "?") : null);
  return {
    employee: toPublic(e),
    created_by_name: name(e.created_by),
    shifts,
    audit: log.map((l) => ({ ...l, actor_name: name(l.actor_id) })),
    activity: acts.map((a) => ({
      ...a,
      order_number: orders.find((o) => o.id === a.order_id)?.order_number ?? null,
      table_name: orders.find((o) => o.id === a.order_id)?.table_name ?? null,
    })),
    orders_touched: orders.length,
  };
}

/** An employee's own interface language (EN / ES), saved on their account. */
export async function setOwnLanguage(staff: StaffSession, language: Lang) {
  if (staff.preferred_language === language) return { preferred_language: language };
  await db().update("employees", { id: staff.id }, { preferred_language: language });
  return { preferred_language: language };
}
