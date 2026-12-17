import "server-only";
import type { MenuData } from "@/lib/types";
import { db } from "./db";
import { promotionViews } from "./promotions";
import { getSettings } from "./settings";

/**
 * Full menu tree. Customers see active categories and non-archived products —
 * including unavailable ones, which the menu shows greyed out as "Out of stock".
 */
export async function getMenu(opts: { admin?: boolean } = {}): Promise<MenuData> {
  const d = db();
  const [categories, products, groups, options, links, extras, extraLinks, settings, promotions] = await Promise.all([
    d.select("categories", opts.admin ? {} : { active: true }, { order: [{ col: "sort" }] }),
    d.select("products", { archived_at: null }, { order: [{ col: "sort" }] }),
    d.select("modifier_groups", {}, { order: [{ col: "sort" }] }),
    d.select("modifier_options", {}, { order: [{ col: "sort" }] }),
    d.select("product_modifier_groups", {}, { order: [{ col: "sort" }] }),
    d.select("extras", { archived_at: null }, { order: [{ col: "sort" }] }),
    d.select("extra_links", {}),
    getSettings(),
    promotionViews({ liveOnly: !opts.admin }),
  ]);
  const groupsFull = groups.map((g) => ({
    ...g,
    options: options.filter((o) => o.group_id === g.id && (opts.admin || (o.available && !o.archived_at))),
  }));
  const extrasFull = extras.map((x) => ({
    ...x,
    product_ids: extraLinks.filter((l) => l.extra_id === x.id && l.product_id).map((l) => l.product_id!),
    category_ids: extraLinks.filter((l) => l.extra_id === x.id && l.category_id).map((l) => l.category_id!),
  }));
  return {
    tax_rate_bps: settings.tax_rate_bps,
    tax_label: settings.tax_label,
    promo_popup: settings.promo_popup,
    promotions,
    extras: extrasFull,
    categories: categories.map((c) => ({
      ...c,
      products: products
        .filter((p) => p.category_id === c.id)
        .map((p) => ({
          ...p,
          // Each product offers its group's options minus the ones excluded for
          // it (e.g. a drink that isn't made with soy milk).
          groups: links
            .filter((l) => l.product_id === p.id)
            .map((l) => {
              const g = groupsFull.find((x) => x.id === l.group_id);
              if (!g) return null;
              const excluded = l.excluded_option_ids ?? [];
              return { ...g, excluded_option_ids: excluded, options: opts.admin ? g.options : g.options.filter((o) => !excluded.includes(o.id)) };
            })
            .filter((g): g is NonNullable<typeof g> => g !== null),
          extra_ids: extrasFull
            .filter((x) => x.product_ids.includes(p.id) || x.category_ids.includes(c.id))
            .map((x) => x.id),
        })),
    })),
  };
}

export async function getTableByCode(code: string) {
  const rows = await db().select("dining_tables", { code });
  return rows[0] ?? null;
}
