import "server-only";
import { z } from "zod";
import { computeTotals, MAX_TIP_CENTS } from "@/lib/pricing";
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
  try {
    return await d.confirmPayment({
      orderId,
      method: body.method,
      tipCents,
      roundingCents,
      totalCents: exact + tipCents + roundingCents,
      employeeId: staff.id,
      note: body.note || null,
    });
  } catch (e) {
    if (e instanceof Error && /NOT_PENDING/.test(e.message))
      throw new HttpError(409, "Payment was already recorded for this order", "NOT_PENDING");
    throw e;
  }
}

export async function refundPayment(staff: StaffSession, orderId: string, reason: string | null) {
  if (staff.role !== "ADMIN") throw new HttpError(403, "Only an administrator can refund payments");
  try {
    return await db().refundPayment(orderId, staff.id, reason);
  } catch (e) {
    if (e instanceof Error && /NOT_PAID/.test(e.message))
      throw new HttpError(409, "Only paid orders can be refunded", "NOT_PAID");
    throw e;
  }
}
