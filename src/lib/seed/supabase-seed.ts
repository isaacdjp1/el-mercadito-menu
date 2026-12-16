import type { SupabaseClient } from "@supabase/supabase-js";
import { buildSeedExtras, buildSeedRows } from "@/lib/server/db/seed-rows";

/**
 * Loads the published El Mercadito menu, its extras and starter tables into
 * an empty Supabase database. Each part is inserted only when its table is
 * empty, so it never duplicates or overwrites anything and is safe to re-run.
 * Used by the initial setup and by `npm run seed:supabase`.
 */
export async function seedRestaurantIfEmpty(sb: SupabaseClient, opts: { starterTables: number }) {
  const must = async <T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string) => {
    const { data, error } = await p;
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };
  const isEmpty = async (table: string) => {
    const { count, error } = await sb.from(table).select("*", { count: "exact", head: true });
    if (error) throw new Error(`${table}: ${error.message}`);
    return !count;
  };
  const done = { menu: false, extras: false, tables: 0 };
  const rows = buildSeedRows({ starterTables: opts.starterTables });

  if (await isEmpty("categories")) {
    await must(sb.from("modifier_groups").insert(rows.modifier_groups), "groups");
    await must(sb.from("modifier_options").insert(rows.modifier_options), "options");
    await must(sb.from("categories").insert(rows.categories), "categories");
    await must(sb.from("products").insert(rows.products), "products");
    await must(sb.from("product_modifier_groups").insert(rows.product_modifier_groups), "links");
    done.menu = true;
  }
  if (await isEmpty("extras")) {
    // Link to whatever menu is live (ids may differ from this run's rows).
    const cats = await must(sb.from("categories").select("id, slug"), "categories");
    const prods = await must(sb.from("products").select("id, name_en"), "products");
    const x = buildSeedExtras(cats ?? [], prods ?? []);
    await must(sb.from("extras").insert(x.extras), "extras");
    if (x.extra_links.length) await must(sb.from("extra_links").insert(x.extra_links), "extra links");
    done.extras = true;
  }
  if (opts.starterTables > 0 && (await isEmpty("dining_tables"))) {
    await must(sb.from("dining_tables").insert(rows.dining_tables), "tables");
    done.tables = rows.dining_tables.length;
  }
  return { ...done, categories: rows.categories.length, products: rows.products.length };
}
