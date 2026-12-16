import { randomUUID, randomBytes } from "node:crypto";
import { seedExtras, seedGroups, seedMenu } from "@/lib/seed/menu";
import type {
  Category,
  Extra,
  ExtraLink,
  DiningTable,
  ModifierGroup,
  ModifierOption,
  Product,
  ProductModifierGroup,
  Role,
} from "@/lib/types";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** Permanent, unguessable public code used in a table's QR URL. */
export function newTableCode() {
  const bytes = randomBytes(12);
  let s = "";
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}

/** Demo-only staff accounts. Passwords are for local demo use only. */
export const DEMO_STAFF: {
  full_name: string;
  email: string;
  username: string;
  role: Role;
  can_reassign: boolean;
  password: string;
  preferred_language?: "en" | "es";
  can_manage_promotions?: boolean;
}[] = [
  { full_name: "Demo Boss", email: "admin@demo.local", username: "boss", role: "ADMIN", can_reassign: true, password: "demo1234" },
  { full_name: "Demo Cook (Ana)", email: "ana@demo.local", username: "ana", role: "KITCHEN", can_reassign: false, password: "demo1234" },
  { full_name: "Demo Cook (Luis)", email: "luis@demo.local", username: "luis", role: "KITCHEN", can_reassign: true, password: "demo1234", preferred_language: "es" },
  { full_name: "Demo Barista (Sofía)", email: "sofia@demo.local", username: "sofia", role: "BARISTA", can_reassign: false, password: "demo1234", preferred_language: "es" },
  { full_name: "Demo Barista (Mateo)", email: "mateo@demo.local", username: "mateo", role: "BARISTA", can_reassign: true, password: "demo1234", can_manage_promotions: true },
  { full_name: "Demo Barista (Carla)", email: "carla@demo.local", username: "carla", role: "BARISTA", can_reassign: false, password: "demo1234", preferred_language: "es" },
];

export function buildSeedRows(opts: { starterTables?: number } = {}) {
  const now = new Date().toISOString();
  const modifier_groups: ModifierGroup[] = [];
  const modifier_options: ModifierOption[] = [];
  const groupIdByKey = new Map<string, string>();

  seedGroups.forEach((g, gi) => {
    const id = randomUUID();
    groupIdByKey.set(g.key, id);
    modifier_groups.push({
      id,
      name_en: g.name_en,
      name_es: g.name_es,
      kind: g.kind,
      min_select: g.min_select,
      max_select: g.max_select,
      sort: gi,
      none_label_en: g.none_en ?? null,
      none_label_es: g.none_es ?? null,
    });
    g.options.forEach((o, oi) =>
      modifier_options.push({
        id: randomUUID(),
        group_id: id,
        name_en: o.en,
        name_es: o.es,
        price_delta_cents: o.delta ?? 0,
        is_default: !!o.default,
        available: true,
        sort: oi,
      }),
    );
  });

  const categories: Category[] = [];
  const products: Product[] = [];
  const product_modifier_groups: ProductModifierGroup[] = [];

  seedMenu.forEach((c, ci) => {
    const catId = randomUUID();
    categories.push({
      id: catId,
      slug: c.slug,
      name_en: c.en,
      name_es: c.es,
      subtitle_en: c.sub_en,
      subtitle_es: c.sub_es,
      sort: ci,
      active: true,
    });
    c.products.forEach((p, pi) => {
      const id = randomUUID();
      products.push({
        id,
        category_id: catId,
        name_en: p.en,
        name_es: p.es,
        description_en: p.desc_en ?? null,
        description_es: p.desc_es ?? null,
        price_cents: p.price,
        image_url: p.image ?? null,
        station: c.station,
        available: true,
        popular: !!p.popular,
        sort: pi,
        archived_at: p.archived ? now : null,
        created_at: now,
        created_by: null,
        updated_by: null,
      });
      if (p.archived) products[products.length - 1].available = false;
      (p.groups ?? []).forEach((key, si) =>
        product_modifier_groups.push({ product_id: id, group_id: groupIdByKey.get(key)!, sort: si, excluded_option_ids: [] }),
      );
    });
  });

  const dining_tables: DiningTable[] = Array.from({ length: opts.starterTables ?? 6 }, (_, i) => ({
    id: randomUUID(),
    number: i + 1,
    name: `Table ${i + 1}`,
    code: newTableCode(),
    active: true,
    archived_at: null,
    created_at: now,
  }));

  const { extras, extra_links } = buildSeedExtras(categories, products);

  return {
    extras,
    extra_links,
    categories,
    products,
    modifier_groups,
    modifier_options,
    product_modifier_groups,
    dining_tables,
  };
}

export function buildSeedExtras(categories: Pick<Category, "id" | "slug">[], products: Pick<Product, "id" | "name_en">[]) {
  const now = new Date().toISOString();
  const extras: Extra[] = [];
  const extra_links: ExtraLink[] = [];
  seedExtras.forEach((x, i) => {
    const id = randomUUID();
    extras.push({
      id,
      name_en: x.en,
      name_es: x.es,
      description_en: x.desc_en,
      description_es: x.desc_es,
      quantity_included: x.quantity_included,
      unit_en: x.unit_en,
      unit_es: x.unit_es,
      price_cents: x.price,
      image_url: null,
      station: x.station,
      available: true,
      sold_standalone: true,
      sort: i,
      archived_at: null,
      created_at: now,
    });
    for (const slug of x.categories) {
      const c = categories.find((c) => c.slug === slug);
      if (c) extra_links.push({ id: randomUUID(), extra_id: id, category_id: c.id, product_id: null });
    }
    for (const name of x.products) {
      const p = products.find((p) => p.name_en === name);
      if (p) extra_links.push({ id: randomUUID(), extra_id: id, product_id: p.id, category_id: null });
    }
  });
  return { extras, extra_links };
}

export const DEFAULT_SETTINGS = { tax_rate_bps: 1300, tax_label: "HST", promo_popup: { mode: "once_per_session", sequence: false }, default_prep_minutes: 15 };
