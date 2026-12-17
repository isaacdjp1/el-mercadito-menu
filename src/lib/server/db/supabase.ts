import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Order, PaymentSettlement } from "@/lib/types";
import type { Cond, Db } from "./types";
import { supabaseEnv } from "../env";

let admin: SupabaseClient | null = null;

/** Service-role client. Server only — never import from client components. */
export function supabaseAdmin(): SupabaseClient {
  if (admin) return admin;
  const env = supabaseEnv();
  if (!env) throw new Error("Supabase is not configured");
  admin = createClient(env.url, env.serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilter(q: any, filter?: Record<string, Cond | undefined>) {
  if (!filter) return q;
  for (const [col, cond] of Object.entries(filter)) {
    if (cond === undefined) continue;
    if (cond === null) q = q.is(col, null);
    else if (typeof cond === "object") {
      if ("in" in cond) q = q.in(col, cond.in);
      else if ("gte" in cond) q = q.gte(col, cond.gte);
      else if ("lt" in cond) q = q.lt(col, cond.lt);
      else if ("neq" in cond) q = q.neq(col, cond.neq);
      else if ("notNull" in cond) q = q.not(col, "is", null);
    } else q = q.eq(col, cond);
  }
  return q;
}

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export const supabaseDb: Db = {
  async select(table, filter, opts) {
    let q = applyFilter(supabaseAdmin().from(table).select("*"), filter as Record<string, Cond>);
    for (const o of opts?.order ?? []) q = q.order(o.col, { ascending: o.asc !== false });
    if (opts?.limit) q = q.limit(opts.limit);
    return check(await q) ?? [];
  },
  async insert(table, rows) {
    return check(await supabaseAdmin().from(table).insert(rows as never).select("*")) ?? [];
  },
  async update(table, filter, patch) {
    const q = applyFilter(
      supabaseAdmin().from(table).update(patch as never),
      filter as Record<string, Cond>,
    );
    return check(await q.select("*")) ?? [];
  },
  async remove(table, filter) {
    check(await applyFilter(supabaseAdmin().from(table).delete(), filter as Record<string, Cond>));
  },
  async placeOrder(input) {
    const res = await supabaseAdmin().rpc("place_order", { payload: input });
    const data = check(res) as { order: Order; duplicate: boolean };
    return data;
  },
  async confirmPayment(i) {
    const res = await supabaseAdmin().rpc("confirm_payment_v2", {
      p_order: i.orderId,
      p_method: i.method,
      p_tip: i.tipCents,
      p_rounding: i.roundingCents,
      p_total: i.totalCents,
      p_employee: i.employeeId,
      p_note: i.note,
      p_apply_tax: i.applyTax !== false,
      p_reason: i.taxReason ?? null,
    });
    return check(res) as Order;
  },
  async settleOrders(i) {
    const res = await supabaseAdmin().rpc("settle_orders", {
      p_request: i.requestId,
      p_orders: i.orderIds,
      p_method: i.method,
      p_received: i.receivedCents,
      p_employee: i.employeeId,
      p_note: i.note,
    });
    return check(res) as { settlement: PaymentSettlement; duplicate: boolean };
  },
  async refundPayment(orderId, employeeId, reason) {
    const res = await supabaseAdmin().rpc("refund_payment", { p_order: orderId, p_employee: employeeId, p_reason: reason });
    return check(res) as Order;
  },
};
