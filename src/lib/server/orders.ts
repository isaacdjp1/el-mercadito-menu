import "server-only";
import { audit } from "./audit";
import { isBarTable, orderTypeBilingual } from "@/lib/order-type";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { MAX_ITEM_QTY, MAX_LINES_PER_ORDER } from "@/lib/config";
import { computeTotals } from "@/lib/pricing";
import { allocateCents, isPromoLive, promoBundlePrice } from "@/lib/promo";
import { randomUUID } from "node:crypto";
import { getSettings } from "./settings";
import { notifyOrder } from "./push";
import { notifyStaff } from "./staff-push";
import { cancelOrderWithReason } from "./order-flow";
import { kitchenPrinterStatus, queueOrderForPrinting, reprintTicket } from "./printing";
import type {
  ModifierGroup,
  ModifierOption,
  Order,
  Product,
  ProductModifierGroup,
  OrderItem,
  SelectedExtra,
  SelectedModifier,
  StaffSession,
  Station,
  StationTicket,
  Status,
  TicketView,
} from "@/lib/types";
import { db } from "./db";
import { HttpError } from "./http";
import type { PlaceOrderInput } from "./db/types";

// ───────────────────────────── Customer order placement ─────────────────────

const extraRef = z.object({
  extraId: z.string().min(1),
  quantity: z.number().int().min(1).max(MAX_ITEM_QTY),
});

export const placeOrderSchema = z
  .object({
    tableCode: z.string().min(4).max(64),
    clientRequestId: z.string().uuid(),
    language: z.enum(["en", "es"]).default("en"),
    customerName: z.string().trim().max(60).optional().nullable(),
    /** Asked only on the BAR QR code; ignored for regular tables. */
    orderType: z.enum(["DINE_IN", "TAKEAWAY"]).optional().nullable(),
    notes: z.string().trim().max(300).optional().nullable(),
    items: z
      .array(
        z.union([
          // A promotion: its product(s) with the customer's choices, priced by the promotion.
          z
            .object({
              promotionId: z.string().min(1),
              quantity: z.number().int().min(1).max(MAX_ITEM_QTY),
              components: z
                .array(z.object({ productId: z.string().min(1), optionIds: z.array(z.string()).max(20).default([]) }).strict())
                .min(1)
                .max(8),
              notes: z.string().trim().max(200).optional().nullable(),
            })
            .strict(),
          // A menu product, optionally with extras attached (per unit).
          z.object({
            productId: z.string().min(1),
            quantity: z.number().int().min(1).max(MAX_ITEM_QTY),
            optionIds: z.array(z.string()).max(20).default([]),
            extras: z.array(extraRef).max(10).default([]),
            notes: z.string().trim().max(200).optional().nullable(),
          }),
          // An extra sold on its own.
          z.object({
            extraId: z.string().min(1),
            quantity: z.number().int().min(1).max(MAX_ITEM_QTY),
            notes: z.string().trim().max(200).optional().nullable(),
          }),
        ]),
      )
      .min(1)
      .max(MAX_LINES_PER_ORDER),
  })
  // The checkout only submits orders: no payment method, card data or tip is
  // accepted from customers. Payment is taken at the counter.
  .strict();
export type PlaceOrderBody = z.infer<typeof placeOrderSchema>;

/**
 * Validates an order against the live menu and computes every price on the
 * server (integer cents). The client only sends ids and quantities; tax is
 * computed here. Nothing about payment is accepted from the customer.
 */
export async function placeOrder(body: PlaceOrderBody) {
  const d = db();
  const table = (await d.select("dining_tables", { code: body.tableCode }))[0];
  if (!table || table.archived_at) throw new HttpError(404, "Unknown table", "TABLE_NOT_FOUND");
  if (!table.active) throw new HttpError(409, "This table is not taking orders", "TABLE_INACTIVE");
  // BAR QR: the customer must say "For Here" or "Takeaway". Regular tables never carry one.
  const bar = isBarTable(table.name);
  if (bar && !body.orderType) throw new HttpError(400, "Choose For Here or Takeaway", "ORDER_TYPE_REQUIRED");
  const orderType = bar ? body.orderType! : null;

  type ProductLine = Extract<(typeof body.items)[number], { productId: string }>;
  type ExtraLine = Extract<(typeof body.items)[number], { extraId: string }>;
  type PromoLine = Extract<(typeof body.items)[number], { promotionId: string }>;
  const productLines = body.items.filter((i): i is ProductLine => "productId" in i);
  const extraLines = body.items.filter((i): i is ExtraLine => "extraId" in i);
  const promoLines = body.items.filter((i): i is PromoLine => "promotionId" in i);
  const promoIds = [...new Set(promoLines.map((l) => l.promotionId))];
  const [promotions, promoLinks] = promoIds.length
    ? await Promise.all([d.select("promotions", { id: { in: promoIds } }), d.select("promotion_products", { promotion_id: { in: promoIds } })])
    : [[], []];
  const productIds = [
    ...new Set([...productLines.map((i) => i.productId), ...promoLines.flatMap((l) => l.components.map((c) => c.productId)), ...promoLinks.map((l) => l.product_id)]),
  ];
  const extraIds = [
    ...new Set([...extraLines.map((i) => i.extraId), ...productLines.flatMap((l) => l.extras.map((x) => x.extraId))]),
  ];
  const [products, links, categories, extras, extraLinks, settings] = await Promise.all([
    productIds.length ? d.select("products", { id: { in: productIds } }) : [],
    productIds.length ? d.select("product_modifier_groups", { product_id: { in: productIds } }) : [],
    d.select("categories", { active: true }),
    extraIds.length ? d.select("extras", { id: { in: extraIds } }) : [],
    extraIds.length ? d.select("extra_links", { extra_id: { in: extraIds } }) : [],
    getSettings(),
  ]);
  const groupIds = [...new Set(links.map((l) => l.group_id))];
  const [groups, options] = groupIds.length
    ? await Promise.all([
        d.select("modifier_groups", { id: { in: groupIds } }),
        d.select("modifier_options", { group_id: { in: groupIds } }),
      ])
    : [[], []];

  const liveExtra = (id: string) => {
    const x = extras.find((e) => e.id === id);
    if (!x || x.archived_at) throw new HttpError(409, "An extra in your order is no longer offered", "EXTRA_GONE");
    if (!x.available) throw new HttpError(409, `${x.name_en} has run out for today`, "EXTRA_UNAVAILABLE");
    return x;
  };
  const liveProduct = (id: string) => {
    const p = products.find((x) => x.id === id);
    if (!p || p.archived_at || !categories.some((c) => c.id === p.category_id))
      throw new HttpError(409, "An item in your order is no longer on the menu", "PRODUCT_GONE");
    if (!p.available) throw new HttpError(409, `${p.name_en} is out of stock`, "PRODUCT_UNAVAILABLE");
    return p;
  };
  const choose = (p: Product, optionIds: string[], excludedGroups: string[] = []) =>
    chooseModifiers(p, optionIds, links, groups, options, excludedGroups);

  const items: PlaceOrderInput["items"] = [];
  for (const line of body.items) {
    if ("promotionId" in line) {
      const promo = promotions.find((x) => x.id === line.promotionId);
      if (!promo || !isPromoLive(promo))
        throw new HttpError(409, "This offer has ended or is not available", "PROMO_UNAVAILABLE");
      const comps = promoLinks.filter((l) => l.promotion_id === promo.id).sort((a, b) => a.sort - b.sort);
      if (!comps.length) throw new HttpError(409, "This offer has no products to order", "PROMO_UNAVAILABLE");
      if (comps.length !== line.components.length || comps.some((c, i) => c.product_id !== line.components[i].productId))
        throw new HttpError(400, "This offer has changed. Please open it again.", "PROMO_CHANGED");
      const prods = comps.map((c) => {
        try {
          return liveProduct(c.product_id);
        } catch (e) {
          throw new HttpError(409, `This offer is not available right now: ${(e as Error).message}`, "PROMO_PRODUCT_UNAVAILABLE");
        }
      });
      const regular = prods.reduce((s, p) => s + p.price_cents, 0);
      const bundle = promoBundlePrice(promo.pricing, promo.pricing_value, regular);
      const shares = allocateCents(bundle, prods.map((p) => p.price_cents));
      const bundleId = randomUUID();
      prods.forEach((p, i) => {
        const modifiers = choose(p, line.components[i].optionIds, comps[i].excluded_group_ids ?? []);
        const unit = shares[i] + modifiers.reduce((s, m) => s + m.price_delta_cents, 0);
        items.push({
          product_id: p.id,
          extra_id: null,
          extras: [],
          station: p.station,
          name_en: p.name_en,
          name_es: p.name_es,
          quantity: line.quantity,
          unit_price_cents: unit,
          line_total_cents: unit * line.quantity,
          modifiers,
          notes: line.notes || null,
          promotion_id: promo.id,
          promotion: {
            id: promo.id,
            bundle: bundleId,
            title_en: promo.title_en,
            title_es: promo.title_es,
            regular_cents: p.price_cents,
            discount_cents: p.price_cents - shares[i],
          },
        });
      });
      continue;
    }
    if ("extraId" in line) {
      const x = liveExtra(line.extraId);
      if (!x.sold_standalone)
        throw new HttpError(400, `${x.name_en} can only be added to a dish`, "EXTRA_NOT_STANDALONE");
      items.push({
        product_id: null,
        extra_id: x.id,
        extras: [],
        station: x.station,
        name_en: x.name_en,
        name_es: x.name_es,
        quantity: line.quantity,
        unit_price_cents: x.price_cents,
        line_total_cents: x.price_cents * line.quantity,
        modifiers: [],
        notes: line.notes || null,
      });
      continue;
    }
    const p = liveProduct(line.productId);
    const modifiers = choose(p, line.optionIds);

    // Attached extras must be linked to this product or its category.
    const seen = new Set<string>();
    const attached: SelectedExtra[] = line.extras.map((ref) => {
      if (seen.has(ref.extraId)) throw new HttpError(400, "Duplicate extra", "BAD_EXTRA");
      seen.add(ref.extraId);
      const x = liveExtra(ref.extraId);
      const ok = extraLinks.some(
        (l) => l.extra_id === x.id && (l.product_id === p.id || l.category_id === p.category_id),
      );
      if (!ok) throw new HttpError(400, `${x.name_en} can't be added to ${p.name_en}`, "BAD_EXTRA");
      return {
        extra_id: x.id,
        name_en: x.name_en,
        name_es: x.name_es,
        quantity: ref.quantity,
        quantity_included: x.quantity_included,
        unit_price_cents: x.price_cents,
      };
    });

    const unit =
      p.price_cents +
      modifiers.reduce((s, m) => s + m.price_delta_cents, 0) +
      attached.reduce((s, x) => s + x.unit_price_cents * x.quantity, 0);
    items.push({
      product_id: p.id,
      extra_id: null,
      extras: attached,
      station: p.station,
      name_en: p.name_en,
      name_es: p.name_es,
      quantity: line.quantity,
      unit_price_cents: unit,
      line_total_cents: unit * line.quantity,
      modifiers,
      notes: line.notes || null,
    });
  }

  const subtotal = items.reduce((s, i) => s + i.line_total_cents, 0);
  // Exact total (subtotal + tax). Cash rounding and any terminal tip are applied
  // only when the cashier records the payment.
  const totals = computeTotals(subtotal, settings.tax_rate_bps, "CARD", null);
  const { order, duplicate } = await d.placeOrder({
    order: {
      table_id: table.id,
      table_name: table.name,
      customer_name: body.customerName || null,
      notes: body.notes || null,
      language: body.language,
      subtotal_cents: totals.subtotalCents,
      tax_cents: totals.taxCents,
      tip_cents: totals.tipCents,
      tip_percent: totals.tipPercent,
      rounding_cents: totals.roundingCents,
      total_cents: totals.totalCents,
      tax_rate_bps: settings.tax_rate_bps,
      payment_method_selected: null,
      public_token: randomBytes(18).toString("base64url"),
      client_request_id: body.clientRequestId,
      order_type: orderType,
    },
    items,
  });
  // Kitchen receives its ticket automatically (no Accept button) and it goes to
  // the kitchen printer. Both are idempotent, so a retried request is harmless.
  await autoReceiveKitchen(order.id);
  await queueOrderForPrinting(order.id);
  if (!duplicate)
    for (const station of new Set(items.map((i) => i.station)))
      notifyStaff({ station }, { kind: "new", station, order: order.order_number, table: orderType ? `${table.name} · ${orderTypeBilingual(orderType)}` : table.name });
  return { orderId: order.id, orderNumber: order.order_number, businessDate: order.business_date, token: order.public_token, duplicate };
}

/**
 * Validates the customer's choices for one product against the live menu:
 * options must belong to the product's groups, not be excluded for it, be
 * available, and respect each group's minimum and maximum. An optional
 * group left empty that has a "none" label adds that line ("No protein"),
 * so the kitchen knows nothing was wanted.
 */
export function chooseModifiers(
  p: Product,
  optionIds: string[],
  links: ProductModifierGroup[],
  groups: ModifierGroup[],
  options: ModifierOption[],
  excludedGroups: string[] = [],
): SelectedModifier[] {
  const productLinks = links.filter((l) => l.product_id === p.id && !excludedGroups.includes(l.group_id));
  const productGroups = productLinks
    .sort((a, b) => a.sort - b.sort)
    .map((l) => groups.find((g) => g.id === l.group_id))
    .filter((g): g is ModifierGroup => !!g);
  const chosen = [...new Set(optionIds)].map((oid) => {
    const o = options.find((x) => x.id === oid);
    const link = o && productLinks.find((l) => l.group_id === o.group_id);
    if (!o || !link || (link.excluded_option_ids ?? []).includes(o.id))
      throw new HttpError(400, `Invalid option for ${p.name_en}`, "BAD_OPTION");
    if (o.archived_at) throw new HttpError(409, `${o.name_en} is no longer offered`, "OPTION_UNAVAILABLE");
    if (!o.available) throw new HttpError(409, `${o.name_en} is unavailable today`, "OPTION_UNAVAILABLE");
    return o;
  });
  const modifiers: SelectedModifier[] = [];
  for (const g of productGroups) {
    const sel = chosen.filter((o) => o.group_id === g.id);
    if (sel.length < g.min_select) throw new HttpError(400, `Choose ${g.name_en} for ${p.name_en}`, "MISSING_OPTION");
    if (sel.length > g.max_select) throw new HttpError(400, `Too many choices for ${g.name_en}`, "TOO_MANY_OPTIONS");
    const base = { group_id: g.id, group_name_en: g.name_en, group_name_es: g.name_es, kind: g.kind };
    for (const o of sel)
      modifiers.push({ ...base, option_id: o.id, name_en: o.name_en, name_es: o.name_es, price_delta_cents: o.price_delta_cents });
    if (!sel.length && g.none_label_en)
      modifiers.push({ ...base, option_id: "none", name_en: g.none_label_en, name_es: g.none_label_es || g.none_label_en, price_delta_cents: 0, none: true });
  }
  return modifiers;
}

/** What a customer may see about their own order (token-gated). */
export async function getCustomerOrder(id: string, token: string) {
  const d = db();
  const order = (await d.select("orders", { id }))[0];
  if (!order || order.public_token !== token) throw new HttpError(404, "Order not found");
  const [items, tickets] = await Promise.all([
    d.select("order_items", { order_id: id }, { order: [{ col: "created_at" }] }),
    d.select("station_tickets", { order_id: id }),
  ]);
  const autoTickets = new Set(tickets.filter((t) => isAutoReceived(t) && !order.accepted_at).map((t) => t.id));
  return {
    order: {
      id: order.id,
      order_number: order.order_number,
      table_name: order.table_name,
      order_type: order.order_type ?? null,
      status: order.status,
      created_at: order.created_at,
      subtotal_cents: order.subtotal_cents,
      tax_cents: order.tax_cents,
      tax_rate_bps: order.tax_rate_bps,
      /** Paid in cash with "No tax (0%)" (amount and reason stay staff-only). */
      tax_waived: (order.tax_waived_cents ?? 0) > 0,
      tip_cents: order.tip_cents,
      rounding_cents: order.rounding_cents,
      total_cents: order.total_cents,
      payment_method_selected: order.payment_method_selected,
      payment_status: order.payment_status,
      paid_method: order.paid_method,
      paid_at: order.paid_at,
      notes: order.notes,
      customer_name: order.customer_name,
      accepted_at: order.accepted_at ?? null,
      prep_minutes: order.prep_minutes ?? null,
      prep_started_at: order.prep_started_at ?? null,
      ready_at: order.ready_at,
      completed_at: order.completed_at,
      cancelled_at: order.cancelled_at,
    },
    tickets: tickets.map((t) => ({ station: t.station, status: customerStatus(t, order.accepted_at ?? null) })),
    items: items.map((i) => ({
      id: i.id,
      name_en: i.name_en,
      name_es: i.name_es,
      quantity: i.quantity,
      line_total_cents: i.line_total_cents,
      modifiers: i.modifiers,
      extras: i.extras ?? [],
      notes: i.notes,
      station: i.station,
      status: i.status === "ACCEPTED" && autoTickets.has(i.ticket_id) ? ("NEW" as const) : i.status,
    })),
  };
}

/**
 * A kitchen ticket the kitchen received automatically is not an acceptance of
 * the order: until the counter accepts it (or the kitchen finishes), the
 * customer still sees it as received / new.
 */
function customerStatus(t: StationTicket, orderAcceptedAt: string | null): Status {
  return isAutoReceived(t) && !orderAcceptedAt ? "NEW" : t.status;
}

// ───────────────────────────── Station boards ───────────────────────────────

const ACTIVE: Status[] = ["NEW", "ACCEPTED", "PREPARING", "READY"];

/** Kitchen ticket received automatically, not yet worked on (no employee accepted it). */
export function isAutoReceived(t: Pick<StationTicket, "station" | "status" | "accepted_by">) {
  return t.station === "KITCHEN" && t.status === "ACCEPTED" && !t.accepted_by;
}

/**
 * The kitchen never presses Accept: its ticket is received the moment the
 * order is placed. Conditional (NEW and never accepted), so it runs once per
 * ticket however often it is called, and historical tickets are not touched.
 * The customer's order is NOT accepted by this (that stays the counter's job).
 */
export async function autoReceiveKitchen(orderId: string) {
  const d = db();
  const now = new Date().toISOString();
  const won = await d.update("station_tickets", { order_id: orderId, station: "KITCHEN", status: "NEW", accepted_at: null }, { status: "ACCEPTED", accepted_at: now });
  for (const t of won) {
    await d.update("order_items", { ticket_id: t.id, status: "NEW" }, { status: "ACCEPTED", accepted_at: now });
    await log({ order_id: t.order_id, ticket_id: t.id, employee_id: null, action: "TICKET_AUTO_RECEIVED", from_status: "NEW", to_status: "ACCEPTED", details: "Kitchen received it automatically" });
  }
  return won.length;
}

export async function getStationBoard(station: Station) {
  const d = db();
  if (station === "KITCHEN") {
    // Safety net: a kitchen ticket from the last 12 h still waiting as NEW
    // (placed before this version, or the server stopped mid-request).
    const recent = new Date(Date.now() - 12 * 3_600_000).toISOString();
    const waiting = await d.select("station_tickets", { station: "KITCHEN", status: "NEW", created_at: { gte: recent } });
    for (const orderId of new Set(waiting.map((t) => t.order_id))) await autoReceiveKitchen(orderId);
  }
  const since = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  const [active, done] = await Promise.all([
    d.select("station_tickets", { station, status: { in: ACTIVE } }, { order: [{ col: "created_at" }] }),
    d.select(
      "station_tickets",
      { station, status: "COMPLETED", completed_at: { gte: since } },
      { order: [{ col: "completed_at", asc: false }], limit: 30 },
    ),
  ]);
  const tickets = [...active, ...done];
  const orderIds = [...new Set(tickets.map((t) => t.order_id))];
  const [items, orders, employees] = await Promise.all([
    orderIds.length ? d.select("order_items", { order_id: { in: orderIds }, station }) : [],
    orderIds.length ? d.select("orders", { id: { in: orderIds } }) : [],
    d.select("employees", {}),
  ]);
  const views: TicketView[] = tickets.map((t) => {
    const o = orders.find((x) => x.id === t.order_id);
    return {
      ...t,
      items: items
        .filter((i) => i.ticket_id === t.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
      order_notes: o?.notes ?? null,
      customer_name: o?.customer_name ?? null,
      payment_method_selected: o?.payment_method_selected ?? null,
      payment_status: o?.payment_status ?? "PENDING",
      paid_method: o?.paid_method ?? null,
      order_type: o?.order_type ?? null,
      order_status: o?.status ?? t.status,
      order_accepted_at: o?.accepted_at ?? null,
      prep_minutes: o?.prep_minutes ?? null,
      prep_started_at: o?.prep_started_at ?? null,
    };
  });
  return {
    tickets: views,
    employees: employees.map((e) => ({ id: e.id, full_name: e.full_name, role: e.role, active: e.active })),
    ...(station === "KITCHEN" ? { printers: await kitchenPrinterStatus() } : {}),
  };
}

// ───────────────────────────── Workflow transitions ─────────────────────────

const STATION_ROLE = { KITCHEN: "KITCHEN", BARISTA: "BARISTA" } as const;

function assertStationAccess(staff: StaffSession, station: Station) {
  if (staff.role !== "ADMIN" && staff.role !== STATION_ROLE[station])
    throw new HttpError(403, `Only ${station.toLowerCase()} staff can work this ticket`);
}

async function employeeName(id: string | null) {
  if (!id) return "nobody";
  return (await db().select("employees", { id }))[0]?.full_name ?? "another employee";
}

/** The assignee owns the ticket; others need reassignment rights (or admin). */
async function assertOwner(staff: StaffSession, t: StationTicket) {
  if (!t.assigned_employee_id) throw new HttpError(409, "Accept this ticket first", "NOT_ACCEPTED");
  if (t.assigned_employee_id !== staff.id && staff.role !== "ADMIN")
    throw new HttpError(
      409,
      `This ticket is assigned to ${await employeeName(t.assigned_employee_id)}. Ask for it to be reassigned.`,
      "ASSIGNED_TO_OTHER",
    );
}

async function log(
  a: Partial<{
    order_id: string;
    ticket_id: string | null;
    item_id: string | null;
    employee_id: string | null;
    action: string;
    from_status: Status | null;
    to_status: Status | null;
    details: string | null;
  }>,
) {
  await db().insert("order_activity", {
    ticket_id: null,
    item_id: null,
    employee_id: null,
    from_status: null,
    to_status: null,
    details: null,
    ...a,
  });
}

async function loadTicket(id: string) {
  const t = (await db().select("station_tickets", { id }))[0];
  if (!t) throw new HttpError(404, "Ticket not found");
  return t;
}

export type TicketAction = "accept" | "start" | "ready_all" | "complete" | "reassign" | "ready" | "reprint" | "reopen";

export async function ticketAction(
  staff: StaffSession,
  ticketId: string,
  action: TicketAction,
  opts: { toEmployeeId?: string; reason?: string } = {},
) {
  const d = db();
  const t = await loadTicket(ticketId);
  assertStationAccess(staff, t.station);
  if (t.status === "CANCELLED") throw new HttpError(409, "This order was cancelled", "ORDER_CANCELLED");
  const now = new Date().toISOString();

  if (action === "reopen") {
    await reopenKitchenTicket(staff, t, opts.reason ?? "");
    return;
  }

  if (action === "reprint") {
    await reprintTicket(staff, t.id);
    return;
  }

  if (action === "ready") {
    // Kitchen: the one button. Any kitchen employee (no ownership), one winner.
    if (t.station !== "KITCHEN") throw new HttpError(400, "The Barista keeps its own workflow", "KITCHEN_ONLY");
    if (t.status === "READY" || t.status === "COMPLETED")
      throw new HttpError(409, `Already marked ready${t.assigned_employee_id ? ` by ${await employeeName(t.assigned_employee_id)}` : ""}`, "ALREADY_READY");
    const won = await d.update(
      "station_tickets",
      { id: t.id, status: t.status },
      {
        status: "READY",
        ready_at: now,
        assigned_employee_id: t.assigned_employee_id ?? staff.id,
        accepted_at: t.accepted_at ?? now,
        started_at: t.started_at ?? t.accepted_at ?? now,
        started_by: t.started_by ?? staff.id,
        completed_at: null,
        completed_by: null,
      },
    );
    if (!won.length) {
      const again = await loadTicket(t.id);
      throw new HttpError(409, again.status === "CANCELLED" ? "This order was cancelled" : `Already marked ready by ${await employeeName(again.assigned_employee_id)}`, again.status === "CANCELLED" ? "ORDER_CANCELLED" : "ALREADY_READY");
    }
    const items = await d.update(
      "order_items",
      { ticket_id: t.id, status: { in: ["NEW", "ACCEPTED", "PREPARING"] } },
      { status: "READY", ready_by: staff.id, ready_at: now },
    );
    for (const i of items) if (!i.started_at) await d.update("order_items", { id: i.id, started_at: null }, { started_at: t.accepted_at ?? now, prepared_by: staff.id });
    await log({ order_id: t.order_id, ticket_id: t.id, employee_id: staff.id, action: "TICKET_READY", from_status: t.status, to_status: "READY", details: `${items.length} item(s)` });
    const owned = await d.update("orders", { id: t.order_id, handled_by: null }, { handled_by: staff.id, handled_at: now });
    if (owned.length) await log({ order_id: t.order_id, ticket_id: t.id, employee_id: staff.id, action: "ORDER_OWNER_SET" });
    await recomputeOrder(t.order_id, staff.id);
    return;
  }

  if (action === "accept") {
    if (t.status !== "NEW" || t.assigned_employee_id)
      throw new HttpError(
        409,
        `Already accepted by ${await employeeName(t.assigned_employee_id)}`,
        "ALREADY_ACCEPTED",
      );
    // Conditional update: only one employee can win a race to accept.
    const won = await d.update(
      "station_tickets",
      { id: t.id, status: "NEW", assigned_employee_id: null },
      { status: "ACCEPTED", assigned_employee_id: staff.id, accepted_by: staff.id, accepted_at: now },
    );
    if (!won.length) throw new HttpError(409, "Someone else just accepted this ticket", "ALREADY_ACCEPTED");
    await d.update(
      "order_items",
      { ticket_id: t.id, status: "NEW" },
      { status: "ACCEPTED", accepted_by: staff.id, accepted_at: now },
    );
    await log({ order_id: t.order_id, ticket_id: t.id, employee_id: staff.id, action: "TICKET_ACCEPTED", from_status: "NEW", to_status: "ACCEPTED" });
    // Sales attribution: the first employee to accept any ticket of the order
    // owns it. Conditional on handled_by IS NULL, so a second station accepting
    // its own ticket never changes the owner (and a race has one winner).
    const owned = await d.update("orders", { id: t.order_id, handled_by: null }, { handled_by: staff.id, handled_at: now });
    if (owned.length) await log({ order_id: t.order_id, ticket_id: t.id, employee_id: staff.id, action: "ORDER_OWNER_SET", from_status: null, to_status: null });
  } else if (action === "reassign") {
    if (!staff.can_reassign && staff.role !== "ADMIN")
      throw new HttpError(403, "You do not have reassignment permission");
    const target = opts.toEmployeeId
      ? (await d.select("employees", { id: opts.toEmployeeId, active: true }))[0]
      : null;
    if (!target || (target.role !== STATION_ROLE[t.station] && target.role !== "ADMIN"))
      throw new HttpError(400, "Pick an active employee of this station");
    await d.update("station_tickets", { id: t.id }, { assigned_employee_id: target.id });
    if (target.id !== staff.id) {
      const o = (await d.select("orders", { id: t.order_id }))[0];
      if (o) notifyStaff({ employeeId: target.id }, { kind: "assigned", station: t.station, order: o.order_number, table: o.table_name });
    }
    await log({
      order_id: t.order_id,
      ticket_id: t.id,
      employee_id: staff.id,
      action: "TICKET_REASSIGNED",
      details: `${await employeeName(t.assigned_employee_id)} → ${target.full_name}`,
    });
  } else if (action === "start") {
    await assertOwner(staff, t);
    if (t.status !== "ACCEPTED") throw new HttpError(409, `Ticket is ${t.status}, cannot start`);
    await d.update("station_tickets", { id: t.id, status: "ACCEPTED" }, { status: "PREPARING", started_by: staff.id, started_at: now });
    await d.update("order_items", { ticket_id: t.id, status: "ACCEPTED" }, { status: "PREPARING", prepared_by: staff.id, started_at: now });
    await log({ order_id: t.order_id, ticket_id: t.id, employee_id: staff.id, action: "TICKET_STARTED", from_status: "ACCEPTED", to_status: "PREPARING" });
  } else if (action === "ready_all") {
    await assertOwner(staff, t);
    const items = await d.select("order_items", { ticket_id: t.id, status: { in: ["ACCEPTED", "PREPARING"] } });
    for (const i of items) await setItem(staff, i, "READY", now);
  } else if (action === "complete") {
    // Kitchen "Picked up" is optional and open to any kitchen employee.
    if (t.station !== "KITCHEN") await assertOwner(staff, t);
    else if (t.status !== "READY") throw new HttpError(409, t.status === "COMPLETED" ? "Already picked up" : "Mark it ready first", "NOT_READY");
    const items = await d.select("order_items", { ticket_id: t.id });
    const notReady = items.filter((i) => !["READY", "COMPLETED", "CANCELLED"].includes(i.status));
    if (notReady.length)
      throw new HttpError(409, `${notReady.length} item(s) are not ready yet`, "NOT_READY");
    for (const i of items.filter((x) => x.status === "READY")) await setItem(staff, i, "COMPLETED", now);
  }
  await recompute(t.id, staff.id);
}

export type ItemAction = "start" | "ready" | "complete";

export async function itemAction(staff: StaffSession, itemId: string, action: ItemAction) {
  const d = db();
  const item = (await d.select("order_items", { id: itemId }))[0];
  if (!item) throw new HttpError(404, "Item not found");
  const t = await loadTicket(item.ticket_id);
  assertStationAccess(staff, t.station);
  await assertOwner(staff, t);
  const now = new Date().toISOString();
  const allowedFrom: Record<ItemAction, Status[]> = {
    start: ["ACCEPTED"],
    ready: ["ACCEPTED", "PREPARING"],
    complete: ["READY"],
  };
  if (!allowedFrom[action].includes(item.status))
    throw new HttpError(409, `Item is ${item.status}; cannot ${action}`);
  const to: Status = action === "start" ? "PREPARING" : action === "ready" ? "READY" : "COMPLETED";
  await setItem(staff, item, to, now);
  await recompute(t.id, staff.id);
}

async function setItem(staff: StaffSession, item: OrderItem, to: Status, now: string) {
  const patch: Partial<OrderItem> = { status: to };
  if (to === "PREPARING") Object.assign(patch, { prepared_by: staff.id, started_at: now });
  if (to === "READY") {
    Object.assign(patch, { ready_by: staff.id, ready_at: now });
    if (!item.started_at) Object.assign(patch, { prepared_by: staff.id, started_at: now });
  }
  if (to === "COMPLETED") Object.assign(patch, { completed_by: staff.id, completed_at: now });
  const updated = await db().update("order_items", { id: item.id, status: item.status }, patch);
  if (!updated.length) throw new HttpError(409, "This item was just updated by someone else");
  await log({
    order_id: item.order_id,
    ticket_id: item.ticket_id,
    item_id: item.id,
    employee_id: staff.id,
    action: `ITEM_${to}`,
    from_status: item.status,
    to_status: to,
    details: `${item.quantity}× ${item.name_en}`,
  });
}

const rank: Record<Status, number> = { NEW: 0, ACCEPTED: 1, PREPARING: 2, READY: 3, COMPLETED: 4, CANCELLED: -1 };

/** Derives ticket status from its items, then master order status from tickets. */
async function recompute(ticketId: string, employeeId: string | null) {
  const d = db();
  const t = await loadTicket(ticketId);
  const items = (await d.select("order_items", { ticket_id: ticketId })).filter((i) => i.status !== "CANCELLED");
  const now = new Date().toISOString();
  let next: Status = t.status;
  if (items.length && items.every((i) => i.status === "COMPLETED")) next = "COMPLETED";
  else if (items.length && items.every((i) => rank[i.status] >= rank.READY)) next = "READY";
  else if (items.some((i) => rank[i.status] >= rank.PREPARING)) next = "PREPARING";
  if (next !== t.status && t.status !== "CANCELLED") {
    const patch: Partial<StationTicket> = { status: next };
    if (next === "PREPARING" && !t.started_at) Object.assign(patch, { started_at: now, started_by: employeeId });
    if (next === "READY" || next === "COMPLETED") Object.assign(patch, { ready_at: t.ready_at ?? now });
    if (next === "COMPLETED") Object.assign(patch, { completed_at: now, completed_by: employeeId });
    if (next === "PREPARING" || next === "READY") Object.assign(patch, { completed_at: null, completed_by: null });
    await d.update("station_tickets", { id: t.id }, patch);
    await log({ order_id: t.order_id, ticket_id: t.id, employee_id: employeeId, action: `TICKET_${next}`, from_status: t.status, to_status: next });
  }
  await recomputeOrder(t.order_id, employeeId);
}

/**
 * Boss-only correction of an accidental kitchen READY (or Picked up): the
 * ticket goes back to the kitchen queue as received, its items back to
 * received, and the order status is recomputed (it steps back from Ready).
 * Kitchen employees cannot do this. Payments, totals and sales attribution
 * are not touched. Recorded in the order history and the staff audit log.
 */
const REOPEN_WINDOW_MS = 12 * 3600_000;
async function reopenKitchenTicket(staff: StaffSession, t: StationTicket, reason: string) {
  if (staff.role !== "ADMIN") throw new HttpError(403, "Only the Boss can undo READY", "BOSS_ONLY");
  if (t.station !== "KITCHEN") throw new HttpError(400, "Only kitchen tickets can be reopened", "KITCHEN_ONLY");
  if (t.status !== "READY" && t.status !== "COMPLETED") throw new HttpError(409, "This ticket is not marked ready", "NOT_READY");
  const why = reason.trim();
  if (why.length < 3 || why.length > 200) throw new HttpError(400, "Please give a short reason (3–200 characters)", "REASON_REQUIRED");
  if (!t.ready_at || Date.now() - Date.parse(t.ready_at) > REOPEN_WINDOW_MS)
    throw new HttpError(409, "Only tickets marked ready in the last 12 hours can be reopened", "TOO_OLD");
  const d = db();
  const order = (await d.select("orders", { id: t.order_id }))[0];
  if (!order || order.status === "CANCELLED") throw new HttpError(409, "This order was cancelled", "ORDER_CANCELLED");
  // Conditional on the status we read: a double tap reopens once.
  const won = await d.update(
    "station_tickets",
    { id: t.id, status: t.status },
    { status: "ACCEPTED", ready_at: null, completed_at: null, completed_by: null, assigned_employee_id: null, started_at: null, started_by: null },
  );
  if (!won.length) throw new HttpError(409, "This ticket was already changed — refresh", "ALREADY_CHANGED");
  const items = await d.update(
    "order_items",
    { ticket_id: t.id, status: { in: ["READY", "COMPLETED"] } },
    { status: "ACCEPTED", ready_by: null, ready_at: null, completed_by: null, completed_at: null },
  );
  await log({ order_id: t.order_id, ticket_id: t.id, employee_id: staff.id, action: "TICKET_REOPENED", from_status: t.status, to_status: "ACCEPTED", details: why });
  await audit(staff.id, staff.id, "KITCHEN_READY_UNDONE", { ticket_id: t.id, order_number: order.order_number, from: t.status, items: items.length, reason: why });
  await recomputeOrder(t.order_id, staff.id);
}

async function recomputeOrder(orderId: string, employeeId: string | null) {
  const d = db();
  const order = (await d.select("orders", { id: orderId }))[0];
  if (!order || order.status === "CANCELLED") return;
  const tickets = (await d.select("station_tickets", { order_id: orderId })).filter((t) => t.status !== "CANCELLED");
  // A kitchen ticket received automatically counts as NEW here: only the
  // counter, or real progress (ready), moves the customer's order on.
  const r = (t: StationTicket) => (isAutoReceived(t) ? rank.NEW : rank[t.status]);
  const min = Math.min(...tickets.map(r));
  const max = Math.max(...tickets.map(r));
  let next: Status;
  if (min === rank.COMPLETED) next = "COMPLETED";
  else if (min >= rank.READY) next = "READY";
  else if (max >= rank.PREPARING) next = "PREPARING";
  else if (max >= rank.ACCEPTED) next = "ACCEPTED";
  else next = "NEW";
  // Accepted at the counter before any station took its ticket.
  if (next === "NEW" && order.accepted_at) next = "ACCEPTED";
  if (next === order.status) return;
  const now = new Date().toISOString();
  const patch: Partial<Order> = { status: next };
  if (next === "READY") patch.ready_at = order.ready_at ?? now;
  // Only a Boss correction (undo READY) moves an order back.
  if (rank[next] < rank.READY && (order.ready_at || order.completed_at)) Object.assign(patch, { ready_at: null, completed_at: null });
  if (next === "COMPLETED") Object.assign(patch, { completed_at: now, ready_at: order.ready_at ?? now });
  // A station accepting its ticket also accepts the order (once) and starts the estimate.
  if (rank[next] >= rank.ACCEPTED && !order.accepted_at) {
    const { default_prep_minutes } = await getSettings();
    Object.assign(patch, {
      accepted_at: now,
      accepted_by: employeeId,
      prep_minutes: order.prep_minutes ?? default_prep_minutes,
      prep_started_at: order.prep_started_at ?? now,
    });
  }
  // Conditional on the status we read: concurrent recomputes write once.
  const won = await d.update("orders", { id: orderId, status: order.status }, patch);
  if (!won.length) return;
  await log({ order_id: orderId, employee_id: employeeId, action: `ORDER_${next}`, from_status: order.status, to_status: next });
  // From NEW the customer hears the step actually reached (the kitchen's
  // READY can move a mixed order straight to "being prepared").
  if (order.status === "NEW" && next === "ACCEPTED") notifyOrder(orderId, "accepted");
  else if (next === "PREPARING") notifyOrder(orderId, "preparing");
  else if (next === "READY") notifyOrder(orderId, "ready");
  else if (next === "COMPLETED") notifyOrder(orderId, "completed");
}

/** Boss cancellation from Admin → Orders: same rules and history as the counter. */
export async function cancelOrder(staff: StaffSession, orderId: string, reason: string) {
  return cancelOrderWithReason(staff, orderId, reason);
}
