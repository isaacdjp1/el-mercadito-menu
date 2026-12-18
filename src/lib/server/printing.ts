import "server-only";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import type { KitchenPrintPayload, Lang, PrintDevice, PrintJob, SelectedModifier, StaffSession, StationTicket } from "@/lib/types";
import { localized, pick } from "@/lib/localized";
import { ORDER_TYPE_LABEL } from "@/lib/order-type";
import { db } from "./db";
import { HttpError } from "./http";
import { audit } from "./audit";

/**
 * Automatic kitchen ticket printing.
 *
 *   El Mercadito (this server) ── HTTPS poll ──▶ Kitchen Print Agent (Windows PC) ──▶ receipt printer
 *
 * - A print job is created for every KITCHEN ticket, for every active paired
 *   kitchen printer with automatic printing on. Each job has a unique
 *   idempotency key (ticket + device), so it exists once however many times
 *   it is requested (order retries, realtime reconnects, agent restarts).
 * - Kitchen only, checked here and again by the database trigger: the job may
 *   only reference a KITCHEN ticket, go to a KITCHEN device, and contain
 *   KITCHEN items. Barista items, drinks, payments and contact details are
 *   never part of a print payload.
 * - The agent authenticates with a random device token (only its SHA-256 hash
 *   is stored). It claims jobs, prints, and reports success or failure;
 *   failures are retried with backoff, stale claims are recovered, and jobs
 *   left unprinted for 3 hours are marked failed (reprint from the admin).
 * - Printing never blocks an order: every call from the order path is
 *   best-effort and the digital kitchen board works the same without a printer.
 */

export const ONLINE_MS = 45_000;
const CLAIM_MS = 90_000;
const MAX_ATTEMPTS = 10;
const EXPIRE_MS = 3 * 3_600_000;
const PAIR_MS = 15 * 60_000;
const POLL_MS = 4_000;
const SWEEP_MS = 30_000;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const iso = () => new Date().toISOString();
const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");

function newPairingCode() {
  let c = "";
  for (let i = 0; i < 8; i++) c += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}

function isDuplicate(e: unknown) {
  return /duplicate key|unique constraint|23505/i.test(String((e as Error)?.message ?? e));
}

/** Toronto wall-clock time for the ticket ("12:45 PM"). */
export function localTime(at: string, lang: Lang = "en") {
  return new Intl.DateTimeFormat(lang === "es" ? "es-CA" : "en-CA", {
    timeZone: "America/Toronto",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(at));
}

/** One labelled line per choice group ("Eggs: Over Easy"), like the kitchen board. */
export function choiceLines(mods: SelectedModifier[], lang: Lang) {
  const groups = new Map<string, { label: string; values: string[] }>();
  for (const m of mods ?? []) {
    const key = m.group_id || m.group_name_en || "mods";
    const g = groups.get(key) ?? { label: pick(m.group_name_en, m.group_name_es, lang), values: [] };
    g.values.push(localized(m, lang));
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ label: g.label === "—" ? "" : g.label, value: g.values.join(", ") }));
}

// ───────────────────────────── Payload (kitchen items only) ─────────────────

export async function kitchenPayload(
  ticketId: string,
  kind: "ORIGINAL" | "REPRINT",
  lang: Lang,
  extra: { reprintOf?: string | null } = {},
): Promise<{ ticket: StationTicket; payload: KitchenPrintPayload }> {
  const d = db();
  const ticket = (await d.select("station_tickets", { id: ticketId }))[0];
  if (!ticket) throw new HttpError(404, "Ticket not found");
  if (ticket.station !== "KITCHEN") throw new HttpError(400, "Only kitchen tickets are printed", "KITCHEN_ONLY");
  const [order, items, tables] = await Promise.all([
    d.select("orders", { id: ticket.order_id }).then((r) => r[0]),
    d.select("order_items", { ticket_id: ticket.id, station: "KITCHEN" }, { order: [{ col: "created_at" }] }),
    d.select("dining_tables", {}),
  ]);
  if (!order) throw new HttpError(404, "Order not found");
  const table = tables.find((t) => t.id === order.table_id);
  const tableName = order.table_name || table?.name || "";
  const now = iso();
  const payload: KitchenPrintPayload = {
    version: 1,
    kind,
    restaurant: "EL MERCADITO",
    order_number: order.order_number,
    table: tableName,
    order_type: order.order_type ?? null,
    received_at: ticket.created_at,
    received_local: localTime(ticket.created_at, lang),
    printed_for: "KITCHEN",
    order_notes: order.notes ?? null,
    items: items
      // Belt and braces: the query already asks for kitchen items of this ticket.
      .filter((i) => i.station === "KITCHEN" && i.ticket_id === ticket.id && i.status !== "CANCELLED")
      .map((i) => ({
        station: "KITCHEN" as const,
        quantity: i.quantity,
        name: localized(i, lang),
        choices: choiceLines(i.modifiers, lang),
        extras: (i.extras ?? []).map((x) => `${x.quantity * i.quantity}× ${localized(x, lang)}`),
        notes: i.notes ?? null,
      })),
    ...(kind === "REPRINT" ? { reprint_of: extra.reprintOf ?? null, reprinted_local: localTime(now, lang) } : {}),
  };
  return { ticket, payload };
}

/** The ORDER TYPE line as printed, in the printer's language. */
export const orderTypeLine = (t: KitchenPrintPayload["order_type"], lang: Lang) => (t ? ORDER_TYPE_LABEL[lang][t].toUpperCase() : null);

// ───────────────────────────── Queue ────────────────────────────────────────

async function printers(onlyAuto: boolean, deviceId?: string) {
  const all = await db().select("print_devices", deviceId ? { id: deviceId } : { station: "KITCHEN", active: true });
  return all.filter((p) => p.station === "KITCHEN" && p.active && !!p.token_hash && !p.revoked_at && (!onlyAuto || p.auto_print));
}

/**
 * Queues one kitchen ticket. ORIGINAL: once per printer, ever (idempotent).
 * REPRINT: a new, clearly marked job every time it is asked for.
 */
export async function queueKitchenTicket(
  ticketId: string,
  opts: { kind: "ORIGINAL" | "REPRINT"; requestedBy?: string | null; deviceId?: string; onlySince?: (p: PrintDevice) => boolean },
) {
  const devices = (await printers(opts.kind === "ORIGINAL", opts.deviceId)).filter((p) => !opts.onlySince || opts.onlySince(p));
  const created: PrintJob[] = [];
  for (const p of devices) {
    const { ticket, payload } = await kitchenPayload(ticketId, opts.kind, p.language ?? "en");
    if (opts.kind === "ORIGINAL" && ["READY", "COMPLETED", "CANCELLED"].includes(ticket.status)) continue;
    const key = opts.kind === "ORIGINAL" ? `orig:${ticket.id}:${p.id}` : `reprint:${ticket.id}:${p.id}:${randomUUID()}`;
    if (opts.kind === "ORIGINAL" && (await db().select("print_jobs", { idempotency_key: key })).length) continue;
    try {
      const [job] = await db().insert("print_jobs", {
        device_id: p.id,
        ticket_id: ticket.id,
        order_id: ticket.order_id,
        kind: opts.kind,
        idempotency_key: key,
        status: "PENDING",
        payload,
        attempts: 0,
        next_attempt_at: iso(),
        requested_by: opts.requestedBy ?? null,
        updated_at: iso(),
      });
      created.push(job);
    } catch (e) {
      // Two requests raced for the same ticket: the unique key kept one.
      if (!isDuplicate(e)) throw e;
    }
  }
  return created;
}

/** Called after an order is placed. Never throws: printing must not block orders. */
export async function queueOrderForPrinting(orderId: string) {
  try {
    const tickets = await db().select("station_tickets", { order_id: orderId, station: "KITCHEN" });
    for (const t of tickets) await queueKitchenTicket(t.id, { kind: "ORIGINAL" });
  } catch (e) {
    // Before migration 14 the tables don't exist; the board works regardless.
    if (!/print_devices|print_jobs|does not exist|schema cache/i.test(String((e as Error)?.message))) console.error("[print] queue failed", e);
  }
}

// ───────────────────────────── Agent API ────────────────────────────────────

export function bearer(req: Request) {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(h.trim());
  return m ? m[1] : null;
}

export async function deviceFromRequest(req: Request) {
  const token = bearer(req);
  if (!token) throw new HttpError(401, "Missing device token", "NO_TOKEN");
  const p = (await db().select("print_devices", { token_hash: sha256(token) }))[0];
  if (!p || p.revoked_at || !p.token_hash) throw new HttpError(401, "This printer is not paired (or was removed). Pair it again from Admin → Devices & Printers.", "NOT_PAIRED");
  return p;
}

/** Best-effort brake on pairing-code guessing (codes also expire and are single use). */
const g = globalThis as typeof globalThis & { __emPairTries?: Map<string, { n: number; at: number }>; __emSweeps?: Map<string, number> };
function pairThrottle(ip: string) {
  g.__emPairTries ??= new Map();
  const now = Date.now();
  const e = g.__emPairTries.get(ip);
  if (!e || now - e.at > 15 * 60_000) g.__emPairTries.set(ip, { n: 1, at: now });
  else if (++e.n > 10) throw new HttpError(429, "Too many pairing attempts. Wait 15 minutes.", "PAIR_LOCKED");
}

export const agentInfoSchema = z
  .object({
    version: z.string().max(40).optional(),
    host: z.string().max(80).optional(),
    printers: z.array(z.string().max(120)).max(50).optional(),
  })
  .strip();

export const pairSchema = agentInfoSchema.extend({ code: z.string().min(8).max(20) });

/** Public config the agent needs (never hashes or ids of other devices). */
export function agentConfig(p: PrintDevice) {
  return {
    id: p.id,
    name: p.name,
    station: p.station,
    connection: p.connection,
    printer_name: p.printer_name,
    network_host: p.network_host,
    network_port: p.network_port,
    paper_width_mm: p.paper_width_mm,
    encoding: p.encoding,
    language: p.language ?? "en",
    auto_print: p.auto_print,
    active: p.active,
  };
}

export async function pairDevice(body: z.infer<typeof pairSchema>, ip: string) {
  pairThrottle(ip);
  const hash = sha256(normCode(body.code));
  const d = db();
  const p = (await d.select("print_devices", { pairing_code_hash: hash }))[0];
  if (!p || p.revoked_at || !p.pairing_expires_at || Date.parse(p.pairing_expires_at) < Date.now())
    throw new HttpError(400, "This pairing code is wrong or has expired. Create a new one in Admin → Devices & Printers.", "BAD_CODE");
  const token = randomBytes(32).toString("base64url");
  const won = await d.update(
    "print_devices",
    { id: p.id, pairing_code_hash: hash },
    {
      token_hash: sha256(token),
      pairing_code_hash: null,
      pairing_expires_at: null,
      paired_at: iso(),
      last_seen_at: iso(),
      agent_version: body.version ?? null,
      agent_host: body.host ?? null,
      ...(body.printers ? { available_printers: body.printers } : {}),
    },
  );
  if (!won.length) throw new HttpError(400, "This pairing code was just used.", "BAD_CODE");
  await audit(null, null, "PRINTER_PAIRED", { device: p.name, device_id: p.id, host: body.host ?? null });
  return { token, device: agentConfig(won[0]) };
}

async function sweep(p: PrintDevice) {
  g.__emSweeps ??= new Map();
  const last = g.__emSweeps.get(p.id) ?? 0;
  if (Date.now() - last < SWEEP_MS) return;
  g.__emSweeps.set(p.id, Date.now());
  const d = db();
  // Jobs nobody printed for 3 hours are not printed hours late: they fail visibly.
  const stale = await d.select("print_jobs", { device_id: p.id, status: "PENDING", created_at: { lt: new Date(Date.now() - EXPIRE_MS).toISOString() } });
  for (const j of stale)
    if (j.kind !== "TEST")
      await d.update("print_jobs", { id: j.id, status: "PENDING" }, { status: "FAILED", last_error: "Expired: not printed within 3 hours (reprint it if still needed)", updated_at: iso() });
  // Recovery: a kitchen ticket created while this server could not queue it.
  if (!p.auto_print || !p.paired_at) return;
  const since = new Date(Math.max(Date.parse(p.paired_at), Date.now() - EXPIRE_MS)).toISOString();
  const open = await d.select("station_tickets", { station: "KITCHEN", status: { in: ["NEW", "ACCEPTED", "PREPARING"] }, created_at: { gte: since } });
  for (const t of open) await queueKitchenTicket(t.id, { kind: "ORIGINAL", deviceId: p.id });
}

export async function agentPoll(p: PrintDevice, info: z.infer<typeof agentInfoSchema>) {
  const d = db();
  const now = iso();
  const [fresh] = await d.update(
    "print_devices",
    { id: p.id },
    {
      last_seen_at: now,
      ...(info.version ? { agent_version: info.version } : {}),
      ...(info.host ? { agent_host: info.host } : {}),
      ...(info.printers ? { available_printers: info.printers } : {}),
    },
  );
  const dev = fresh ?? p;
  if (!dev.active) return { device: agentConfig(dev), jobs: [], poll_ms: POLL_MS * 3 };
  await sweep(dev);
  // A claim the agent never reported (crash, restart, network) goes back to the queue.
  const expired = await d.select("print_jobs", { device_id: dev.id, status: "PRINTING", claim_expires_at: { lt: now } });
  for (const j of expired) await d.update("print_jobs", { id: j.id, status: "PRINTING", claim_expires_at: j.claim_expires_at }, { status: "PENDING", updated_at: now });
  const due = (await d.select("print_jobs", { device_id: dev.id, status: "PENDING" }, { order: [{ col: "created_at" }], limit: 20 }))
    .filter((j) => Date.parse(j.next_attempt_at) <= Date.now())
    .slice(0, 5);
  const jobs = [];
  for (const j of due) {
    const [won] = await d.update(
      "print_jobs",
      { id: j.id, status: "PENDING", attempts: j.attempts },
      { status: "PRINTING", claimed_at: now, claim_expires_at: new Date(Date.now() + CLAIM_MS).toISOString(), attempts: j.attempts + 1, updated_at: now },
    );
    if (won) jobs.push({ id: won.id, kind: won.kind, attempt: won.attempts, payload: won.payload });
  }
  return { device: agentConfig(dev), jobs, poll_ms: POLL_MS };
}

export const reportSchema = z.object({ ok: z.boolean(), error: z.string().max(500).optional().nullable() }).strict();

export async function agentReport(p: PrintDevice, jobId: string, body: z.infer<typeof reportSchema>) {
  const d = db();
  const j = (await d.select("print_jobs", { id: jobId }))[0];
  if (!j || j.device_id !== p.id) throw new HttpError(404, "Job not found");
  const now = iso();
  if (body.ok) {
    if (j.status === "PRINTED") return { status: "PRINTED", duplicate: true };
    if (j.status === "CANCELLED") return { status: "CANCELLED" };
    await d.update("print_jobs", { id: j.id, status: j.status }, { status: "PRINTED", printed_at: now, last_error: null, updated_at: now });
    await d.update("print_devices", { id: p.id }, { last_print_at: now, last_error: null });
    return { status: "PRINTED" };
  }
  const error = (body.error || "Printer error").slice(0, 300);
  if (j.status === "PRINTED" || j.status === "CANCELLED") return { status: j.status };
  const final = j.attempts >= MAX_ATTEMPTS;
  const backoff = Math.min(5_000 * 2 ** Math.max(0, j.attempts - 1), 300_000);
  await d.update(
    "print_jobs",
    { id: j.id, status: j.status },
    final
      ? { status: "FAILED", last_error: error, updated_at: now }
      : { status: "PENDING", last_error: error, next_attempt_at: new Date(Date.now() + backoff).toISOString(), updated_at: now },
  );
  await d.update("print_devices", { id: p.id }, { last_error: error });
  if (final && j.order_id)
    await d.insert("order_activity", {
      order_id: j.order_id,
      ticket_id: j.ticket_id,
      item_id: null,
      employee_id: null,
      action: "PRINT_FAILED",
      from_status: null,
      to_status: null,
      details: `${p.name}: ${error}`,
    });
  return { status: final ? "FAILED" : "PENDING", retry_in_ms: final ? null : backoff };
}

// ───────────────────────────── Admin & kitchen ──────────────────────────────

function requireBoss(staff: StaffSession) {
  if (staff.role !== "ADMIN") throw new HttpError(403, "Only the Boss can manage printers");
}

const publicDevice = (p: PrintDevice) => {
  const { token_hash, pairing_code_hash, ...rest } = p;
  return {
    ...rest,
    paired: !!token_hash,
    pairing_open: !!pairing_code_hash && !!p.pairing_expires_at && Date.parse(p.pairing_expires_at) > Date.now(),
    online: !!token_hash && !!p.last_seen_at && Date.now() - Date.parse(p.last_seen_at) < ONLINE_MS,
  };
};

export async function listPrinters() {
  const d = db();
  const devices = (await d.select("print_devices", {}, { order: [{ col: "created_at" }] })).filter((p) => !p.revoked_at);
  const since = new Date(Date.now() - 7 * 24 * 3_600_000).toISOString();
  const jobs = await d.select("print_jobs", { created_at: { gte: since } }, { order: [{ col: "created_at", asc: false }], limit: 500 });
  return {
    devices: devices.map((p) => {
      const mine = jobs.filter((j) => j.device_id === p.id);
      return {
        ...publicDevice(p),
        pending: mine.filter((j) => j.status === "PENDING" || j.status === "PRINTING").length,
        failed: mine.filter((j) => j.status === "FAILED").length,
      };
    }),
    jobs: jobs.slice(0, 60).map((j) => ({
      id: j.id,
      device_id: j.device_id,
      ticket_id: j.ticket_id,
      kind: j.kind,
      status: j.status,
      attempts: j.attempts,
      last_error: j.last_error,
      created_at: j.created_at,
      printed_at: j.printed_at,
      order_number: j.payload?.order_number ?? null,
      table: j.payload?.table ?? null,
    })),
  };
}

/** What the kitchen board shows: is the printer there? No secrets. */
export async function kitchenPrinterStatus() {
  try {
    const { devices } = await listPrinters();
    return devices.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, online: p.online, paired: p.paired, auto_print: p.auto_print, pending: p.pending, failed: p.failed, last_print_at: p.last_print_at }));
  } catch {
    return [];
  }
}

export const createPrinterSchema = z.object({ name: z.string().trim().min(1).max(60) }).strict();

export async function createPrinter(staff: StaffSession, body: z.infer<typeof createPrinterSchema>) {
  requireBoss(staff);
  const code = newPairingCode();
  const [p] = await db().insert("print_devices", {
    name: body.name,
    station: "KITCHEN",
    connection: "WINDOWS",
    paper_width_mm: 80,
    encoding: "PC850",
    language: staff.preferred_language === "es" ? "es" : "en",
    auto_print: true,
    active: true,
    available_printers: [],
    pairing_code_hash: sha256(normCode(code)),
    pairing_expires_at: new Date(Date.now() + PAIR_MS).toISOString(),
    created_by: staff.id,
  });
  await audit(null, staff.id, "PRINTER_CREATED", { device: p.name, device_id: p.id });
  return { device: publicDevice(p), pairing_code: code, expires_at: p.pairing_expires_at };
}

export const updatePrinterSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    connection: z.enum(["WINDOWS", "NETWORK", "TEXT"]).optional(),
    printer_name: z.string().trim().max(120).nullable().optional(),
    printer_model: z.string().trim().max(120).nullable().optional(),
    network_host: z
      .string()
      .trim()
      .max(120)
      .regex(/^[A-Za-z0-9.-]*$/, "Use an IP address or host name")
      .nullable()
      .optional(),
    network_port: z.number().int().min(1).max(65535).nullable().optional(),
    paper_width_mm: z.union([z.literal(58), z.literal(80)]).optional(),
    encoding: z.enum(["PC850", "ASCII"]).optional(),
    language: z.enum(["en", "es"]).optional(),
    auto_print: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .strict();

async function loadDevice(id: string) {
  const p = (await db().select("print_devices", { id }))[0];
  if (!p || p.revoked_at) throw new HttpError(404, "Printer not found");
  return p;
}

export async function updatePrinter(staff: StaffSession, id: string, body: z.infer<typeof updatePrinterSchema>) {
  requireBoss(staff);
  const p = await loadDevice(id);
  const patch = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, v === "" ? null : v])) as Partial<PrintDevice>;
  const [u] = await db().update("print_devices", { id: p.id }, patch);
  await audit(null, staff.id, "PRINTER_UPDATED", { device: u.name, device_id: p.id, changes: Object.keys(body) });
  return publicDevice(u);
}

export async function printerAction(staff: StaffSession, id: string, action: "pairing_code" | "revoke" | "test") {
  requireBoss(staff);
  const d = db();
  const p = await loadDevice(id);
  if (action === "pairing_code") {
    const code = newPairingCode();
    // The current agent keeps working until the new code is used on the other PC.
    await d.update("print_devices", { id: p.id }, { pairing_code_hash: sha256(normCode(code)), pairing_expires_at: new Date(Date.now() + PAIR_MS).toISOString() });
    await audit(null, staff.id, "PRINTER_PAIRING_CODE", { device: p.name, device_id: p.id });
    return { pairing_code: code, expires_at: new Date(Date.now() + PAIR_MS).toISOString() };
  }
  if (action === "revoke") {
    await d.update("print_devices", { id: p.id }, { token_hash: null, pairing_code_hash: null, pairing_expires_at: null, active: false, revoked_at: iso() });
    for (const j of await d.select("print_jobs", { device_id: p.id, status: { in: ["PENDING", "PRINTING"] } }))
      await d.update("print_jobs", { id: j.id }, { status: "CANCELLED", last_error: "Printer removed", updated_at: iso() });
    await audit(null, staff.id, "PRINTER_REMOVED", { device: p.name, device_id: p.id });
    return { ok: true };
  }
  if (!p.token_hash) throw new HttpError(409, "Pair this printer first", "NOT_PAIRED");
  const lang = p.language ?? "en";
  const now = iso();
  const payload: KitchenPrintPayload = {
    version: 1,
    kind: "TEST",
    restaurant: "EL MERCADITO",
    order_number: null,
    table: null,
    order_type: null,
    received_at: now,
    received_local: localTime(now, lang),
    printed_for: "KITCHEN",
    order_notes: null,
    items: [
      { station: "KITCHEN", quantity: 1, name: lang === "es" ? "Prueba de impresora" : "Printer test", choices: [{ label: lang === "es" ? "Papel" : "Paper", value: `${p.paper_width_mm} mm` }, { label: "ÁÉÍÓÚ Ñ ¿¡", value: lang === "es" ? "acentos" : "accents" }], extras: [], notes: null },
    ],
  };
  const [job] = await d.insert("print_jobs", {
    device_id: p.id,
    ticket_id: null,
    order_id: null,
    kind: "TEST",
    idempotency_key: `test:${p.id}:${randomUUID()}`,
    status: "PENDING",
    payload,
    attempts: 0,
    next_attempt_at: now,
    requested_by: staff.id,
    updated_at: now,
  });
  await audit(null, staff.id, "PRINTER_TEST", { device: p.name, device_id: p.id });
  return { job_id: job.id };
}

export async function jobAction(staff: StaffSession, jobId: string, action: "retry" | "cancel") {
  requireBoss(staff);
  const d = db();
  const j = (await d.select("print_jobs", { id: jobId }))[0];
  if (!j) throw new HttpError(404, "Print job not found");
  const now = iso();
  if (action === "retry") {
    if (j.status !== "FAILED" && j.status !== "CANCELLED") throw new HttpError(409, "Only failed jobs can be retried", "NOT_FAILED");
    await d.update("print_jobs", { id: j.id, status: j.status }, { status: "PENDING", attempts: 0, next_attempt_at: now, last_error: null, updated_at: now });
  } else {
    if (j.status !== "PENDING" && j.status !== "FAILED") throw new HttpError(409, "Only waiting or failed jobs can be cancelled", "NOT_PENDING");
    await d.update("print_jobs", { id: j.id, status: j.status }, { status: "CANCELLED", updated_at: now });
  }
  await audit(null, staff.id, action === "retry" ? "PRINT_JOB_RETRY" : "PRINT_JOB_CANCELLED", { job_id: j.id, order_number: j.payload?.order_number ?? null });
  return { ok: true };
}

/** Boss (Admin) or the kitchen itself; marked REPRINT on paper and in history. */
export async function reprintTicket(staff: StaffSession, ticketId: string) {
  if (staff.role !== "ADMIN" && staff.role !== "KITCHEN") throw new HttpError(403, "Only the kitchen or the Boss can reprint kitchen tickets");
  const t = (await db().select("station_tickets", { id: ticketId }))[0];
  if (!t) throw new HttpError(404, "Ticket not found");
  if (t.station !== "KITCHEN") throw new HttpError(400, "Only kitchen tickets are printed", "KITCHEN_ONLY");
  const jobs = await queueKitchenTicket(t.id, { kind: "REPRINT", requestedBy: staff.id });
  if (!jobs.length) throw new HttpError(409, "No kitchen printer is paired and active", "NO_PRINTER");
  await db().insert("order_activity", {
    order_id: t.order_id,
    ticket_id: t.id,
    item_id: null,
    employee_id: staff.id,
    action: "TICKET_REPRINTED",
    from_status: null,
    to_status: null,
    details: `${jobs.length} printer(s)`,
  });
  await audit(null, staff.id, "TICKET_REPRINTED", { order_number: t.order_number, ticket_id: t.id });
  return { jobs: jobs.length };
}
