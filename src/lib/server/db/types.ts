import type { PaymentSettlement, Order, OrderItem, PayMethod, Station, TableName, TableRow } from "@/lib/types";

export interface ConfirmPaymentInput {
  orderId: string;
  method: PayMethod;
  tipCents: number;
  roundingCents: number;
  totalCents: number;
  employeeId: string;
  note: string | null;
  /** Cash only: false records the payment with "No tax (0%)" (needs taxReason). Default true. */
  applyTax?: boolean;
  taxReason?: string | null;
}

export type Cond =
  | string
  | number
  | boolean
  | null
  | { in: (string | number)[] }
  | { gte: string | number }
  | { lt: string | number }
  | { neq: string | number | boolean }
  | { notNull: true };

export type Filter<T> = Partial<Record<keyof T & string, Cond>>;

export interface SelectOpts<T> {
  order?: { col: keyof T & string; asc?: boolean }[];
  limit?: number;
}

export interface PlaceOrderInput {
  order: Pick<
    Order,
    | "table_id"
    | "table_name"
    | "customer_name"
    | "notes"
    | "language"
    | "subtotal_cents"
    | "tax_cents"
    | "tip_cents"
    | "tip_percent"
    | "rounding_cents"
    | "total_cents"
    | "tax_rate_bps"
    | "payment_method_selected"
    | "public_token"
    | "client_request_id"
    | "order_type"
  >;
  items: (Pick<
    OrderItem,
    | "product_id"
    | "extra_id"
    | "extras"
    | "station"
    | "name_en"
    | "name_es"
    | "quantity"
    | "unit_price_cents"
    | "line_total_cents"
    | "modifiers"
    | "notes"
  > &
    Partial<Pick<OrderItem, "promotion_id" | "promotion">> & { station: Station })[];
}

/**
 * The minimal storage interface the app's services are written against.
 * Two implementations: Supabase (PostgreSQL, service role, server only) and
 * an in-process demo database. All authorization happens in the services
 * before these calls; RLS in Postgres is the second line of defence.
 */
export interface Db {
  select<K extends TableName>(
    table: K,
    filter?: Filter<TableRow[K]>,
    opts?: SelectOpts<TableRow[K]>,
  ): Promise<TableRow[K][]>;
  insert<K extends TableName>(
    table: K,
    rows: Partial<TableRow[K]> | Partial<TableRow[K]>[],
  ): Promise<TableRow[K][]>;
  /** Updates rows matching filter; returns the rows actually updated. */
  update<K extends TableName>(
    table: K,
    filter: Filter<TableRow[K]>,
    patch: Partial<TableRow[K]>,
  ): Promise<TableRow[K][]>;
  remove<K extends TableName>(table: K, filter: Filter<TableRow[K]>): Promise<void>;
  /** Atomically inserts an order, its station tickets and its items. */
  placeOrder(input: PlaceOrderInput): Promise<{ order: Order; duplicate: boolean }>;
  /** Atomically marks a PENDING order PAID and writes the payments ledger row. */
  confirmPayment(input: ConfirmPaymentInput): Promise<Order>;
  /** Atomically marks a PAID order REFUNDED and writes a REFUND ledger row. */
  refundPayment(orderId: string, employeeId: string, reason: string | null): Promise<Order>;
  /**
   * Atomically pays several unpaid orders together (one payment row per order,
   * cash rounding once on the combined amount). Idempotent per requestId.
   * Throws NOT_PENDING if any order is no longer unpaid (nothing is recorded).
   */
  settleOrders(input: SettleOrdersInput): Promise<{ settlement: PaymentSettlement; duplicate: boolean }>;
}

export interface SettleOrdersInput {
  requestId: string;
  orderIds: string[];
  method: "CASH" | "CARD";
  receivedCents: number | null;
  employeeId: string;
  note: string | null;
}
