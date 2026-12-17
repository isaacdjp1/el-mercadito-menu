import "server-only";
import { audit } from "./audit";
import { z } from "zod";
import type { Employee, Order, Role, StaffSession, Station, Status } from "@/lib/types";
import { db } from "./db";
import { newTableCode } from "./db/seed-rows";
import { HttpError } from "./http";
import { storeImage } from "./images";
import { localDateStart, localDayStart } from "./time";

// ───────────────────────────── Tables ───────────────────────────────────────

export async function listTables() {
  const d = db();
  const [tables, active] = await Promise.all([
    d.select("dining_tables", { archived_at: null }, { order: [{ col: "number" }] }),
    d.select("orders", { status: { in: ["NEW", "ACCEPTED", "PREPARING", "READY"] } }),
  ]);
  const since = localDayStart().toISOString();
  const today = await d.select("orders", { created_at: { gte: since } });
  return tables.map((t) => {
    const mine = active.filter((o) => o.table_id === t.id);
    const todays = today.filter((o) => o.table_id === t.id);
    return {
      ...t,
      active_orders: mine.map((o) => ({ id: o.id, order_number: o.order_number, status: o.status, created_at: o.created_at })),
      orders_today: todays.length,
      last_order_at: todays.map((o) => o.created_at).sort().at(-1) ?? null,
    };
  });
}

export async function addTables(count: number) {
  const d = db();
  const all = await d.select("dining_tables", {});
  let next = all.reduce((m, t) => Math.max(m, t.number), 0);
  const rows = Array.from({ length: count }, () => {
    next += 1;
    return { number: next, name: `Table ${next}`, code: newTableCode(), active: true, archived_at: null };
  });
  return d.insert("dining_tables", rows);
}

export const tablePatchSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  active: z.boolean().optional(),
});

export async function updateTable(id: string, patch: z.infer<typeof tablePatchSchema>) {
  const rows = await db().update("dining_tables", { id }, patch);
  if (!rows.length) throw new HttpError(404, "Table not found");
  return rows[0];
}

/** "Delete" = archive. The row (and its order history) is preserved. */
export async function archiveTable(id: string) {
  await db().update("dining_tables", { id }, { archived_at: new Date().toISOString(), active: false });
}

// ───────────────────────────── Products & menu ──────────────────────────────

export const categorySchema = z.object({
  name_en: z.string().trim().min(1).max(60),
  name_es: z.string().trim().min(1).max(60),
  subtitle_en: z.string().trim().max(120).nullable().optional(),
  subtitle_es: z.string().trim().max(120).nullable().optional(),
  sort: z.number().int().optional(),
  active: z.boolean().optional(),
});

export async function upsertCategory(id: string | null, body: z.infer<typeof categorySchema>) {
  const d = db();
  if (id) return (await d.update("categories", { id }, body))[0];
  const all = await d.select("categories", {});
  const slug = body.name_en.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + Date.now().toString(36);
  return (await d.insert("categories", { ...body, slug, sort: body.sort ?? all.length, active: body.active ?? true }))[0];
}

export async function deleteCategory(id: string) {
  const products = await db().select("products", { category_id: id, archived_at: null });
  if (products.length) throw new HttpError(409, "Move or remove this category's products first");
  await db().update("categories", { id }, { active: false });
}

export const productSchema = z.object({
  category_id: z.string().min(1),
  name_en: z.string().trim().min(1).max(80),
  name_es: z.string().trim().min(1).max(80),
  description_en: z.string().trim().max(400).nullable().optional(),
  description_es: z.string().trim().max(400).nullable().optional(),
  price_cents: z.number().int().min(0).max(100000),
  image_url: z.string().trim().max(500).nullable().optional(),
  station: z.enum(["KITCHEN", "BARISTA"]),
  available: z.boolean(),
  popular: z.boolean().optional(),
  sort: z.number().int().optional(),
  group_ids: z.array(z.string()).optional(),
  /** Same groups as group_ids, with the options this product does not offer. */
  group_links: z.array(z.object({ group_id: z.string(), excluded_option_ids: z.array(z.string()).max(30) })).optional(),
});

export async function upsertProduct(id: string | null, body: z.infer<typeof productSchema>, actor?: StaffSession) {
  const d = db();
  const { group_ids: ids, group_links, ...fields } = body;
  // group_links alone (with exclusions) is enough; group_ids keeps working for older clients.
  const group_ids = ids ?? group_links?.map((l) => l.group_id);
  let productId = id;
  const before = id ? (await d.select("products", { id }))[0] : undefined;
  if (id) {
    const rows = await d.update("products", { id }, actor ? { ...fields, updated_by: actor.id } : fields);
    if (!rows.length) throw new HttpError(404, "Product not found");
  } else {
    const siblings = await d.select("products", { category_id: body.category_id });
    productId = (await d.insert("products", { ...fields, sort: fields.sort ?? siblings.length, popular: !!fields.popular, archived_at: null }))[0].id;
  }
  if (group_ids) {
    await d.remove("product_modifier_groups", { product_id: productId! });
    if (group_ids.length)
      await d.insert(
        "product_modifier_groups",
        group_ids.map((g, i) => ({
          product_id: productId!,
          group_id: g,
          sort: i,
          excluded_option_ids: group_links?.find((l) => l.group_id === g)?.excluded_option_ids ?? [],
        })),
      );
  }
  const after = (await d.select("products", { id: productId! }))[0];
  if (actor) await audit(actor.id, actor.id, id ? "PRODUCT_UPDATED" : "PRODUCT_CREATED", { product: productId, name: after.name_en, changed: changedFields(before as unknown as Record<string, unknown> | undefined, after as unknown as Record<string, unknown>) });
  return after;
}

/** Which product fields changed (names only; old → new for price and availability). */
export function changedFields(before: Record<string, unknown> | undefined, after: Record<string, unknown>) {
  const keys = ["name_en", "name_es", "description_en", "description_es", "price_cents", "category_id", "image_url", "available", "station", "popular"];
  if (!before) return keys.filter((k) => after[k] !== undefined && after[k] !== null);
  return keys
    .filter((k) => (before[k] ?? null) !== (after[k] ?? null))
    .map((k) => (k === "price_cents" || k === "available" ? `${k}: ${String(before[k])} → ${String(after[k])}` : k));
}

/**
 * Deletes a product from the menu. A product that appears in any past order
 * is archived (hidden everywhere, restorable) so order history keeps its
 * link; a product that was never ordered is removed for good.
 */
export async function deleteProduct(id: string) {
  const d = db();
  const p = (await d.select("products", { id }))[0];
  if (!p) throw new HttpError(404, "Product not found");
  const used = await d.select("order_items", { product_id: id }, { limit: 1 });
  if (used.length) {
    await d.update("products", { id }, { archived_at: new Date().toISOString(), available: false });
    return { archived: true };
  }
  await d.remove("product_modifier_groups", { product_id: id });
  await d.remove("extra_links", { product_id: id });
  await d.remove("products", { id });
  return { archived: false };
}
/** Kept for callers of the old name. */
export const archiveProduct = deleteProduct;

export async function listArchivedProducts() {
  return db().select("products", { archived_at: { notNull: true } }, { order: [{ col: "name_en" }] });
}

export async function restoreProduct(id: string) {
  const rows = await db().update("products", { id }, { archived_at: null });
  if (!rows.length) throw new HttpError(404, "Product not found");
  return rows[0];
}

/** Quick availability switch (out of stock ↔ available). Never deletes. */
export async function setProductAvailability(id: string, available: boolean) {
  const rows = await db().update("products", { id, archived_at: null }, { available });
  if (!rows.length) throw new HttpError(404, "Product not found");
  return rows[0];
}

// ───────────────────────────── Extras & add-ons ─────────────────────────────

export const extraSchema = z.object({
  name_en: z.string().trim().min(1).max(60),
  name_es: z.string().trim().min(1).max(60),
  description_en: z.string().trim().max(300).nullable().optional(),
  description_es: z.string().trim().max(300).nullable().optional(),
  quantity_included: z.number().int().min(1).max(100),
  unit_en: z.string().trim().max(30).nullable().optional(),
  unit_es: z.string().trim().max(30).nullable().optional(),
  price_cents: z.number().int().min(0).max(100000),
  image_url: z.string().trim().max(500).nullable().optional(),
  station: z.enum(["KITCHEN", "BARISTA"]),
  available: z.boolean(),
  sold_standalone: z.boolean(),
  product_ids: z.array(z.string()).max(200).default([]),
  category_ids: z.array(z.string()).max(50).default([]),
});

export async function listExtras() {
  const d = db();
  const [extras, links] = await Promise.all([
    d.select("extras", { archived_at: null }, { order: [{ col: "sort" }] }),
    d.select("extra_links", {}),
  ]);
  return extras.map((x) => ({
    ...x,
    product_ids: links.filter((l) => l.extra_id === x.id && l.product_id).map((l) => l.product_id!),
    category_ids: links.filter((l) => l.extra_id === x.id && l.category_id).map((l) => l.category_id!),
  }));
}

export async function upsertExtra(id: string | null, body: z.infer<typeof extraSchema>) {
  const d = db();
  const { product_ids, category_ids, ...fields } = body;
  const [products, categories] = await Promise.all([
    product_ids.length ? d.select("products", { id: { in: product_ids } }) : [],
    category_ids.length ? d.select("categories", { id: { in: category_ids } }) : [],
  ]);
  if (products.length !== new Set(product_ids).size || categories.length !== new Set(category_ids).size)
    throw new HttpError(400, "Unknown product or category in 'applies to'");
  let extraId = id;
  if (id) {
    const rows = await d.update("extras", { id, archived_at: null }, fields);
    if (!rows.length) throw new HttpError(404, "Extra not found");
  } else {
    const all = await d.select("extras", {});
    extraId = (await d.insert("extras", { ...fields, sort: all.length, archived_at: null }))[0].id;
  }
  await d.remove("extra_links", { extra_id: extraId! });
  const links = [
    ...[...new Set(product_ids)].map((p) => ({ extra_id: extraId!, product_id: p, category_id: null })),
    ...[...new Set(category_ids)].map((c) => ({ extra_id: extraId!, category_id: c, product_id: null })),
  ];
  if (links.length) await d.insert("extra_links", links);
  return (await listExtras()).find((x) => x.id === extraId);
}

/** Same rule as products: archived if ever sold (history keeps it), else removed. */
export async function deleteExtra(id: string) {
  const d = db();
  const x = (await d.select("extras", { id }))[0];
  if (!x) throw new HttpError(404, "Extra not found");
  const standalone = await d.select("order_items", { extra_id: id }, { limit: 1 });
  const attached = standalone.length
    ? []
    : (await d.select("order_items", {})).filter((i) => (i.extras ?? []).some((e) => e.extra_id === id)).slice(0, 1);
  await d.remove("extra_links", { extra_id: id });
  if (standalone.length || attached.length) {
    await d.update("extras", { id }, { archived_at: new Date().toISOString(), available: false });
    return { archived: true };
  }
  await d.remove("extras", { id });
  return { archived: false };
}

export const groupSchema = z.object({
  name_en: z.string().trim().min(1).max(60),
  name_es: z.string().trim().min(1).max(60),
  kind: z.enum(["size", "milk", "temperature", "extra", "choice"]),
  min_select: z.number().int().min(0).max(10),
  max_select: z.number().int().min(1).max(10),
  none_label_en: z.string().trim().max(60).nullable().optional(),
  none_label_es: z.string().trim().max(60).nullable().optional(),
  options: z
    .array(
      z.object({
        id: z.string().optional(),
        name_en: z.string().trim().min(1).max(60),
        name_es: z.string().trim().min(1).max(60),
        price_delta_cents: z.number().int().min(0).max(10000),
        is_default: z.boolean().optional(),
        available: z.boolean().optional(),
        /** Archived options leave the menu but stay listed here, ready to reactivate. */
        archived: z.boolean().optional(),
      }),
    )
    .min(1),
});

export async function upsertGroup(id: string | null, body: z.infer<typeof groupSchema>, actor?: StaffSession) {
  const d = db();
  if (body.min_select > body.max_select) throw new HttpError(400, "Minimum cannot exceed maximum");
  const { options, ...rest } = body;
  const fields = { ...rest, none_label_en: rest.none_label_en || null, none_label_es: rest.none_label_es || null };
  let groupId = id;
  if (id) await d.update("modifier_groups", { id }, fields);
  else {
    const all = await d.select("modifier_groups", {});
    groupId = (await d.insert("modifier_groups", { ...fields, sort: all.length }))[0].id;
  }
  const existing = await d.select("modifier_options", { group_id: groupId! });
  const keep = new Set(options.filter((o) => o.id).map((o) => o.id));
  const now = new Date().toISOString();
  // Options left out are archived, not deleted: they can be reactivated, and
  // past orders keep their own snapshot either way.
  for (const o of existing.filter((x) => !keep.has(x.id) && !x.archived_at))
    await d.update("modifier_options", { id: o.id }, { archived_at: now, is_default: false });
  for (const [i, o] of options.entries()) {
    const prev = o.id ? existing.find((x) => x.id === o.id) : undefined;
    const row = {
      name_en: o.name_en,
      name_es: o.name_es,
      price_delta_cents: o.price_delta_cents,
      is_default: !o.archived && !!o.is_default,
      available: o.available ?? true,
      archived_at: o.archived ? (prev?.archived_at ?? now) : null,
      sort: i,
    };
    if (prev) await d.update("modifier_options", { id: prev.id }, row);
    else await d.insert("modifier_options", { ...row, group_id: groupId! });
  }
  if (actor) {
    const changes = options.flatMap((o) => {
      const prev = o.id ? existing.find((x) => x.id === o.id) : undefined;
      if (!prev) return [`added ${o.name_en}`];
      const diff = (["name_en", "name_es", "price_delta_cents", "available"] as const).filter((k) => (o[k] ?? (k === "available" ? true : undefined)) !== prev[k]);
      if (!!o.archived !== !!prev.archived_at) diff.push(o.archived ? ("archived" as never) : ("reactivated" as never));
      return diff.length ? [`${prev.name_en}: ${diff.join(", ")}`] : [];
    });
    await audit(actor.id, actor.id, id ? "MODIFIER_GROUP_UPDATED" : "MODIFIER_GROUP_CREATED", { group: groupId, name: body.name_en, changes });
  }
  return groupId;
}

export async function deleteGroup(id: string) {
  const d = db();
  // Safe to hard-delete: order items keep a JSON snapshot of their options.
  await d.remove("product_modifier_groups", { group_id: id });
  await d.remove("modifier_options", { group_id: id });
  await d.remove("modifier_groups", { id });
}

/** Product photos: validated from the file's bytes (JPG, PNG, WebP), max 5 MB. */
export async function uploadImage(file: File) {
  return (await storeImage(file, { bucket: "product-images", maxBytes: 5 * 1024 * 1024 })).url;
}

// ───────────────────────────── Employees & shifts ───────────────────────────

// Clock in / clock out lives in ./timeclock.ts.
export { currentShift } from "./timeclock";

// ───────────────────────────── Orders ───────────────────────────────────────

export const orderFilterSchema = z.object({
  table: z.string().optional(),
  station: z.enum(["KITCHEN", "BARISTA"]).optional(),
  employee: z.string().optional(),
  status: z.enum(["NEW", "ACCEPTED", "PREPARING", "READY", "COMPLETED", "CANCELLED", "ACTIVE"]).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  payment: z.enum(["PENDING", "PAID", "REFUNDED", "CANCELLED"]).optional(),
  method: z.enum(["CASH", "CARD"]).optional(),
  /** Daily order number (#101…): unique within the chosen business day. */
  number: z.string().regex(/^#?\d{1,6}$/).optional(),
});

export async function listOrders(f: z.infer<typeof orderFilterSchema>) {
  const d = db();
  const start = f.date ? localDateStart(f.date) : localDayStart();
  const end = new Date(start.getTime() + 36 * 3600 * 1000); // next local midnight is within 23–25h
  const endIso = localDayStart(end).toISOString();
  let orders = await d.select(
    "orders",
    {
      created_at: { gte: start.toISOString() },
      ...(f.table ? { table_id: f.table } : {}),
      ...(f.status === "ACTIVE"
        ? { status: { in: ["NEW", "ACCEPTED", "PREPARING", "READY"] } }
        : f.status
          ? { status: f.status }
          : {}),
      ...(f.payment ? { payment_status: f.payment } : {}),
    },
    { order: [{ col: "created_at", asc: false }], limit: 500 },
  );
  orders = orders.filter((o) => Date.parse(o.created_at) < Date.parse(endIso));
  const ids = orders.map((o) => o.id);
  const [tickets, acts] = ids.length
    ? await Promise.all([
        d.select("station_tickets", { order_id: { in: ids } }),
        f.employee ? d.select("order_activity", { employee_id: f.employee, order_id: { in: ids } }) : Promise.resolve([]),
      ])
    : [[], []];
  if (f.method) orders = orders.filter((o) => (o.paid_method ?? o.payment_method_selected) === f.method);
  if (f.number) orders = orders.filter((o) => o.order_number === Number(f.number!.replace("#", "")));
  if (f.station) orders = orders.filter((o) => tickets.some((t) => t.order_id === o.id && t.station === f.station));
  if (f.employee) {
    const touched = new Set(acts.map((a) => a.order_id));
    orders = orders.filter((o) => touched.has(o.id));
  }
  return orders.map((o) => ({
    ...o,
    tickets: tickets
      .filter((t) => t.order_id === o.id)
      .map((t) => ({ id: t.id, station: t.station, status: t.status, assigned_employee_id: t.assigned_employee_id })),
  }));
}

export async function orderDetail(id: string) {
  const d = db();
  const order = (await d.select("orders", { id }))[0];
  if (!order) throw new HttpError(404, "Order not found");
  const [items, tickets, activity, employees, payments] = await Promise.all([
    d.select("order_items", { order_id: id }, { order: [{ col: "created_at" }] }),
    d.select("station_tickets", { order_id: id }),
    d.select("order_activity", { order_id: id }, { order: [{ col: "created_at" }] }),
    d.select("employees", {}),
    d.select("payments", { order_id: id }, { order: [{ col: "created_at" }] }),
  ]);
  const names = Object.fromEntries(employees.map((e) => [e.id, e.full_name]));
  const owners = employees.filter((e) => e.active).map((e) => ({ id: e.id, full_name: e.full_name, role: e.role }));
  return { order, items, tickets, activity, names, payments, owners };
}

/** Boss only: change which employee owns an order for sales attribution. Logged. */
export async function setOrderOwner(actor: StaffSession, orderId: string, employeeId: string | null) {
  const d = db();
  const order = (await d.select("orders", { id: orderId }))[0];
  if (!order) throw new HttpError(404, "Order not found");
  if (employeeId && !(await d.select("employees", { id: employeeId }))[0]) throw new HttpError(400, "Unknown employee");
  await d.update("orders", { id: orderId }, { handled_by: employeeId, handled_at: employeeId ? new Date().toISOString() : null });
  await d.insert("order_activity", {
    order_id: orderId,
    ticket_id: null,
    item_id: null,
    employee_id: actor.id,
    action: "ORDER_OWNER_CHANGED",
    from_status: null,
    to_status: null,
    details: `${order.handled_by ?? "none"} → ${employeeId ?? "none"}`,
    created_at: new Date().toISOString(),
  });
  return (await d.select("orders", { id: orderId }))[0];
}

// ───────────────────────────── Overview ─────────────────────────────────────

export async function overview() {
  const d = db();
  const since = localDayStart().toISOString();
  const [orders, tickets, tables, emps, shifts, acts, payments, pendingAll] = await Promise.all([
    d.select("orders", { created_at: { gte: since } }),
    d.select("station_tickets", { created_at: { gte: since } }),
    d.select("dining_tables", { archived_at: null }),
    d.select("employees", { active: true }),
    d.select("employee_shifts", { ended_at: null }),
    d.select("order_activity", { created_at: { gte: since } }, { order: [{ col: "created_at", asc: false }] }),
    d.select("payments", { created_at: { gte: since } }),
    d.select("orders", { payment_status: "PENDING" }),
  ]);
  const signed = (p: { kind: string; amount_cents: number }) => (p.kind === "REFUND" ? -p.amount_cents : p.amount_cents);
  const activeStatuses: Status[] = ["NEW", "ACCEPTED", "PREPARING", "READY"];
  const live = orders.filter((o) => activeStatuses.includes(o.status));
  const sales = orders.filter((o) => o.status !== "CANCELLED");
  const stationStats = (s: Station) => {
    const ts = tickets.filter((t) => t.station === s);
    const done = ts.filter((t) => t.completed_at && t.created_at);
    const avgMs = done.length
      ? done.reduce((sum, t) => sum + (Date.parse(t.ready_at ?? t.completed_at!) - Date.parse(t.created_at)), 0) / done.length
      : null;
    const byStatus = Object.fromEntries(
      (["NEW", "ACCEPTED", "PREPARING", "READY", "COMPLETED"] as Status[]).map((st) => [st, ts.filter((t) => t.status === st).length]),
    );
    return { total: ts.length, byStatus, avgReadyMinutes: avgMs === null ? null : Math.round(avgMs / 60000) };
  };
  const hourly: Record<number, number> = {};
  for (const o of sales) {
    const h = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "2-digit", hourCycle: "h23" }).format(new Date(o.created_at)));
    hourly[h] = (hourly[h] ?? 0) + o.total_cents;
  }
  const names = Object.fromEntries(emps.map((e) => [e.id, e.full_name]));
  return {
    totalOrders: orders.length,
    activeOrders: live.length,
    completedOrders: orders.filter((o) => o.status === "COMPLETED").length,
    cancelledOrders: orders.filter((o) => o.status === "CANCELLED").length,
    salesCents: sales.reduce((s, o) => s + o.total_cents, 0),
    collectedCents: payments.reduce((s, p) => s + signed(p), 0),
    collectedCashCents: payments.filter((p) => p.method === "CASH").reduce((s, p) => s + signed(p), 0),
    collectedCardCents: payments.filter((p) => p.method === "CARD").reduce((s, p) => s + signed(p), 0),
    pendingCount: pendingAll.filter((o) => o.status !== "CANCELLED").length,
    pendingCents: pendingAll.filter((o) => o.status !== "CANCELLED").reduce((s, o) => s + o.total_cents, 0),
    subtotalCents: sales.reduce((s, o) => s + o.subtotal_cents, 0),
    tables: { total: tables.length, active: tables.filter((t) => t.active).length, withOrders: new Set(live.map((o) => o.table_id)).size },
    kitchen: stationStats("KITCHEN"),
    barista: stationStats("BARISTA"),
    hourly,
    staff: emps.map((e) => ({
      id: e.id,
      full_name: e.full_name,
      role: e.role as Role,
      on_shift: shifts.some((s) => s.employee_id === e.id),
      actions: acts.filter((a) => a.employee_id === e.id).length,
    })),
    recentActivity: acts.slice(0, 15).map((a) => ({
      ...a,
      employee_name: a.employee_id ? names[a.employee_id] ?? "—" : "Customer",
      order_number: orders.find((o) => o.id === a.order_id)?.order_number ?? null,
    })),
    liveOrders: live.sort((a, b) => a.created_at.localeCompare(b.created_at)).map((o: Order) => ({
      id: o.id,
      order_number: o.order_number,
      table_name: o.table_name,
      order_type: o.order_type ?? null,
      status: o.status,
      created_at: o.created_at,
      total_cents: o.total_cents,
      payment_status: o.payment_status,
      payment_method_selected: o.payment_method_selected,
    })),
  };
}

export type EmployeeRow = Employee;
