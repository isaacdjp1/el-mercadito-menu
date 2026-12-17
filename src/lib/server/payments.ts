import "server-only";
import { z } from "zod";
import { computeTotals, MAX_TIP_CENTS } from "@/lib/pricing";
import { previewSettlement } from "@/lib/settlement";
import type { StaffSession } from "@/lib/types";
import { db } from "./db";
import { HttpError } from "./http";

export const confirmPaymentSchema = z.object({
  /** What was actually received at the counter. */
  method: z.enum(["CASH", "CARD"]),
  /**
   * Optional, private, card only: a tip the customer added on the payment
   * terminal, recorded for reporting. Never added automatically.
   */
  tipCents: z.number().int().min(0).max(MAX_TIP_CENTS).optional().nullable(),
  note: z.string().trim().max(200).optional().nullable(),
  /** Cash handed over by the customer (to record change). Card: ignored, the exact amount is charged. */
  receivedCents: z.number().int().min(0).max(10_000_00).optional().nullable(),
});

/**
 * Records that money was actually received at the counter. Totals are
 * recomputed from the immutable subtotal/tax snapshot: CASH → nearest-5¢
 * rounding on the final amount, no tip; CARD → exact cents, plus a terminal
 * tip only if the cashier enters one. One payment per order, enforced
 * atomically by the database.
 */
export async function confirmPayment(staff: StaffSession, orderId: string, body: z.infer<typeof confirmPaymentSchema>) {
  const d = db();
  const order = (await d.select("orders", { id: orderId }))[0];
  if (!order) throw new HttpError(404, "Order not found");
  if (order.status === "CANCELLED") throw new HttpError(409, "This order was cancelled", "ORDER_CANCELLED");
  if (order.payment_status !== "PENDING")
    throw new HttpError(409, `Payment is already ${order.payment_status}`, "NOT_PENDING");
  if (body.method === "CASH" && (body.tipCents ?? 0) > 0)
    throw new HttpError(400, "Tips are only recorded on card payments", "CASH_TIP");

  const tip = body.method === "CARD" && body.tipCents ? { customCents: body.tipCents } : null;
  const totals = computeTotals(order.subtotal_cents, order.tax_rate_bps, body.method, tip);
  // Tax must not change at the counter: recompute from the frozen snapshot only.
  if (totals.taxCents !== order.tax_cents) totals.taxCents = order.tax_cents;
  const exact = order.subtotal_cents + order.tax_cents;
  const roundingCents = body.method === "CASH" ? totals.totalCents - exact : 0;
  const tipCents = body.method === "CARD" ? totals.tipCents : 0;
  const totalCents = exact + tipCents + roundingCents;
  // Cash: what was handed over (must cover the rounded total). Card: exact cents.
  const received = body.method === "CASH" ? (body.receivedCents ?? totalCents) : totalCents;
  if (received < totalCents) throw new HttpError(400, "The cash received is less than the amount due", "RECEIVED_TOO_LOW");
  try {
    const paid = await d.confirmPayment({
      orderId,
      method: body.method,
      tipCents,
      roundingCents,
      totalCents,
      employeeId: staff.id,
      note: body.note || null,
    });
    await d.update("payments", { order_id: orderId, kind: "PAYMENT" }, { received_cents: received });
    if (body.method === "CASH")
      await d.insert("order_activity", {
        order_id: orderId,
        ticket_id: null,
        item_id: null,
        employee_id: staff.id,
        action: "CASH_RECEIVED",
        from_status: null,
        to_status: null,
        details: `received ${received}¢ · change ${received - totalCents}¢`,
      });
    return paid;
  } catch (e) {
    if (e instanceof Error && /NOT_PENDING/.test(e.message))
      throw new HttpError(409, "Payment was already recorded for this order", "NOT_PENDING");
    throw e;
  }
}

export async function refundPayment(staff: StaffSession, orderId: string, reason: string | null) {
  if (staff.role !== "ADMIN") throw new HttpError(403, "Only an administrator can refund payments");
  try {
    const order = await db().refundPayment(orderId, staff.id, reason);
    // A refund resolves any open refund review of a cancelled paid order.
    if (order.refund_review) return (await db().update("orders", { id: orderId }, { refund_review: false }))[0] ?? order;
    return order;
  } catch (e) {
    if (e instanceof Error && /NOT_PAID/.test(e.message))
      throw new HttpError(409, "Only paid orders can be refunded", "NOT_PAID");
    throw e;
  }
}

// ───────────────────────────── Table settlement ─────────────────────────────

export const settleSchema = z
  .object({
    /** A fresh UUID per settlement attempt: retrying the same request never pays twice. */
    requestId: z.string().uuid(),
    orderIds: z.array(z.string().uuid()).min(1).max(30),
    method: z.enum(["CASH", "CARD"]),
    /** Cash handed over (must cover the rounded total). Card: ignored. */
    receivedCents: z.number().int().min(0).max(10_000_00).optional().nullable(),
    note: z.string().trim().max(200).optional().nullable(),
  })
  .strict();

/**
 * Several unpaid orders (usually one table's) paid together. Each order keeps
 * its own payment row; the database locks them, checks every one is still
 * unpaid, applies cash rounding once and records the allocation atomically.
 * Orders not in the list are never touched.
 */
export async function settleOrders(staff: StaffSession, body: z.infer<typeof settleSchema>) {
  const ids = [...new Set(body.orderIds)];
  const d = db();
  const orders = await d.select("orders", { id: { in: ids } });
  if (orders.length !== ids.length) throw new HttpError(404, "One of these orders no longer exists");
  const cancelled = orders.find((o) => o.status === "CANCELLED");
  if (cancelled) throw new HttpError(409, `Order #${cancelled.order_number} was cancelled`, "ORDER_CANCELLED");
  const preview = previewSettlement(orders, body.method);
  const received = body.method === "CASH" ? (body.receivedCents ?? preview.totalCents) : preview.totalCents;
  if (received < preview.totalCents) throw new HttpError(400, "The cash received is less than the amount due", "RECEIVED_TOO_LOW");
  try {
    const { settlement, duplicate } = await d.settleOrders({
      requestId: body.requestId,
      orderIds: ids,
      method: body.method,
      receivedCents: received,
      employeeId: staff.id,
      note: body.note || null,
    });
    return { settlement, duplicate, changeCents: settlement.received_cents - settlement.total_cents };
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    if (/NOT_PENDING/.test(m)) throw new HttpError(409, "One of these orders was already paid. Refresh and try again.", "NOT_PENDING");
    if (/RECEIVED_TOO_LOW/.test(m)) throw new HttpError(400, "The cash received is less than the amount due", "RECEIVED_TOO_LOW");
    if (/REQUEST_MISMATCH/.test(m)) throw new HttpError(409, "This settlement was already recorded with different orders", "REQUEST_MISMATCH");
    throw e;
  }
}
