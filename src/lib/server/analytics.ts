import "server-only";
import { ORDER_TYPES, type OrderType } from "@/lib/order-type";
import { msByDay } from "./timeclock";
import { z } from "zod";
import { RESTAURANT } from "@/lib/config";
import type { Order, Payment, PayMethod } from "@/lib/types";
import { db } from "./db";
import { localDateStart, localDayStart } from "./time";

/**
 * Owner analytics. Every money figure comes from the payments ledger
 * (confirmed PAYMENT rows minus REFUND rows), never from unpaid orders.
 * A refund counts on the day it was made, as a negative.
 *
 *   collected = net sales + tax + tips + cash rounding        (always exact)
 *   revenue   = net sales (pre-tax, excluding tips)
 */

export const analyticsQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  granularity: z.enum(["day", "week", "month"]).default("day"),
});
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;

const ymdFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: RESTAURANT.timezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
/** Local (Toronto) calendar date of an instant, as YYYY-MM-DD. */
export const localYmd = (d: Date | string) => ymdFmt.format(typeof d === "string" ? new Date(d) : d);

function addDays(ymd: string, n: number) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** Monday of the week containing ymd. */
function weekStart(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sun
  return addDays(ymd, -((dow + 6) % 7));
}
const monthStart = (ymd: string) => ymd.slice(0, 8) + "01";
function bucketKey(ymd: string, g: AnalyticsQuery["granularity"]) {
  return g === "day" ? ymd : g === "week" ? weekStart(ymd) : monthStart(ymd);
}
function bucketKeys(from: string, to: string, g: AnalyticsQuery["granularity"]) {
  const keys: string[] = [];
  let k = bucketKey(from, g);
  while (k <= to) {
    keys.push(k);
    if (g === "day") k = addDays(k, 1);
    else if (g === "week") k = addDays(k, 7);
    else {
      const [y, m] = k.split("-").map(Number);
      k = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    }
  }
  return keys;
}

interface Money {
  sales: number; // net sales (subtotal)
  tax: number;
  tips: number;
  rounding: number;
  collected: number; // everything received, net of refunds
  refunds: number; // positive amount refunded
  payments: number; // count of PAYMENT rows
  refundCount: number;
}
const zero = (): Money => ({ sales: 0, tax: 0, tips: 0, rounding: 0, collected: 0, refunds: 0, payments: 0, refundCount: 0 });
function add(m: Money, p: Payment) {
  const s = p.kind === "REFUND" ? -1 : 1;
  m.sales += s * p.subtotal_cents;
  m.tax += s * p.tax_cents;
  m.tips += s * p.tip_cents;
  m.rounding += s * p.rounding_cents;
  m.collected += s * p.amount_cents;
  if (p.kind === "REFUND") {
    m.refunds += p.amount_cents;
    m.refundCount++;
  } else m.payments++;
  return m;
}
const sum = (ps: Payment[]) => ps.reduce(add, zero());
/** Orders that stayed paid (payments minus refunds). */
const netOrders = (m: Money) => m.payments - m.refundCount;
const aov = (m: Money) => (netOrders(m) > 0 ? Math.round((m.sales + m.tax + m.rounding) / netOrders(m)) : 0);

export async function analytics(q: AnalyticsQuery) {
  if (q.from > q.to) [q.from, q.to] = [q.to, q.from];
  const d = db();
  const rangeStart = localDateStart(q.from).toISOString();
  const rangeEnd = localDateStart(addDays(q.to, 1)).toISOString();

  const [allPayments, pending, tables, products, categories, inProgress, completedInRange] = await Promise.all([
    d.select("payments", {}, { order: [{ col: "created_at" }] }),
    d.select("orders", { payment_status: "PENDING" }),
    d.select("dining_tables", {}),
    d.select("products", {}),
    d.select("categories", {}),
    d.select("orders", { status: { in: ["NEW", "ACCEPTED", "PREPARING", "READY"] } }),
    d.select("orders", { status: "COMPLETED", completed_at: { gte: localDateStart(q.from).toISOString() } }),
  ]);
  const inRange = allPayments.filter((p) => p.created_at >= rangeStart && p.created_at < rangeEnd);

  // ── Headline periods (independent of the selected range) ──
  const today = localYmd(new Date());
  const since = (ymd: string) => localDateStart(ymd).toISOString();
  const headline = {
    allTime: sum(allPayments),
    today: sum(allPayments.filter((p) => p.created_at >= localDayStart().toISOString())),
    week: sum(allPayments.filter((p) => p.created_at >= since(weekStart(today)))),
    month: sum(allPayments.filter((p) => p.created_at >= since(monthStart(today)))),
  };
  const outstanding = pending.filter((o) => o.status !== "CANCELLED");

  // ── Orders behind the payments in range ──
  const orderIds = [...new Set(inRange.map((p) => p.order_id))];
  const orders: Order[] = orderIds.length ? await d.select("orders", { id: { in: orderIds } }) : [];
  const orderById = new Map(orders.map((o) => [o.id, o]));

  const range = sum(inRange);
  const byMethod = (m: PayMethod) => {
    const r = sum(inRange.filter((p) => p.method === m));
    return { ...r, orders: netOrders(r), aov: aov(r) };
  };

  // ── Time series ──
  const keys = bucketKeys(q.from, q.to, q.granularity);
  const series = keys.map((k) => ({ key: k, ...zero(), cash: 0, card: 0, cashOrders: 0, cardOrders: 0 }));
  const idx = new Map(keys.map((k, i) => [k, i]));
  for (const p of inRange) {
    const b = series[idx.get(bucketKey(localYmd(p.created_at), q.granularity))!];
    if (!b) continue;
    add(b, p);
    const s = p.kind === "REFUND" ? -1 : 1;
    if (p.method === "CASH") {
      b.cash += s * p.amount_cents;
      b.cashOrders += s;
    } else {
      b.card += s * p.amount_cents;
      b.cardOrders += s;
    }
  }

  // ── By table (order's table snapshot; current name when it still exists) ──
  const tableRows = new Map<string, { table_id: string; name: string; number: number | null; m: Money; cash: number; card: number }>();
  for (const p of inRange) {
    const o = orderById.get(p.order_id);
    if (!o) continue;
    const t = tables.find((x) => x.id === o.table_id);
    const row =
      tableRows.get(o.table_id) ??
      tableRows.set(o.table_id, { table_id: o.table_id, name: t?.name ?? o.table_name, number: t?.number ?? null, m: zero(), cash: 0, card: 0 }).get(o.table_id)!;
    add(row.m, p);
    const s = p.kind === "REFUND" ? -1 : 1;
    if (p.method === "CASH") row.cash += s * p.amount_cents;
    else row.card += s * p.amount_cents;
  }
  // ── BAR QR: For Here vs Takeaway (orders carrying a type only; never part of the totals checks) ──
  const typeRows = new Map<OrderType, { ids: Set<string>; collected: number }>();
  for (const p of inRange) {
    const o = orderById.get(p.order_id);
    if (!o?.order_type) continue;
    const r = typeRows.get(o.order_type) ?? typeRows.set(o.order_type, { ids: new Set(), collected: 0 }).get(o.order_type)!;
    if (p.kind !== "REFUND") r.ids.add(o.id);
    r.collected += (p.kind === "REFUND" ? -1 : 1) * p.amount_cents;
  }
  const byOrderType = ORDER_TYPES.filter((t) => typeRows.has(t)).map((t) => ({ type: t, orders: typeRows.get(t)!.ids.size, collected: typeRows.get(t)!.collected }));
  const byTable = [...tableRows.values()]
    .map((r) => ({
      table_id: r.table_id,
      name: r.name,
      number: r.number,
      orders: netOrders(r.m),
      sales: r.m.sales,
      collected: r.m.collected,
      cash: r.cash,
      card: r.card,
      tips: r.m.tips,
      aov: aov(r.m),
    }))
    .sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9) || a.name.localeCompare(b.name));

  // ── Products, categories, extras (from immutable item snapshots) ──
  // Only orders whose net payment in range is positive (paid and not refunded).
  const signByOrder = new Map<string, number>();
  for (const p of inRange) signByOrder.set(p.order_id, (signByOrder.get(p.order_id) ?? 0) + (p.kind === "REFUND" ? -1 : 1));
  const countedOrders = [...signByOrder.entries()].filter(([, s]) => s > 0).map(([id]) => id);
  const items = countedOrders.length ? await d.select("order_items", { order_id: { in: countedOrders } }) : [];

  const prod = new Map<string, { id: string; name_en: string; name_es: string; category_id: string | null; qty: number; revenue: number }>();
  const extra = new Map<string, { id: string; name_en: string; name_es: string; qty: number; revenue: number; standalone: number; attached: number }>();
  const bumpExtra = (id: string, en: string, es: string, qty: number, revenue: number, standalone: boolean) => {
    const e = extra.get(id) ?? extra.set(id, { id, name_en: en, name_es: es, qty: 0, revenue: 0, standalone: 0, attached: 0 }).get(id)!;
    e.qty += qty;
    e.revenue += revenue;
    if (standalone) e.standalone += qty;
    else e.attached += qty;
  };
  let itemsTotal = 0;
  for (const i of items) {
    itemsTotal += i.line_total_cents;
    if (i.extra_id && !i.product_id) {
      bumpExtra(i.extra_id, i.name_en, i.name_es, i.quantity, i.line_total_cents, true);
      continue;
    }
    let extrasRevenue = 0;
    for (const x of i.extras ?? []) {
      const r = x.unit_price_cents * x.quantity * i.quantity;
      extrasRevenue += r;
      bumpExtra(x.extra_id, x.name_en, x.name_es, x.quantity * i.quantity, r, false);
    }
    const key = i.product_id ?? `snap:${i.name_en}`;
    const catId = products.find((p) => p.id === i.product_id)?.category_id ?? null;
    const p = prod.get(key) ?? prod.set(key, { id: key, name_en: i.name_en, name_es: i.name_es, category_id: catId, qty: 0, revenue: 0 }).get(key)!;
    p.qty += i.quantity;
    p.revenue += i.line_total_cents - extrasRevenue;
  }
  const productRows = [...prod.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue);
  const catMap = new Map<string, { id: string; name_en: string; name_es: string; qty: number; revenue: number }>();
  for (const p of productRows) {
    const c = categories.find((x) => x.id === p.category_id);
    const id = c?.id ?? "other";
    const row = catMap.get(id) ?? catMap.set(id, { id, name_en: c?.name_en ?? "Other", name_es: c?.name_es ?? "Otros", qty: 0, revenue: 0 }).get(id)!;
    row.qty += p.qty;
    row.revenue += p.revenue;
  }
  const extrasRows = [...extra.values()].sort((a, b) => b.qty - a.qty);
  if (extrasRows.length) {
    catMap.set("extras", {
      id: "extras",
      name_en: "Extras & add-ons",
      name_es: "Extras y complementos",
      qty: extrasRows.reduce((s, e) => s + e.qty, 0),
      revenue: extrasRows.reduce((s, e) => s + e.revenue, 0),
    });
  }

  // ── Reconciliation checks ──
  const ledgerOrders = new Map<string, Payment[]>();
  for (const p of allPayments) (ledgerOrders.get(p.order_id) ?? ledgerOrders.set(p.order_id, []).get(p.order_id)!).push(p);
  const issues: string[] = [];
  for (const [oid, ps] of ledgerOrders) {
    const o = orderById.get(oid);
    if (ps.filter((p) => p.kind === "PAYMENT").length > 1) issues.push(`Order ${o?.order_number ?? oid}: more than one payment`);
    for (const p of ps)
      if (p.amount_cents !== p.subtotal_cents + p.tax_cents + p.tip_cents + p.rounding_cents)
        issues.push(`Order ${o?.order_number ?? oid}: payment breakdown does not add up`);
    if (o) {
      const pay = ps.find((p) => p.kind === "PAYMENT");
      if (pay && pay.amount_cents !== o.total_cents) issues.push(`Order #${o.order_number}: payment ≠ order total`);
      if (o.payment_status === "PAID" && ps.some((p) => p.kind === "REFUND")) issues.push(`Order #${o.order_number}: refunded but marked paid`);
    }
  }
  // Product + extras revenue must equal net sales of the orders still paid.
  const salesOfCounted = inRange
    .filter((p) => p.kind === "PAYMENT" && countedOrders.includes(p.order_id))
    .reduce((s, p) => s + p.subtotal_cents, 0);
  if (itemsTotal !== salesOfCounted) issues.push("Item totals do not match paid subtotals");
  const parts = range.sales + range.tax + range.tips + range.rounding;
  if (parts !== range.collected) issues.push("Collected ≠ sales + tax + tips + rounding");
  const methodSum = byMethod("CASH").collected + byMethod("CARD").collected;
  if (methodSum !== range.collected) issues.push("Cash + card ≠ collected");
  const tableSum = byTable.reduce((s, t) => s + t.collected, 0);
  if (tableSum !== range.collected) issues.push("Sum of tables ≠ collected");
  const seriesSum = series.reduce((s, b) => s + b.collected, 0);
  if (seriesSum !== range.collected) issues.push("Sum of chart buckets ≠ collected");

  return {
    query: q,
    generatedAt: new Date().toISOString(),
    headline: {
      allTime: { ...headline.allTime, orders: netOrders(headline.allTime), aov: aov(headline.allTime) },
      today: { ...headline.today, orders: netOrders(headline.today), aov: aov(headline.today) },
      week: { ...headline.week, orders: netOrders(headline.week), aov: aov(headline.week) },
      month: { ...headline.month, orders: netOrders(headline.month), aov: aov(headline.month) },
      outstanding: { count: outstanding.length, cents: outstanding.reduce((s, o) => s + o.total_cents, 0) },
      ordersInProgress: inProgress.length,
    },
    ordersCompleted: completedInRange.filter((o) => o.completed_at! < rangeEnd).length,
    range: { ...range, orders: netOrders(range), aov: aov(range) },
    methods: { CASH: byMethod("CASH"), CARD: byMethod("CARD") },
    series,
    byTable,
    byOrderType,
    products: productRows,
    categories: [...catMap.values()].sort((a, b) => b.revenue - a.revenue),
    extras: extrasRows,
    reconciliation: {
      ok: issues.length === 0,
      issues,
      checks: { collected: range.collected, parts, methodSum, tableSum, seriesSum, itemsTotal, salesOfCounted },
    },
  };
}
export type AnalyticsData = Awaited<ReturnType<typeof analytics>>;

// ───────────────────────────── Employee sales ───────────────────────────────

/**
 * Sales by employee, from the same payments ledger.
 *
 * - Ownership (revenue): every payment row belongs to exactly one order, and
 *   every order to at most one owner (orders.handled_by). So each dollar is
 *   attributed once; orders nobody accepted fall in "unattributed", and
 *   owners + unattributed always equals the business total.
 * - Preparation (activity): items each person marked ready. Not revenue.
 * - Cashier (activity): payments each person recorded. Not revenue.
 */
export async function employeeSales(q: AnalyticsQuery, onlyEmployeeId?: string) {
  if (q.from > q.to) [q.from, q.to] = [q.to, q.from];
  const d = db();
  const start = localDateStart(q.from).toISOString();
  const end = localDateStart(addDays(q.to, 1)).toISOString();
  const inR = (iso: string | null) => !!iso && iso >= start && iso < end;

  const [payments, employees, ordersCreated, items, tickets, accepted, shifts] = await Promise.all([
    d.select("payments", { created_at: { gte: start } }),
    d.select("employees", {}, { order: [{ col: "full_name" }] }),
    d.select("orders", { created_at: { gte: start } }),
    d.select("order_items", { ready_at: { gte: start } }),
    d.select("station_tickets", { completed_at: { gte: start } }),
    d.select("station_tickets", { accepted_at: { gte: start } }),
    // shifts that can overlap the range (a shift never counts for more than 24 h)
    d.select("employee_shifts", { started_at: { gte: new Date(Date.parse(start) - 24 * 3_600_000).toISOString() } }),
  ]);
  const pays = payments.filter((p) => inR(p.created_at));
  const orderIds = [...new Set(pays.map((p) => p.order_id))];
  const payOrders: Order[] = orderIds.length ? await d.select("orders", { id: { in: orderIds } }) : [];
  const ownerOf = new Map(payOrders.map((o) => [o.id, o.handled_by]));

  const keys = bucketKeys(q.from, q.to, q.granularity);
  const idx = new Map(keys.map((k, i) => [k, i]));
  type Acc = { money: Money; series: number[] };
  const acc = new Map<string | null, Acc>();
  const get = (id: string | null) => {
    if (!acc.has(id)) acc.set(id, { money: zero(), series: keys.map(() => 0) });
    return acc.get(id)!;
  };
  for (const p of pays) {
    const a = get(ownerOf.get(p.order_id) ?? null);
    add(a.money, p);
    const i = idx.get(bucketKey(localYmd(p.created_at), q.granularity));
    if (i !== undefined) a.series[i] += (p.kind === "REFUND" ? -1 : 1) * p.subtotal_cents;
  }

  const created = ordersCreated.filter((o) => inR(o.created_at) && o.status !== "CANCELLED");
  const prepItems = items.filter((i) => inR(i.ready_at) && i.ready_by && i.status !== "CANCELLED");
  const doneTickets = tickets.filter((t) => inR(t.completed_at) && t.completed_by);
  const acceptedTickets = accepted.filter((t) => inR(t.accepted_at) && t.accepted_by);
  const openShifts = await d.select("employee_shifts", { ended_at: null });
  const allShifts = [...shifts, ...openShifts.filter((o) => !shifts.some((x) => x.id === o.id))];

  const rows = employees
    .filter((e) => !onlyEmployeeId || e.id === onlyEmployeeId)
    .map((e) => {
      const a = acc.get(e.id) ?? { money: zero(), series: keys.map(() => 0) };
      const mine = created.filter((o) => o.handled_by === e.id);
      const prep = prepItems.filter((i) => i.ready_by === e.id);
      const cashierRows = pays.filter((p) => p.recorded_by === e.id);
      return {
        id: e.id,
        full_name: e.full_name,
        role: e.role,
        active: e.active,
        // ownership
        ordersHandled: mine.length,
        completed: mine.filter((o) => o.status === "COMPLETED").length,
        sales: a.money.sales,
        collected: a.money.collected,
        paidOrders: netOrders(a.money),
        aov: aov(a.money),
        series: keys.map((k, i) => ({ key: k, sales: a.series[i] })),
        // preparation (activity, not revenue)
        itemsPrepared: prep.reduce((n, i) => n + i.quantity, 0),
        prepValue: prep.reduce((n, i) => n + i.line_total_cents, 0),
        ticketsAccepted: acceptedTickets.filter((t) => t.accepted_by === e.id).length,
        ticketsCompleted: doneTickets.filter((t) => t.completed_by === e.id).length,
        // payment confirmation (activity, not revenue)
        paymentsConfirmed: cashierRows.filter((p) => p.kind === "PAYMENT").length,
        amountConfirmed: cashierRows.filter((p) => p.kind === "PAYMENT").reduce((n, p) => n + p.amount_cents, 0),
        refundsRecorded: cashierRows.filter((p) => p.kind === "REFUND").length,
        // attendance (hours, never wages)
        hoursMs: [...msByDay(allShifts.filter((x) => x.employee_id === e.id))].reduce((n, [day, ms]) => (day >= q.from && day <= q.to ? n + ms : n), 0),
      };
    });

  const un = acc.get(null)?.money ?? zero();
  const total = sum(pays);
  const ownedSales = [...acc.entries()].filter(([k]) => k !== null).reduce((n, [, a]) => n + a.money.sales, 0);
  const ownedCollected = [...acc.entries()].filter(([k]) => k !== null).reduce((n, [, a]) => n + a.money.collected, 0);
  return {
    query: q,
    keys,
    employees: rows,
    unattributed: { sales: un.sales, collected: un.collected, paidOrders: netOrders(un), ordersOpen: created.filter((o) => !o.handled_by).length },
    totals: { sales: total.sales, collected: total.collected, paidOrders: netOrders(total) },
    reconciles: !onlyEmployeeId ? ownedSales + un.sales === total.sales && ownedCollected + un.collected === total.collected : true,
  };
}
export type EmployeeSalesData = Awaited<ReturnType<typeof employeeSales>>;

/** One employee: their figures plus every order they own in the period. */
export async function employeeSalesDetail(id: string, q: AnalyticsQuery) {
  const data = await employeeSales(q, id);
  const row = data.employees[0];
  if (!row) return null;
  const d = db();
  const start = localDateStart(q.from).toISOString();
  const end = localDateStart(addDays(q.to, 1)).toISOString();
  const orders = (await d.select("orders", { handled_by: id }, { order: [{ col: "created_at", asc: false }] })).filter(
    (o) => o.created_at >= start && o.created_at < end,
  );
  // What they prepared, by product (activity, not revenue).
  const prepared = (await d.select("order_items", { ready_by: id })).filter((i) => i.ready_at && i.ready_at >= start && i.ready_at < end && i.status !== "CANCELLED");
  const byProduct = new Map<string, { name_en: string; name_es: string; qty: number }>();
  for (const i of prepared) {
    const k = i.product_id ?? i.name_en;
    const cur = byProduct.get(k) ?? { name_en: i.name_en, name_es: i.name_es, qty: 0 };
    cur.qty += i.quantity;
    byProduct.set(k, cur);
  }
  // Payments they recorded at the counter.
  const myPayments = (await d.select("payments", { recorded_by: id }, { order: [{ col: "created_at", asc: false }] })).filter((p) => p.created_at >= start && p.created_at < end);
  const payOrderNums = myPayments.length ? new Map((await d.select("orders", { id: { in: [...new Set(myPayments.map((p) => p.order_id))] } })).map((o) => [o.id, o.order_number])) : new Map<string, number>();
  const shiftsInRange = (await d.select("employee_shifts", { employee_id: id }, { order: [{ col: "started_at", asc: false }] })).filter(
    (x) => x.started_at < end && (x.ended_at ?? new Date().toISOString()) >= start,
  );
  return {
    ...data,
    employee: row,
    preparedProducts: [...byProduct.values()].sort((a, b) => b.qty - a.qty),
    paymentsHandled: myPayments.slice(0, 50).map((p) => ({ id: p.id, kind: p.kind, method: p.method, amount_cents: p.amount_cents, created_at: p.created_at, order_number: payOrderNums.get(p.order_id) ?? null })),
    shifts: shiftsInRange.slice(0, 50).map((x) => ({ id: x.id, started_at: x.started_at, ended_at: x.ended_at, corrected: !!x.corrected_at })),
    history: orders.map((o) => ({
      id: o.id,
      order_number: o.order_number,
      table_name: o.table_name,
      created_at: o.created_at,
      status: o.status,
      payment_status: o.payment_status,
      paid_method: o.paid_method,
      subtotal_cents: o.subtotal_cents,
      total_cents: o.total_cents,
    })),
  };
}

/** Pending (unpaid) orders for the cashier screen. */
export async function cashierQueue() {
  const d = db();
  const since = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
  const [pending, recent, employees] = await Promise.all([
    d.select("orders", { payment_status: "PENDING" }, { order: [{ col: "created_at" }] }),
    d.select("orders", { paid_at: { gte: since } }, { order: [{ col: "paid_at", asc: false }], limit: 30 }),
    d.select("employees", {}),
  ]);
  const open = pending.filter((o) => o.status !== "CANCELLED");
  const ids = open.map((o) => o.id);
  const items = ids.length ? await d.select("order_items", { order_id: { in: ids } }) : [];
  const names = Object.fromEntries(employees.map((e) => [e.id, e.full_name]));
  return {
    pending: open.map((o) => ({ ...o, items: items.filter((i) => i.order_id === o.id) })),
    recent: recent.map((o) => ({ ...o, paid_by_name: o.paid_by ? names[o.paid_by] ?? "—" : null })),
  };
}
