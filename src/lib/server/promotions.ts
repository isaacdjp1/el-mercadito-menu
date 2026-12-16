import "server-only";
import { z } from "zod";
import { isNineBySixteen } from "@/lib/image";
import { isPromoLive, PROMO_IMAGE_MAX_BYTES, promoBundlePrice } from "@/lib/promo";
import type { Category, Product, Promotion, PromotionProduct, PromotionView, StaffSession, Station } from "@/lib/types";
import { audit } from "./audit";
import { db } from "./db";
import { HttpError } from "./http";
import { storeImage } from "./images";

/**
 * Promotions & Specials.
 *
 * Who may do what (checked here, on the server, for every call):
 * - Boss: everything, including deleting and the popup settings.
 * - Station staff with `can_manage_promotions`: create, edit, publish and
 *   unpublish promotions whose products all belong to their own station.
 * - Everyone else on staff: read the promotions that involve their station.
 * Prices are always computed here from the live menu; nothing the browser
 * sends about money is trusted.
 */

const isoOrNull = z
  .string()
  .trim()
  .max(40)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || !Number.isNaN(Date.parse(v)), "Invalid date");

export const promotionSchema = z
  .object({
    internal_name: z.string().trim().min(1).max(80),
    title_en: z.string().trim().min(1).max(80),
    title_es: z.string().trim().min(1).max(80),
    description_en: z.string().trim().max(400).nullable().optional(),
    description_es: z.string().trim().max(400).nullable().optional(),
    image_url: z.string().trim().max(500).nullable().optional(),
    image_wide_url: z.string().trim().max(500).nullable().optional(),
    pricing: z.enum(["PRICE", "PERCENT", "AMOUNT", "NONE"]),
    pricing_value: z.number().int().min(0).max(100000),
    starts_at: isoOrNull,
    ends_at: isoOrNull,
    active: z.boolean(),
    auto_popup: z.boolean(),
    priority: z.number().int().min(0).max(1000).default(0),
    cta_en: z.string().trim().max(24).nullable().optional(),
    cta_es: z.string().trim().max(24).nullable().optional(),
    station: z.enum(["KITCHEN", "BARISTA"]).nullable().optional(),
    products: z
      .array(z.object({ product_id: z.string().min(1), excluded_group_ids: z.array(z.string()).max(20).default([]) }).strict())
      .max(8)
      .default([]),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.pricing === "PERCENT" && (b.pricing_value < 1 || b.pricing_value > 100))
      ctx.addIssue({ code: "custom", path: ["pricing_value"], message: "A percentage discount must be between 1 and 100" });
    if ((b.pricing === "PRICE" || b.pricing === "AMOUNT") && b.pricing_value <= 0)
      ctx.addIssue({ code: "custom", path: ["pricing_value"], message: "Set the special price or the discount amount" });
    if (b.pricing !== "NONE" && b.products.length === 0)
      ctx.addIssue({ code: "custom", path: ["products"], message: "Choose the product(s) the discount applies to" });
    if (b.starts_at && b.ends_at && Date.parse(b.ends_at) <= Date.parse(b.starts_at))
      ctx.addIssue({ code: "custom", path: ["ends_at"], message: "The end date must be after the start date" });
  });
export type PromotionBody = z.infer<typeof promotionSchema>;

const stationOf = (s: StaffSession): Station | null => (s.role === "KITCHEN" ? "KITCHEN" : s.role === "BARISTA" ? "BARISTA" : null);

function canManage(staff: StaffSession) {
  return staff.role === "ADMIN" || (staff.can_manage_promotions && stationOf(staff) !== null);
}

/** Builds the customer/admin view of promotions: products, regular and promo price, orderable now. */
export async function promotionViews(opts: { liveOnly: boolean; now?: number }): Promise<PromotionView[]> {
  const d = db();
  const now = opts.now ?? Date.now();
  const [promos, links, products, categories] = await Promise.all([
    d.select("promotions", { archived_at: null }, { order: [{ col: "priority", asc: false }] }),
    d.select("promotion_products", {}, { order: [{ col: "sort" }] }),
    d.select("products", {}),
    d.select("categories", {}),
  ]);
  return promos
    .filter((p) => !opts.liveOnly || isPromoLive(p, now))
    .map((p) => view(p, links, products, categories, now))
    .sort((a, b) => b.priority - a.priority || a.created_at.localeCompare(b.created_at));
}

function view(p: Promotion, links: PromotionProduct[], products: Product[], categories: Category[], now: number): PromotionView {
  const mine = links.filter((l) => l.promotion_id === p.id).sort((a, b) => a.sort - b.sort);
  const prods = mine.map((l) => products.find((x) => x.id === l.product_id));
  const regular = prods.reduce((s, x) => s + (x?.price_cents ?? 0), 0);
  const onMenu = (x: Product | undefined) =>
    !!x && !x.archived_at && x.available && categories.some((c) => c.id === x.category_id && c.active);
  return {
    ...p,
    products: mine.map((l) => ({ product_id: l.product_id, excluded_group_ids: l.excluded_group_ids ?? [] })),
    regular_cents: regular,
    price_cents: promoBundlePrice(p.pricing, p.pricing_value, regular),
    orderable: mine.length > 0 && prods.every(onMenu) && isPromoLive(p, now),
  };
}

/** Promotions a staff member sees in their panel, with whether they may edit each one. */
export async function listPromotionsFor(staff: StaffSession) {
  const all = await promotionViews({ liveOnly: false });
  const station = stationOf(staff);
  const products = await db().select("products", {});
  const stationOfProduct = (id: string) => products.find((p) => p.id === id)?.station;
  const visible =
    staff.role === "ADMIN"
      ? all
      : all.filter((p) => p.station === station || p.products.some((x) => stationOfProduct(x.product_id) === station));
  return visible.map((p) => ({ ...p, editable: mayEdit(staff, p, stationOfProduct) }));
}

function mayEdit(staff: StaffSession, p: Pick<PromotionView, "station" | "products">, stationOfProduct: (id: string) => Station | undefined) {
  if (staff.role === "ADMIN") return true;
  const station = stationOf(staff);
  if (!staff.can_manage_promotions || !station) return false;
  return p.station === station && p.products.every((x) => stationOfProduct(x.product_id) === station);
}

async function validateBody(staff: StaffSession, b: PromotionBody) {
  const d = db();
  const ids = b.products.map((x) => x.product_id);
  // The same product may appear twice (e.g. 2 coffees in a combo).
  const products = ids.length ? await d.select("products", { id: { in: [...new Set(ids)] } }) : [];
  for (const id of ids) {
    const p = products.find((x) => x.id === id);
    if (!p || p.archived_at) throw new HttpError(400, "A product in this promotion is not on the menu", "PROMO_PRODUCT");
  }
  const links = ids.length ? await d.select("product_modifier_groups", { product_id: { in: [...new Set(ids)] } }) : [];
  const groups = links.length ? await d.select("modifier_groups", { id: { in: [...new Set(links.map((l) => l.group_id))] } }) : [];
  for (const x of b.products)
    for (const gid of x.excluded_group_ids) {
      if (!links.some((l) => l.product_id === x.product_id && l.group_id === gid))
        throw new HttpError(400, "That option group isn't offered on this product", "PROMO_GROUP");
      const g = groups.find((gg) => gg.id === gid);
      if (g && g.min_select > 0) throw new HttpError(400, `${g.name_en} is required and can't be left out`, "PROMO_GROUP_REQUIRED");
    }
  const station: Station | null = staff.role === "ADMIN" ? (b.station ?? null) : stationOf(staff);
  if (staff.role !== "ADMIN") {
    if (b.station && b.station !== station) throw new HttpError(403, "You can only manage promotions for your station", "PROMO_STATION");
    if (products.some((p) => p.station !== station))
      throw new HttpError(403, "You can only promote products of your station", "PROMO_STATION");
  }
  if (b.pricing === "PRICE") {
    const regular = ids.reduce((s, id) => s + (products.find((p) => p.id === id)?.price_cents ?? 0), 0);
    if (b.pricing_value > regular) throw new HttpError(400, "The special price is higher than the regular price", "PROMO_PRICE");
  }
  return station;
}

async function writeLinks(promotionId: string, b: PromotionBody) {
  const d = db();
  await d.remove("promotion_products", { promotion_id: promotionId });
  if (b.products.length)
    await d.insert(
      "promotion_products",
      b.products.map((x, i) => ({ promotion_id: promotionId, product_id: x.product_id, sort: i, excluded_group_ids: x.excluded_group_ids })),
    );
}

export async function createPromotion(staff: StaffSession, b: PromotionBody) {
  if (!canManage(staff)) throw new HttpError(403, "You don't have permission to manage promotions", "PROMO_FORBIDDEN");
  const station = await validateBody(staff, b);
  const now = new Date().toISOString();
  const { products: _products, ...fields } = b;
  void _products;
  const [row] = await db().insert("promotions", {
    ...fields,
    description_en: fields.description_en || null,
    description_es: fields.description_es || null,
    image_url: fields.image_url || null,
    image_wide_url: fields.image_wide_url || null,
    cta_en: fields.cta_en || null,
    cta_es: fields.cta_es || null,
    pricing_value: fields.pricing === "NONE" ? 0 : fields.pricing_value,
    station,
    created_by: staff.id,
    updated_by: staff.id,
    created_at: now,
    updated_at: now,
    archived_at: null,
  });
  await writeLinks(row.id, b);
  await audit(staff.id, staff.id, "PROMOTION_CREATED", { promotion: row.id, name: row.internal_name, pricing: row.pricing, value: row.pricing_value });
  return row;
}

async function loadEditable(staff: StaffSession, id: string) {
  const d = db();
  const p = (await d.select("promotions", { id, archived_at: null }))[0];
  if (!p) throw new HttpError(404, "Promotion not found");
  const links = await d.select("promotion_products", { promotion_id: id });
  const products = await d.select("products", {});
  const st = (pid: string) => products.find((x) => x.id === pid)?.station;
  if (!mayEdit(staff, { station: p.station, products: links.map((l) => ({ product_id: l.product_id, excluded_group_ids: [] })) }, st))
    throw new HttpError(403, "You don't have permission to change this promotion", "PROMO_FORBIDDEN");
  return p;
}

export async function updatePromotion(staff: StaffSession, id: string, b: PromotionBody) {
  const before = await loadEditable(staff, id);
  const station = await validateBody(staff, b);
  const { products: _products, ...fields } = b;
  void _products;
  const [row] = await db().update(
    "promotions",
    { id },
    {
      ...fields,
      description_en: fields.description_en || null,
      description_es: fields.description_es || null,
      image_url: fields.image_url || null,
      image_wide_url: fields.image_wide_url || null,
      cta_en: fields.cta_en || null,
      cta_es: fields.cta_es || null,
      pricing_value: fields.pricing === "NONE" ? 0 : fields.pricing_value,
      station,
      updated_by: staff.id,
      updated_at: new Date().toISOString(),
    },
  );
  await writeLinks(id, b);
  await audit(staff.id, staff.id, "PROMOTION_UPDATED", {
    promotion: id,
    before: { pricing: before.pricing, value: before.pricing_value, active: before.active },
    after: { pricing: row.pricing, value: row.pricing_value, active: row.active },
  });
  return row;
}

export async function setPromotionActive(staff: StaffSession, id: string, active: boolean) {
  await loadEditable(staff, id);
  const [row] = await db().update("promotions", { id }, { active, updated_by: staff.id, updated_at: new Date().toISOString() });
  await audit(staff.id, staff.id, active ? "PROMOTION_PUBLISHED" : "PROMOTION_UNPUBLISHED", { promotion: id });
  return row;
}

/** Boss only. A promotion that was ever sold is archived (order history keeps its snapshot). */
export async function deletePromotion(staff: StaffSession, id: string) {
  if (staff.role !== "ADMIN") throw new HttpError(403, "Only the Boss can delete promotions", "PROMO_FORBIDDEN");
  const d = db();
  const p = (await d.select("promotions", { id }))[0];
  if (!p) throw new HttpError(404, "Promotion not found");
  const used = await d.select("order_items", { promotion_id: id }, { limit: 1 });
  if (used.length) await d.update("promotions", { id }, { archived_at: new Date().toISOString(), active: false, auto_popup: false });
  else {
    await d.remove("promotion_products", { promotion_id: id });
    await d.remove("promotions", { id });
  }
  await audit(staff.id, staff.id, "PROMOTION_DELETED", { promotion: id, archived: used.length > 0 });
  return { archived: used.length > 0 };
}

/** Flyer upload: JPG/PNG/WebP checked from the bytes, max 6 MB. Reports whether it is 9:16. */
export async function uploadFlyer(staff: StaffSession, file: File) {
  if (!canManage(staff)) throw new HttpError(403, "You don't have permission to manage promotions", "PROMO_FORBIDDEN");
  const { url, info } = await storeImage(file, { bucket: "promotion-flyers", maxBytes: PROMO_IMAGE_MAX_BYTES });
  if (info.width < 320 || info.height < 320) throw new HttpError(400, "The flyer is too small (min 320 px)", "IMAGE_DIMENSIONS");
  await audit(staff.id, staff.id, "PROMOTION_FLYER_UPLOADED", { width: info.width, height: info.height });
  return { url, width: info.width, height: info.height, nineBySixteen: isNineBySixteen(info.width, info.height) };
}
