import "server-only";
import { z } from "zod";
import type { Product, StaffSession, Station } from "@/lib/types";
import { audit } from "./audit";
import { changedFields } from "./admin";
import { db } from "./db";
import { HttpError } from "./http";

/**
 * Station menu management for Kitchen and Barista staff (the Boss can use it
 * for either station). Every rule is enforced here:
 * - availability of products, options and extras: only for your station;
 * - new products: only for your station, only with `can_manage_products`;
 * - editing or removing a product: only products created by station staff
 *   for your station (the Boss's menu, prices included, stays the Boss's).
 */

export function stationFor(staff: StaffSession, requested?: string | null): Station {
  if (staff.role === "KITCHEN") return "KITCHEN";
  if (staff.role === "BARISTA") return "BARISTA";
  return requested === "KITCHEN" ? "KITCHEN" : "BARISTA";
}

function assertStation(staff: StaffSession, station: Station) {
  if (staff.role !== "ADMIN" && stationFor(staff) !== station)
    throw new HttpError(403, "That belongs to the other station", "WRONG_STATION");
}

/** Products created by station staff (not the Boss, not the seeded menu) may be edited by that station. */
async function staffEditable(products: Product[]) {
  const creatorIds = [...new Set(products.map((p) => p.created_by).filter((x): x is string => !!x))];
  const creators = creatorIds.length ? await db().select("employees", { id: { in: creatorIds } }) : [];
  return (p: Product) => !!p.created_by && creators.some((e) => e.id === p.created_by && e.role !== "ADMIN");
}

export async function stationCatalog(staff: StaffSession, station: Station) {
  assertStation(staff, station);
  const d = db();
  const [categories, products, links, groups, options, extras] = await Promise.all([
    d.select("categories", { active: true }, { order: [{ col: "sort" }] }),
    d.select("products", { archived_at: null, station }, { order: [{ col: "sort" }] }),
    d.select("product_modifier_groups", {}, { order: [{ col: "sort" }] }),
    d.select("modifier_groups", {}, { order: [{ col: "sort" }] }),
    d.select("modifier_options", {}, { order: [{ col: "sort" }] }),
    d.select("extras", { archived_at: null, station }, { order: [{ col: "sort" }] }),
  ]);
  const editable = await staffEditable(products);
  const ids = new Set(products.map((p) => p.id));
  const stationGroupIds = new Set(links.filter((l) => ids.has(l.product_id)).map((l) => l.group_id));
  const canEdit = staff.role === "ADMIN" || staff.can_manage_products;
  return {
    station,
    canCreate: canEdit,
    /** Names and descriptions (EN/ES) of every product of this station. */
    canEditText: canEdit,
    /** Prices: the Boss, or staff the Boss allowed. */
    canEditPrices: staff.role === "ADMIN" || staff.can_edit_prices,
    categories: categories.map((c) => ({ id: c.id, name_en: c.name_en, name_es: c.name_es })),
    products: products.map((p) => ({
      ...p,
      group_ids: links.filter((l) => l.product_id === p.id).map((l) => l.group_id),
      editable: canEdit && (staff.role === "ADMIN" || editable(p)),
    })),
    /** Option groups used by this station's products: options can be switched on/off here. */
    groups: groups
      .filter((g) => stationGroupIds.has(g.id))
      .map((g) => ({ ...g, options: options.filter((o) => o.group_id === g.id && !o.archived_at) })),
    /** Every group, for linking to a new product (names only). */
    allGroups: groups.map((g) => ({ id: g.id, name_en: g.name_en, name_es: g.name_es, min_select: g.min_select })),
    extras,
  };
}

export async function setProductAvailable(staff: StaffSession, id: string, available: boolean) {
  const d = db();
  const p = (await d.select("products", { id, archived_at: null }))[0];
  if (!p) throw new HttpError(404, "Product not found");
  assertStation(staff, p.station);
  const [row] = await d.update("products", { id }, { available, updated_by: staff.id });
  await audit(staff.id, staff.id, available ? "PRODUCT_AVAILABLE" : "PRODUCT_UNAVAILABLE", { product: id, name: p.name_en });
  return row;
}

export async function setOptionAvailable(staff: StaffSession, id: string, available: boolean) {
  const d = db();
  const o = (await d.select("modifier_options", { id }))[0];
  if (!o) throw new HttpError(404, "Option not found");
  if (staff.role !== "ADMIN") {
    const station = stationFor(staff);
    const links = await d.select("product_modifier_groups", { group_id: o.group_id });
    const products = links.length ? await d.select("products", { id: { in: links.map((l) => l.product_id) }, archived_at: null }) : [];
    if (!products.some((p) => p.station === station))
      throw new HttpError(403, "That option belongs to the other station", "WRONG_STATION");
  }
  const [row] = await d.update("modifier_options", { id }, { available });
  await audit(staff.id, staff.id, available ? "OPTION_AVAILABLE" : "OPTION_UNAVAILABLE", { option: id, name: o.name_en });
  return row;
}

export async function setExtraAvailable(staff: StaffSession, id: string, available: boolean) {
  const d = db();
  const x = (await d.select("extras", { id, archived_at: null }))[0];
  if (!x) throw new HttpError(404, "Extra not found");
  assertStation(staff, x.station);
  const [row] = await d.update("extras", { id }, { available });
  await audit(staff.id, staff.id, available ? "EXTRA_AVAILABLE" : "EXTRA_UNAVAILABLE", { extra: id, name: x.name_en });
  return row;
}

export const stationProductSchema = z
  .object({
    category_id: z.string().min(1),
    name_en: z.string().trim().min(1).max(80),
    name_es: z.string().trim().min(1).max(80),
    description_en: z.string().trim().max(400).nullable().optional(),
    description_es: z.string().trim().max(400).nullable().optional(),
    price_cents: z.number().int().min(0).max(100000),
    image_url: z.string().trim().max(500).nullable().optional(),
    available: z.boolean(),
    group_ids: z.array(z.string()).max(12).default([]),
    /** Only the Boss may pick the other station. */
    station: z.enum(["KITCHEN", "BARISTA"]).optional(),
  })
  .strict();

async function checkRefs(body: z.infer<typeof stationProductSchema>) {
  const d = db();
  const cat = (await d.select("categories", { id: body.category_id, active: true }))[0];
  if (!cat) throw new HttpError(400, "Choose a category from the menu", "BAD_CATEGORY");
  const ids = [...new Set(body.group_ids)];
  if (ids.length && (await d.select("modifier_groups", { id: { in: ids } })).length !== ids.length)
    throw new HttpError(400, "Unknown option group", "BAD_GROUP");
  if (body.image_url && !/^(\/uploads\/|https:\/\/)/.test(body.image_url))
    throw new HttpError(400, "Upload the photo with the photo button", "BAD_IMAGE");
  return ids;
}

export async function createStationProduct(staff: StaffSession, body: z.infer<typeof stationProductSchema>) {
  if (staff.role !== "ADMIN" && !staff.can_manage_products)
    throw new HttpError(403, "The Boss hasn't allowed you to add products", "PRODUCTS_FORBIDDEN");
  const station = staff.role === "ADMIN" ? (body.station ?? "BARISTA") : stationFor(staff);
  if (body.station && body.station !== station) throw new HttpError(403, "You can only add products to your station", "WRONG_STATION");
  const groupIds = await checkRefs(body);
  const d = db();
  const siblings = await d.select("products", { category_id: body.category_id });
  const [row] = await d.insert("products", {
    category_id: body.category_id,
    name_en: body.name_en,
    name_es: body.name_es,
    description_en: body.description_en || null,
    description_es: body.description_es || null,
    price_cents: body.price_cents,
    image_url: body.image_url || null,
    station,
    available: body.available,
    popular: false,
    sort: siblings.length,
    archived_at: null,
    created_by: staff.id,
    updated_by: staff.id,
  });
  if (groupIds.length)
    await d.insert("product_modifier_groups", groupIds.map((g, i) => ({ product_id: row.id, group_id: g, sort: i, excluded_option_ids: [] })));
  await audit(staff.id, staff.id, "PRODUCT_CREATED", { product: row.id, name: row.name_en, station, price_cents: row.price_cents });
  return row;
}

async function loadOwnProduct(staff: StaffSession, id: string) {
  const d = db();
  const p = (await d.select("products", { id, archived_at: null }))[0];
  if (!p) throw new HttpError(404, "Product not found");
  assertStation(staff, p.station);
  if (staff.role !== "ADMIN") {
    if (!staff.can_manage_products) throw new HttpError(403, "The Boss hasn't allowed you to edit products", "PRODUCTS_FORBIDDEN");
    if (!(await staffEditable([p]))(p))
      throw new HttpError(403, "Only the Boss can change this product. You can switch its availability.", "PRODUCT_LOCKED");
  }
  return p;
}

export async function updateStationProduct(staff: StaffSession, id: string, body: z.infer<typeof stationProductSchema>) {
  const before = await loadOwnProduct(staff, id);
  if (staff.role !== "ADMIN" && body.station && body.station !== before.station)
    throw new HttpError(403, "You can only manage products of your station", "WRONG_STATION");
  if (staff.role !== "ADMIN" && !staff.can_edit_prices && body.price_cents !== before.price_cents)
    throw new HttpError(403, "Price changes need the Boss's permission", "PRICE_FORBIDDEN");
  const groupIds = await checkRefs(body);
  const d = db();
  const [row] = await d.update(
    "products",
    { id },
    {
      category_id: body.category_id,
      name_en: body.name_en,
      name_es: body.name_es,
      description_en: body.description_en || null,
      description_es: body.description_es || null,
      price_cents: body.price_cents,
      image_url: body.image_url || null,
      available: body.available,
      station: staff.role === "ADMIN" ? (body.station ?? before.station) : before.station,
      updated_by: staff.id,
    },
  );
  const existing = await d.select("product_modifier_groups", { product_id: id });
  await d.remove("product_modifier_groups", { product_id: id });
  if (groupIds.length)
    await d.insert(
      "product_modifier_groups",
      groupIds.map((g, i) => ({ product_id: id, group_id: g, sort: i, excluded_option_ids: existing.find((l) => l.group_id === g)?.excluded_option_ids ?? [] })),
    );
  await audit(staff.id, staff.id, "PRODUCT_UPDATED", {
    product: id,
    name: row.name_en,
    changed: changedFields(before as unknown as Record<string, unknown>, row as unknown as Record<string, unknown>),
    before: { name: before.name_en, price_cents: before.price_cents },
    after: { name: row.name_en, price_cents: row.price_cents },
  });
  return row;
}

// ───────────────────────────── Text and options (any product of the station) ─

export const productTextSchema = z
  .object({
    name_en: z.string().trim().min(1).max(80),
    name_es: z.string().trim().min(1).max(80),
    description_en: z.string().trim().max(400).nullable().optional(),
    description_es: z.string().trim().max(400).nullable().optional(),
  })
  .strict();

/**
 * Names and descriptions in both languages, for any product of the employee's
 * station (the Boss's menu included). Never the price, category or photo.
 * Past orders keep their own snapshot of names and prices.
 */
export async function updateProductText(staff: StaffSession, id: string, body: z.infer<typeof productTextSchema>) {
  const d = db();
  const p = (await d.select("products", { id, archived_at: null }))[0];
  if (!p) throw new HttpError(404, "Product not found");
  assertStation(staff, p.station);
  if (staff.role !== "ADMIN" && !staff.can_manage_products)
    throw new HttpError(403, "The Boss hasn't allowed you to edit products", "PRODUCTS_FORBIDDEN");
  const [row] = await d.update("products", { id }, {
    name_en: body.name_en,
    name_es: body.name_es,
    description_en: body.description_en || null,
    description_es: body.description_es || null,
    updated_by: staff.id,
  });
  const changed = changedFields(p as unknown as Record<string, unknown>, row as unknown as Record<string, unknown>);
  if (changed.length) await audit(staff.id, staff.id, "PRODUCT_TEXT_UPDATED", { product: id, name: row.name_en, station: p.station, changed });
  return row;
}

export const stationOptionSchema = z
  .object({
    name_en: z.string().trim().min(1).max(60),
    name_es: z.string().trim().min(1).max(60),
    /** Only with the Boss's price permission; otherwise unchanged (new options: $0.00). */
    price_delta_cents: z.number().int().min(0).max(10000).optional(),
  })
  .strict();

/** A group belongs to a station when one of that station's products uses it. */
async function assertGroupStation(staff: StaffSession, groupId: string) {
  const d = db();
  const g = (await d.select("modifier_groups", { id: groupId }))[0];
  if (!g) throw new HttpError(404, "Option group not found");
  if (staff.role === "ADMIN") return g;
  const station = stationFor(staff);
  const links = await d.select("product_modifier_groups", { group_id: groupId });
  const products = links.length ? await d.select("products", { id: { in: links.map((l) => l.product_id) }, archived_at: null }) : [];
  if (!products.some((p) => p.station === station)) throw new HttpError(403, "That option belongs to the other station", "WRONG_STATION");
  return g;
}

function assertOptionsAllowed(staff: StaffSession) {
  if (staff.role !== "ADMIN" && !staff.can_manage_products)
    throw new HttpError(403, "The Boss hasn't allowed you to manage options", "PRODUCTS_FORBIDDEN");
}

/** Station staff rename an option (EN/ES); price only with permission. */
export async function updateStationOption(staff: StaffSession, id: string, body: z.infer<typeof stationOptionSchema>) {
  assertOptionsAllowed(staff);
  const d = db();
  const o = (await d.select("modifier_options", { id }))[0];
  if (!o) throw new HttpError(404, "Option not found");
  await assertGroupStation(staff, o.group_id);
  const priceChange = body.price_delta_cents !== undefined && body.price_delta_cents !== o.price_delta_cents;
  if (priceChange && staff.role !== "ADMIN" && !staff.can_edit_prices)
    throw new HttpError(403, "Price changes need the Boss's permission", "PRICE_FORBIDDEN");
  const [row] = await d.update("modifier_options", { id }, {
    name_en: body.name_en,
    name_es: body.name_es,
    ...(priceChange ? { price_delta_cents: body.price_delta_cents } : {}),
  });
  const changed = (["name_en", "name_es", "price_delta_cents"] as const).filter((k) => o[k] !== row[k]).map((k) => (k === "price_delta_cents" ? `${k}: ${o[k]} → ${row[k]}` : k));
  if (changed.length) await audit(staff.id, staff.id, "OPTION_UPDATED", { option: id, name: row.name_en, changed });
  return row;
}

/** Station staff add an option (e.g. a new flavour) to one of their station's groups. */
export async function addStationOption(staff: StaffSession, groupId: string, body: z.infer<typeof stationOptionSchema>) {
  assertOptionsAllowed(staff);
  const g = await assertGroupStation(staff, groupId);
  const price = body.price_delta_cents ?? 0;
  if (price !== 0 && staff.role !== "ADMIN" && !staff.can_edit_prices)
    throw new HttpError(403, "Price changes need the Boss's permission", "PRICE_FORBIDDEN");
  const d = db();
  const siblings = await d.select("modifier_options", { group_id: g.id });
  const [row] = await d.insert("modifier_options", {
    group_id: g.id,
    name_en: body.name_en,
    name_es: body.name_es,
    price_delta_cents: price,
    is_default: false,
    available: true,
    archived_at: null,
    sort: siblings.length,
  });
  await audit(staff.id, staff.id, "OPTION_ADDED", { option: row.id, group: g.name_en, name: row.name_en, price_delta_cents: price });
  return row;
}

/** Removes a station-created product: archived if it was ever ordered (history keeps it), deleted otherwise. */
export async function removeStationProduct(staff: StaffSession, id: string) {
  const p = await loadOwnProduct(staff, id);
  const d = db();
  const used = await d.select("order_items", { product_id: id }, { limit: 1 });
  const promo = await d.select("promotion_products", { product_id: id }, { limit: 1 });
  if (used.length || promo.length) await d.update("products", { id }, { archived_at: new Date().toISOString(), available: false, updated_by: staff.id });
  else {
    await d.remove("product_modifier_groups", { product_id: id });
    await d.remove("extra_links", { product_id: id });
    await d.remove("products", { id });
  }
  await audit(staff.id, staff.id, "PRODUCT_REMOVED", { product: id, name: p.name_en, archived: used.length > 0 || promo.length > 0 });
  return { archived: used.length > 0 || promo.length > 0 };
}
