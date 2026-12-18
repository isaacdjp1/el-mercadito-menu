import "server-only";
import { z } from "zod";
import type { Order, StaffSession, Status } from "@/lib/types";
import { businessDate } from "@/lib/business-date";
import { db } from "./db";
import { HttpError } from "./http";
import { getSettings, PREP_MAX, PREP_MIN, PREP_STEP, validPrepMinutes } from "./settings";
import { allowedEndpoint, notifyOrder, sendOrderPush } from "./push";
import { notifyStaff } from "./staff-push";

/**
 * Counter workflow for whole orders (all stations):
 *   accept  — Barista / Boss confirm the order; starts the preparation estimate
 *   cancel  — Barista / Boss, with a reason; never deletes anything
 *   estimate— any station working the order adjusts the estimate in 5-minute steps
 * Station tickets keep their own independent accept/start/ready workflow.
 * Every change is a conditional update (one winner) and is written to order_activity.
 */

const OPEN: Status[] = ["NEW", "ACCEPTED", "PREPARING", "READY"];

async function loadOrder(id: string) {
  const o = (await db().select("orders", { id }))[0];
  if (!o) throw new HttpError(404, "Order not found");
  return o;
}

async function nameOf(id: string | null | undefined) {
  if (!id) return "another employee";
  return (await db().select("employees", { id }))[0]?.full_name ?? "another employee";
}

async function log(a: { order_id: string; employee_id: string | null; action: string; from_status?: Status | null; to_status?: Status | null; details?: string | null }) {
  await db().insert("order_activity", { ticket_id: null, item_id: null, from_status: null, to_status: null, details: null, ...a });
}

function counterRole(staff: StaffSession) {
  if (staff.role !== "ADMIN" && staff.role !== "BARISTA")
    throw new HttpError(403, "Only the Barista counter or the Boss can do this", "COUNTER_ONLY");
}

// ───────────────────────────── Accept ───────────────────────────────────────

export async function acceptOrder(staff: StaffSession, orderId: string) {
  counterRole(staff);
  const d = db();
  const o = await loadOrder(orderId);
  if (o.status === "CANCELLED") throw new HttpError(409, "This order was cancelled", "ORDER_CANCELLED");
  if (o.accepted_at) throw new HttpError(409, `Already accepted by ${await nameOf(o.accepted_by)}`, "ALREADY_ACCEPTED");
  const { default_prep_minutes } = await getSettings();
  const now = new Date().toISOString();
  const won = await d.update(
    "orders",
    { id: o.id, accepted_at: null, status: { in: OPEN } },
    {
      accepted_at: now,
      accepted_by: staff.id,
      prep_minutes: o.prep_minutes ?? default_prep_minutes,
      prep_started_at: o.prep_started_at ?? now,
      ...(o.status === "NEW" ? { status: "ACCEPTED" as const } : {}),
    },
  );
  if (!won.length) {
    const again = await loadOrder(orderId);
    throw new HttpError(409, again.status === "CANCELLED" ? "This order was cancelled" : `Already accepted by ${await nameOf(again.accepted_by)}`, "ALREADY_ACCEPTED");
  }
  await log({
    order_id: o.id,
    employee_id: staff.id,
    action: "ORDER_ACCEPTED",
    from_status: o.status,
    to_status: won[0].status,
    details: `estimate ${won[0].prep_minutes} min`,
  });
  notifyOrder(o.id, "accepted");
  return won[0];
}

// ───────────────────────────── Cancel ───────────────────────────────────────

export const cancelSchema = z.object({ reason: z.string().trim().min(3, "Give a reason (at least 3 characters)").max(300) });

export async function cancelOrderWithReason(staff: StaffSession, orderId: string, reasonRaw: string) {
  counterRole(staff);
  const { reason } = cancelSchema.parse({ reason: reasonRaw });
  const d = db();
  const o = await loadOrder(orderId);
  if (o.status === "CANCELLED") throw new HttpError(409, "This order is already cancelled", "ALREADY_CANCELLED");
  if (o.status === "COMPLETED") throw new HttpError(409, "This order is already completed", "ALREADY_COMPLETED");
  if (staff.role !== "ADMIN") {
    // Kitchen keeps its own workflow. Its tickets arrive already received (no
    // Accept / Start buttons), so the Barista can still cancel until the
    // kitchen marks the food READY; after that it needs the Boss. The kitchen
    // board announces the cancellation.
    const kitchen = await d.select("station_tickets", { order_id: o.id, station: "KITCHEN" });
    if (kitchen.some((t) => ["PREPARING", "READY", "COMPLETED"].includes(t.status)))
      throw new HttpError(409, "The kitchen has already prepared this order. Ask the Boss to cancel it.", "KITCHEN_STARTED");
  }
  const paid = o.payment_status === "PAID";
  const now = new Date().toISOString();
  // Conditional on status AND payment status: a payment confirmed in the
  // meantime is never overwritten.
  const won = await d.update(
    "orders",
    { id: o.id, status: o.status, payment_status: o.payment_status },
    {
      status: "CANCELLED",
      cancelled_at: now,
      cancelled_by: staff.id,
      cancel_reason: reason,
      ...(o.payment_status === "PENDING" ? { payment_status: "CANCELLED" as const } : {}),
      ...(paid ? { refund_review: true } : {}),
    },
  );
  if (!won.length) throw new HttpError(409, "This order just changed. Check it again.", "ORDER_CHANGED");
  const affected = await d.update("station_tickets", { order_id: o.id, status: { in: OPEN } }, { status: "CANCELLED" });
  await d.update("order_items", { order_id: o.id, status: { in: OPEN } }, { status: "CANCELLED" });
  // The other station hears about it on its devices (whoever cancelled already knows).
  for (const station of new Set(affected.map((t) => t.station)))
    if (station !== staff.role) notifyStaff({ station }, { kind: "cancelled", station, order: o.order_number, table: o.table_name });
  await log({ order_id: o.id, employee_id: staff.id, action: "ORDER_CANCELLED", from_status: o.status, to_status: "CANCELLED", details: reason });
  if (paid)
    await log({
      order_id: o.id,
      employee_id: staff.id,
      action: "REFUND_REVIEW_REQUIRED",
      details: `${o.paid_method ?? "?"} ${o.total_cents}¢ collected — the Boss must review a refund (nothing was refunded)`,
    });
  notifyOrder(o.id, "cancelled");
  return won[0];
}

/** Boss closes a refund review without refunding (e.g. the customer took the items after all). */
export async function closeRefundReview(staff: StaffSession, orderId: string, note: string) {
  if (staff.role !== "ADMIN") throw new HttpError(403, "Only the Boss can close a refund review");
  const won = await db().update("orders", { id: orderId, refund_review: true }, { refund_review: false });
  if (!won.length) throw new HttpError(409, "This order has no open refund review", "NO_REVIEW");
  await log({ order_id: orderId, employee_id: staff.id, action: "REFUND_REVIEW_CLOSED", details: note });
  return won[0];
}

// ───────────────────────────── Preparation estimate ─────────────────────────

export const estimateSchema = z.object({
  minutes: z.number().int().min(PREP_MIN).max(PREP_MAX).refine((m) => m % PREP_STEP === 0, "Use 5-minute steps"),
  /** The value the employee was looking at, so two people can't silently overwrite each other. */
  expected: z.number().int().nullable().optional(),
});

export async function setPrepEstimate(staff: StaffSession, orderId: string, body: z.infer<typeof estimateSchema>) {
  const d = db();
  const o = await loadOrder(orderId);
  if (staff.role === "KITCHEN") {
    const k = await d.select("station_tickets", { order_id: o.id, station: "KITCHEN" });
    if (!k.length) throw new HttpError(403, "This order has nothing for the kitchen", "NOT_YOUR_ORDER");
  } else if (staff.role !== "ADMIN" && staff.role !== "BARISTA") throw new HttpError(403, "Not allowed");
  if (!validPrepMinutes(body.minutes)) throw new HttpError(400, "Use 5-minute steps between 5 and 240", "BAD_ESTIMATE");
  if (!o.accepted_at) throw new HttpError(409, "Accept the order first", "NOT_ACCEPTED");
  if (o.status !== "ACCEPTED" && o.status !== "PREPARING")
    throw new HttpError(409, o.status === "CANCELLED" ? "This order was cancelled" : "This order is already ready", "NOT_IN_PREPARATION");
  const current = o.prep_minutes ?? null;
  if (body.expected !== undefined && body.expected !== current)
    throw new HttpError(409, `The estimate was just changed to ${current} min by someone else`, "ESTIMATE_CHANGED");
  if (body.minutes === current) return o;
  const now = new Date().toISOString();
  const won = await d.update(
    "orders",
    { id: o.id, prep_minutes: current, status: { in: ["ACCEPTED", "PREPARING"] } },
    { prep_minutes: body.minutes, prep_started_at: o.prep_started_at ?? now, prep_updated_at: now, prep_updated_by: staff.id },
  );
  if (!won.length) throw new HttpError(409, "The estimate was just changed by someone else", "ESTIMATE_CHANGED");
  await log({ order_id: o.id, employee_id: staff.id, action: "PREP_ESTIMATE_CHANGED", details: `${current ?? "—"} → ${body.minutes} min` });
  notifyOrder(o.id, "estimate");
  return won[0];
}

// ───────────────────────────── Counter view ─────────────────────────────────

/**
 * Every open order, grouped by table on the client: each order keeps its own
 * id, items, totals, payment and status. Also unpaid orders from the last 12 h
 * and paid orders cancelled for refund review, so nothing falls off the counter.
 */
export async function counterBoard() {
  const d = db();
  const since = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
  const [open, unpaid, review, tables, employees] = await Promise.all([
    d.select("orders", { status: { in: OPEN } }, { order: [{ col: "created_at" }] }),
    d.select("orders", { status: "COMPLETED", payment_status: "PENDING", created_at: { gte: since } }, { order: [{ col: "created_at" }] }),
    d.select("orders", { refund_review: true }, { order: [{ col: "created_at" }] }),
    d.select("dining_tables", {}),
    d.select("employees", {}),
  ]);
  const seen = new Set<string>();
  const orders = [...open, ...unpaid, ...review].filter((o) => !seen.has(o.id) && !!seen.add(o.id));
  const ids = orders.map((o) => o.id);
  const [items, tickets] = ids.length
    ? await Promise.all([d.select("order_items", { order_id: { in: ids } }), d.select("station_tickets", { order_id: { in: ids } })])
    : [[], []];
  const strip = (o: Order) => {
    // Internal-only fields stay on the server.
    const { public_token: _t, client_request_id: _c, ...rest } = o;
    void _t;
    void _c;
    return rest;
  };
  return {
    orders: orders.map((o) => ({
      ...strip(o),
      table_number: tables.find((t) => t.id === o.table_id)?.number ?? null,
      items: items
        .filter((i) => i.order_id === o.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((i) => ({ id: i.id, name_en: i.name_en, name_es: i.name_es, quantity: i.quantity, station: i.station, status: i.status, line_total_cents: i.line_total_cents, extras: i.extras ?? [], modifiers: i.modifiers })),
      tickets: tickets.filter((t) => t.order_id === o.id).map((t) => ({ id: t.id, station: t.station, status: t.status, assigned_employee_id: t.assigned_employee_id })),
    })),
    employees: employees.map((e) => ({ id: e.id, full_name: e.full_name })),
  };
}
export type CounterOrder = Awaited<ReturnType<typeof counterBoard>>["orders"][number];

// ───────────────────────────── Customer push subscriptions ──────────────────

export const subscribeSchema = z
  .object({
    token: z.string().min(10).max(100),
    endpoint: z.string().url().max(2048),
    keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
    lang: z.enum(["en", "es"]).default("en"),
  })
  .strict();
const MAX_SUBS_PER_ORDER = 5;

async function customerOrder(id: string, token: string) {
  const o = (await db().select("orders", { id }))[0];
  if (!o || o.public_token !== token) throw new HttpError(404, "Order not found");
  return o;
}

export async function subscribeOrderPush(orderId: string, body: z.infer<typeof subscribeSchema>) {
  const o = await customerOrder(orderId, body.token);
  if (!allowedEndpoint(body.endpoint)) throw new HttpError(400, "This browser's push service isn't supported", "BAD_ENDPOINT");
  if (o.status === "CANCELLED" || o.status === "COMPLETED") throw new HttpError(409, "This order is closed", "ORDER_CLOSED");
  const d = db();
  const existing = await d.select("push_subscriptions", { order_id: o.id });
  const same = existing.find((s) => s.endpoint === body.endpoint);
  if (same) {
    await d.update("push_subscriptions", { id: same.id }, { p256dh: body.keys.p256dh, auth: body.keys.auth, lang: body.lang, failures: 0 });
  } else {
    if (existing.length >= MAX_SUBS_PER_ORDER) throw new HttpError(429, "Too many devices for this order", "TOO_MANY_SUBSCRIPTIONS");
    try {
      await d.insert("push_subscriptions", { order_id: o.id, endpoint: body.endpoint, p256dh: body.keys.p256dh, auth: body.keys.auth, lang: body.lang, last_sent_at: null, failures: 0 });
    } catch {
      // Same endpoint subscribed twice at once (unique index): already there.
    }
  }
  // Confirms the subscription works ("order received, notifications on").
  const delivered = await sendOrderPush(o.id, "subscribed", body.endpoint);
  return { subscribed: true, delivered: delivered > 0 };
}

export async function unsubscribeOrderPush(orderId: string, token: string, endpoint: string) {
  const o = await customerOrder(orderId, token);
  await db().remove("push_subscriptions", { order_id: o.id, endpoint });
  return { subscribed: false };
}

// ───────────────────────────── Recent orders by table ───────────────────────

/**
 * Barista "Recent orders" / Boss table balances: today's orders (Toronto
 * business day) plus anything still unpaid from the last 24 h, each with its
 * own payment records. The screen groups them by table without merging them.
 */
export async function recentBoard(opts: { date?: string } = {}) {
  const d = db();
  const today = businessDate();
  const day = opts.date ?? today;
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const [ofDay, unpaid, tables, employees] = await Promise.all([
    d.select("orders", { business_date: day }, { order: [{ col: "created_at", asc: false }], limit: 1000 }),
    day === today ? d.select("orders", { payment_status: "PENDING", created_at: { gte: since } }, { limit: 500 }) : Promise.resolve([] as Order[]),
    d.select("dining_tables", {}),
    d.select("employees", {}),
  ]);
  const seen = new Set<string>();
  const orders = [...ofDay, ...unpaid.filter((o) => o.status !== "CANCELLED")].filter((o) => !seen.has(o.id) && !!seen.add(o.id));
  const ids = orders.map((o) => o.id);
  const [items, payments] = ids.length
    ? await Promise.all([d.select("order_items", { order_id: { in: ids } }), d.select("payments", { order_id: { in: ids } })])
    : [[], []];
  const who = (id: string | null) => employees.find((e) => e.id === id)?.full_name ?? null;
  return {
    businessDate: day,
    today,
    orders: orders
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((o) => ({
        id: o.id,
        order_number: o.order_number,
        business_date: o.business_date,
        created_at: o.created_at,
        table_id: o.table_id,
        table_name: o.table_name,
        table_number: tables.find((t) => t.id === o.table_id)?.number ?? null,
        order_type: o.order_type ?? null,
        customer_name: o.customer_name,
        status: o.status,
        payment_status: o.payment_status,
        payment_method_selected: o.payment_method_selected,
        subtotal_cents: o.subtotal_cents,
        tax_cents: o.tax_cents,
        total_cents: o.total_cents,
        tax_rate_bps: o.tax_rate_bps,
        tax_waived_cents: o.tax_waived_cents ?? 0,
        paid_amount_cents: o.paid_amount_cents,
        paid_method: o.paid_method,
        paid_at: o.paid_at,
        items: items
          .filter((i) => i.order_id === o.id)
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
          .map((i) => ({ id: i.id, product_id: i.product_id, extra_id: i.extra_id ?? null, name_en: i.name_en, name_es: i.name_es, quantity: i.quantity, status: i.status, station: i.station, modifiers: i.modifiers, extras: i.extras ?? [], line_total_cents: i.line_total_cents })),
        payments: payments
          .filter((p) => p.order_id === o.id)
          .map((p) => ({ id: p.id, kind: p.kind, method: p.method, amount_cents: p.amount_cents, rounding_cents: p.rounding_cents, tip_cents: p.tip_cents, received_cents: p.received_cents ?? null, settlement_id: p.settlement_id ?? null, tax_applied: p.tax_applied !== false, tax_waived_cents: p.tax_waived_cents ?? 0, recorded_by: who(p.recorded_by), created_at: p.created_at })),
      })),
  };
}
export type RecentOrder = Awaited<ReturnType<typeof recentBoard>>["orders"][number];
