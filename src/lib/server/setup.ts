import "server-only";
import { randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import { z } from "zod";
import { connection } from "next/server";
import type { Employee, InitialSetup } from "@/lib/types";
import { supabaseEnvPresence } from "@/lib/supabase-env";
import { generateSetupCode, hashSetupCode, isWellFormedSetupCode, SETUP_CODE_TTL_DAYS } from "@/lib/setup-code";
import { seedRestaurantIfEmpty } from "@/lib/seed/supabase-seed";
import { db } from "./db";
import { DEMO_SETUP_CODE_FILE, EMPLOYEE_ACCOUNT_DEFAULTS } from "./db/demo";
import { supabaseAdmin } from "./db/supabase";
import { isDemoMode } from "./env";
import { HttpError } from "./http";
import { audit } from "./audit";
import { assertUnique, passwordSchema, setPassword, toPublic } from "./accounts";

/**
 * First-time setup: creates the restaurant's two primary Boss accounts.
 *
 * Security model
 *  - Open only while no Boss account exists and the setup has never completed.
 *  - Requires a one-time setup code. Only its SHA-256 is stored (server-only
 *    table, no browser access); it expires, and after MAX_FAILED wrong codes
 *    the setup locks for LOCK_MINUTES.
 *  - Both Bosses are created in one request, under a database claim that only
 *    one request can hold. A unique primary_admin_slot (1 or 2) makes a third
 *    primary Boss impossible at the database level. Any failure rolls back
 *    everything created, so the restaurant never starts with only one Boss.
 *  - Passwords go straight to Supabase Auth (bcrypt) — never stored or logged here.
 */

const MAX_FAILED = 10;
const LOCK_MINUTES = Number(process.env.SETUP_LOCK_MINUTES) > 0 ? Number(process.env.SETUP_LOCK_MINUTES) : 15;
const CLAIM_TIMEOUT_MS = 2 * 60_000;

const SCHEMA_HINT = "The database is missing the initial-setup update (migration 20261221000000_initial_setup.sql).";

async function readRow(): Promise<InitialSetup> {
  let rows: InitialSetup[];
  try {
    rows = await db().select("initial_setup", { id: 1 });
  } catch (e) {
    throw new HttpError(503, `${SCHEMA_HINT} ${(e as Error).message}`.trim(), "SCHEMA_OUTDATED");
  }
  if (rows[0]) return rows[0];
  const [row] = await db().insert("initial_setup", { id: 1, failed_attempts: 0, updated_at: new Date().toISOString() });
  return row;
}

async function bossCount() {
  return (await db().select("employees", { role: "ADMIN" })).length;
}

const now = () => new Date().toISOString();

/** Whether the first-time setup is still open. Lazily closes it on installs that already have a Boss. */
export async function setupState(): Promise<{ needed: boolean; row: InitialSetup }> {
  const row = await readRow();
  if (row.completed_at) return { needed: false, row };
  if ((await bossCount()) > 0) {
    await db().update("initial_setup", { id: 1, completed_at: null }, { completed_at: now(), code_hash: null, code_expires_at: null, updated_at: now() });
    return { needed: false, row: { ...row, completed_at: now() } };
  }
  return { needed: true, row };
}

/** For pages: true / false, or "error" when the database can't be reached or is outdated. */
export async function setupNeeded(): Promise<boolean | "error"> {
  await connection(); // depends on live data: never prerender a page that asks
  try {
    return (await setupState()).needed;
  } catch {
    return "error";
  }
}

const codeValid = (row: InitialSetup) => !!row.code_hash && (!row.code_expires_at || Date.parse(row.code_expires_at) > Date.now());

/**
 * Demo mode only: issues a setup code when none is valid and writes it to a
 * git-ignored file next to the demo database. In Supabase mode the code is
 * issued by the person running the infrastructure (`npm run setup:code`).
 */
export async function ensureDemoSetupCode() {
  if (!isDemoMode()) return null;
  const { needed, row } = await setupState();
  if (!needed) return null;
  if (codeValid(row) && fs.existsSync(DEMO_SETUP_CODE_FILE)) return DEMO_SETUP_CODE_FILE;
  const code = generateSetupCode();
  await db().update("initial_setup", { id: 1 }, {
    code_hash: hashSetupCode(code),
    code_expires_at: new Date(Date.now() + SETUP_CODE_TTL_DAYS * 86400_000).toISOString(),
    failed_attempts: 0,
    locked_until: null,
    updated_at: now(),
  });
  fs.writeFileSync(DEMO_SETUP_CODE_FILE, `${code}\n`, { mode: 0o600 });
  console.log(`[setup] Demo setup code written to ${DEMO_SETUP_CODE_FILE}`);
  return DEMO_SETUP_CODE_FILE;
}

async function recordFailure() {
  for (let i = 0; i < 3; i++) {
    const row = await readRow();
    const failed = row.failed_attempts + 1;
    const lock = failed >= MAX_FAILED;
    const won = await db().update("initial_setup", { id: 1, failed_attempts: row.failed_attempts }, {
      failed_attempts: lock ? 0 : failed,
      locked_until: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : row.locked_until,
      updated_at: now(),
    });
    if (won.length) return lock;
  }
  return false;
}

/** Checks the setup code. Every wrong code counts towards the lock. */
export async function verifySetupCode(code: string) {
  const { needed, row } = await setupState();
  if (!needed) throw new HttpError(410, "The initial setup is already complete. Sign in instead.", "SETUP_CLOSED");
  if (row.locked_until && Date.parse(row.locked_until) > Date.now()) {
    const mins = Math.ceil((Date.parse(row.locked_until) - Date.now()) / 60000);
    throw new HttpError(429, `Too many wrong setup codes. Try again in ${mins} min.`, "SETUP_LOCKED");
  }
  if (!codeValid(row)) throw new HttpError(403, "No valid setup code has been issued for this restaurant yet.", "NO_SETUP_CODE");
  const given = Buffer.from(hashSetupCode(code));
  const ok = isWellFormedSetupCode(code) && timingSafeEqual(given, Buffer.from(row.code_hash!));
  if (!ok) {
    const locked = await recordFailure();
    if (locked) throw new HttpError(429, `Too many wrong setup codes. Try again in ${LOCK_MINUTES} min.`, "SETUP_LOCKED");
    throw new HttpError(401, "That setup code is not correct.", "BAD_SETUP_CODE");
  }
  if (row.failed_attempts) await db().update("initial_setup", { id: 1 }, { failed_attempts: 0, updated_at: now() });
  return { ok: true };
}

// ───────────────────────────── Completing the setup ─────────────────────────

const bossSchema = z
  .object({
    full_name: z.string().trim().min(2, "Enter the full name").max(80),
    email: z.string().trim().toLowerCase().email("Enter a valid email").max(200),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, "Username: 3–32 letters, numbers, dots, dashes or underscores"),
    password: passwordSchema,
    password_confirm: z.string(),
    preferred_language: z.enum(["en", "es"]).default("en"),
  })
  .refine((b) => b.password === b.password_confirm, { message: "The two passwords don't match", path: ["password_confirm"] });

export const completeSchema = z
  .object({
    code: z.string().min(1).max(40),
    bosses: z.tuple([bossSchema, bossSchema]),
    starter_tables: z.number().int().min(0).max(60).default(6),
  })
  .superRefine((b, ctx) => {
    const [a, c] = b.bosses;
    if (a.email === c.email) ctx.addIssue({ code: "custom", message: "Each Boss needs a different email", path: ["bosses", 1, "email"] });
    if (a.username === c.username) ctx.addIssue({ code: "custom", message: "Each Boss needs a different username", path: ["bosses", 1, "username"] });
    if (a.password === c.password) ctx.addIssue({ code: "custom", message: "Each Boss needs a different password", path: ["bosses", 1, "password"] });
  });

async function claim(id: string) {
  const patch = { claimed_at: now(), claim_id: id, updated_at: now() };
  let won = await db().update("initial_setup", { id: 1, completed_at: null, claimed_at: null }, patch);
  // A claim left behind by a crashed request expires after CLAIM_TIMEOUT_MS.
  if (!won.length) won = await db().update("initial_setup", { id: 1, completed_at: null, claimed_at: { lt: new Date(Date.now() - CLAIM_TIMEOUT_MS).toISOString() } }, patch);
  return won.length > 0;
}

export async function completeSetup(body: z.infer<typeof completeSchema>) {
  await verifySetupCode(body.code);
  const claimId = randomUUID();
  if (!(await claim(claimId)))
    throw new HttpError(409, "The setup is being completed right now from another device. Wait a moment, then sign in.", "SETUP_IN_PROGRESS");

  const authIds: string[] = [];
  let employees: Employee[] = [];
  try {
    if ((await bossCount()) > 0) {
      await db().update("initial_setup", { id: 1 }, { completed_at: now(), code_hash: null, claimed_at: null, claim_id: null, updated_at: now() });
      throw new HttpError(410, "The initial setup is already complete. Sign in instead.", "SETUP_CLOSED");
    }
    const [a, b] = body.bosses;
    await assertUnique(a.email, a.username);
    await assertUnique(b.email, b.username);

    // The published menu and starter tables (Supabase only; only into empty tables).
    const seeded = isDemoMode() ? null : await seedRestaurantIfEmpty(supabaseAdmin(), { starterTables: body.starter_tables });

    if (!isDemoMode()) {
      for (const boss of body.bosses) {
        const { data, error } = await supabaseAdmin().auth.admin.createUser({
          email: boss.email,
          password: boss.password,
          email_confirm: true,
          user_metadata: { full_name: boss.full_name },
        });
        if (error || !data.user) throw new HttpError(400, error?.message ?? "Could not create the sign-in for " + boss.email);
        authIds.push(data.user.id);
      }
    }
    const createdAt = now();
    // One insert for both rows: they are stored together or not at all.
    employees = await db().insert(
      "employees",
      body.bosses.map((boss, i) => ({
        ...EMPLOYEE_ACCOUNT_DEFAULTS,
        auth_user_id: authIds[i] ?? null,
        full_name: boss.full_name,
        email: boss.email,
        username: boss.username,
        role: "ADMIN" as const,
        can_reassign: true,
        can_take_payments: true,
        can_manage_products: true,
        can_manage_promotions: true,
        preferred_language: boss.preferred_language,
        active: true,
        created_at: createdAt,
        password_changed_at: createdAt,
        primary_admin_slot: i + 1,
      })),
    );
    if (employees.length !== 2) throw new Error("Both Boss accounts must be created together");
    if (isDemoMode()) for (const [i, e] of employees.entries()) await setPassword(e, body.bosses[i].password);

    const closed = await db().update("initial_setup", { id: 1, claim_id: claimId }, {
      completed_at: now(),
      code_hash: null,
      code_expires_at: null,
      claimed_at: null,
      claim_id: null,
      failed_attempts: 0,
      locked_until: null,
      updated_at: now(),
    });
    if (!closed.length) throw new Error("The setup claim was lost; nothing was kept");

    for (const e of employees) await audit(e.id, null, "ACCOUNT_CREATED", { role: "ADMIN", via: "initial_setup", primary_admin_slot: e.primary_admin_slot });
    await audit(null, null, "INITIAL_SETUP_COMPLETED", { bosses: employees.map((e) => e.id) });
    if (isDemoMode()) fs.rmSync(DEMO_SETUP_CODE_FILE, { force: true });

    return {
      bosses: employees.map((e) => {
        const p = toPublic(e);
        return { full_name: p.full_name, email: p.email, username: p.username, role: p.role, primary_admin_slot: p.primary_admin_slot };
      }),
      seeded,
    };
  } catch (err) {
    // Roll back everything this request created, then release the claim.
    if (employees.length) await db().remove("employees", { id: { in: employees.map((e) => e.id) } }).catch(() => {});
    for (const id of authIds) await supabaseAdmin().auth.admin.deleteUser(id).catch(() => {});
    await db().update("initial_setup", { id: 1, claim_id: claimId }, { claimed_at: null, claim_id: null, updated_at: now() }).catch(() => {});
    throw err;
  }
}

// ───────────────────────────── Connection status ────────────────────────────

export type CheckState = "ok" | "missing" | "error";
export interface ConnectionStatus {
  mode: "demo" | "supabase";
  env: { url: boolean; publicKey: boolean; secretKey: boolean };
  database: CheckState;
  schema: CheckState;
  auth: CheckState;
  storage: CheckState;
  /** Short, non-secret explanation of the first problem found. */
  problem: string | null;
}

/**
 * Really talks to Supabase (no assumption from env alone). Returns only
 * booleans and short messages: never keys, never the URL.
 */
export async function connectionStatus(): Promise<ConnectionStatus> {
  const env = supabaseEnvPresence();
  if (isDemoMode())
    return { mode: "demo", env, database: "missing", schema: "missing", auth: "missing", storage: "missing", problem: null };
  const out: ConnectionStatus = { mode: "supabase", env, database: "error", schema: "error", auth: "error", storage: "error", problem: null };
  const sb = supabaseAdmin();
  try {
    const { error } = await sb.from("employees").select("id", { head: true, count: "exact" });
    if (error) throw new Error(error.message);
    out.database = "ok";
  } catch (e) {
    out.problem = `Database: ${(e as Error).message}`;
    return out;
  }
  try {
    await readRow();
    const { error } = await sb.from("employees").select("primary_admin_slot", { head: true });
    if (error) throw new Error(error.message);
    out.schema = "ok";
  } catch {
    out.problem = SCHEMA_HINT;
  }
  try {
    const { error } = await sb.auth.admin.listUsers({ page: 1, perPage: 1 });
    if (error) throw new Error(error.message);
    out.auth = "ok";
  } catch (e) {
    out.problem ??= `Authentication: ${(e as Error).message}`;
  }
  try {
    const { data, error } = await sb.storage.listBuckets();
    if (error) throw new Error(error.message);
    const ids = new Set((data ?? []).map((b) => b.id));
    const missing = ["product-images", "notification-sounds", "promotion-flyers"].filter((b) => !ids.has(b));
    if (missing.length) throw new Error(`missing bucket(s): ${missing.join(", ")}`);
    out.storage = "ok";
  } catch (e) {
    out.problem ??= `Storage: ${(e as Error).message}`;
  }
  return out;
}
