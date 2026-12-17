// Table summaries and multi-order settlement math, in integer cents. Pure:
// the counter screen uses it for display; the database recomputes the
// settlement itself (settle_orders) and is the authority.
import { cashRound } from "./pricing";
import type { PayMethod, PaymentStatus, Status } from "./types";

export interface SummaryOrder {
  id: string;
  order_number: number;
  business_date: string;
  status: Status | string;
  payment_status: PaymentStatus;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  paid_amount_cents: number | null;
  items: { name_en: string; name_es: string; quantity: number; status?: string; product_id?: string | null; extra_id?: string | null }[];
}

/** Amount still owed on one order (subtotal + HST, before any cash rounding). */
export const owed = (o: Pick<SummaryOrder, "status" | "payment_status" | "subtotal_cents" | "tax_cents">) =>
  o.payment_status === "PENDING" && o.status !== "CANCELLED" ? o.subtotal_cents + o.tax_cents : 0;

export type TableState = "unpaid" | "partial" | "paid" | "none";

export interface TableSummary {
  orders: number;
  /** Product → quantity across the table's orders (cancelled lines left out). */
  items: { name_en: string; name_es: string; quantity: number }[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  paidCents: number;
  outstandingCents: number;
  unpaidOrders: number;
  paidOrders: number;
  state: TableState;
}

/**
 * Aggregates a table's orders without merging them: every order keeps its own
 * id, number, totals and payment. Cancelled orders count for nothing.
 */
export function summarizeTable(orders: SummaryOrder[]): TableSummary {
  const live = orders.filter((o) => o.status !== "CANCELLED");
  const counts = new Map<string, { name_en: string; name_es: string; quantity: number }>();
  for (const o of live)
    for (const i of o.items) {
      if (i.status === "CANCELLED") continue;
      const key = i.product_id ?? i.extra_id ?? i.name_en;
      const c = counts.get(key) ?? { name_en: i.name_en, name_es: i.name_es, quantity: 0 };
      c.quantity += i.quantity;
      counts.set(key, c);
    }
  const subtotalCents = live.reduce((n, o) => n + o.subtotal_cents, 0);
  const taxCents = live.reduce((n, o) => n + o.tax_cents, 0);
  const paid = live.filter((o) => o.payment_status === "PAID");
  const paidCents = paid.reduce((n, o) => n + (o.paid_amount_cents ?? o.total_cents), 0);
  const outstandingCents = live.reduce((n, o) => n + owed(o), 0);
  const unpaidOrders = live.filter((o) => owed(o) > 0).length;
  const state: TableState = !live.length ? "none" : unpaidOrders === 0 ? "paid" : paid.length ? "partial" : "unpaid";
  return {
    orders: live.length,
    items: [...counts.values()].sort((a, b) => b.quantity - a.quantity || a.name_en.localeCompare(b.name_en)),
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
    paidCents,
    outstandingCents,
    unpaidOrders,
    paidOrders: paid.length,
    state,
  };
}

export interface SettlementPreview {
  subtotalCents: number;
  taxCents: number;
  exactCents: number;
  roundingCents: number;
  totalCents: number;
  /** Per order, what its own payment row will say (rounding on the highest number). */
  allocation: { id: string; amountCents: number; roundingCents: number }[];
}

/**
 * Several unpaid orders paid together. HST applies to cash and card alike;
 * cash rounds the combined amount once to the nearest 5¢; card is exact.
 */
export function previewSettlement(orders: Pick<SummaryOrder, "id" | "order_number" | "business_date" | "subtotal_cents" | "tax_cents">[], method: PayMethod): SettlementPreview {
  const sorted = [...orders].sort((a, b) => a.business_date.localeCompare(b.business_date) || a.order_number - b.order_number);
  const subtotalCents = sorted.reduce((n, o) => n + o.subtotal_cents, 0);
  const taxCents = sorted.reduce((n, o) => n + o.tax_cents, 0);
  const exactCents = subtotalCents + taxCents;
  const totalCents = method === "CASH" ? cashRound(exactCents) : exactCents;
  const roundingCents = totalCents - exactCents;
  const last = sorted[sorted.length - 1]?.id;
  return {
    subtotalCents,
    taxCents,
    exactCents,
    roundingCents,
    totalCents,
    allocation: sorted.map((o) => {
      const r = o.id === last ? roundingCents : 0;
      return { id: o.id, amountCents: o.subtotal_cents + o.tax_cents + r, roundingCents: r };
    }),
  };
}
