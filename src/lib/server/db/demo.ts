import "server-only";
import { randomUUID, randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import type { Order, OrderItem, PaymentSettlement, StationTicket, TableName, TableRow } from "@/lib/types";
import { businessDate, FIRST_DAILY_NUMBER } from "@/lib/business-date";
import { cashRound, counterTotals } from "@/lib/pricing";
import type { Cond, Db, PlaceOrderInput, SelectOpts } from "./types";
import { buildSeedExtras, buildSeedRows, DEFAULT_SETTINGS, DEMO_STAFF } from "./seed-rows";
import { seedGroups } from "@/lib/seed/menu";
import { takesPayments } from "@/lib/types";

/**
 * DEMO DATABASE — clearly not production. Lives in this Node process and is
 * persisted to .data/demo-db.json so a dev-server restart keeps orders.
 * Use Supabase (see README) for anything real or multi-instance.
 */

const CURRENT_VERSION = 11;

interface DemoState {
  version: number;
  orderSeq: number;
  /** Twin of daily_order_counters: business date → last number handed out. */
  dayCounters?: Record<string, number>;
  tables: { [K in TableName]: TableRow[K][] };
  credentials: { employee_id: string; salt: string; hash: string }[];
}

/** DEMO_DB_FILE lets a test run use its own file (e.g. the initial-setup test). */
const FILE = path.resolve(process.cwd(), process.env.DEMO_DB_FILE || path.join(".data", "demo-db.json"));
/** Where the demo server writes a newly generated setup code (next to the demo file; git-ignored). */
export const DEMO_SETUP_CODE_FILE = FILE.replace(/\.json$/, "") + ".setup-code.txt";
/** DEMO_STAFF=none starts an empty restaurant with no accounts, so the initial setup runs. */
const SEED_DEMO_STAFF = process.env.DEMO_STAFF !== "none";

function setupRow(done: boolean) {
  const now = new Date().toISOString();
  return { id: 1, code_hash: null, code_expires_at: null, failed_attempts: 0, locked_until: null, claimed_at: null, claim_id: null, completed_at: done ? now : null, updated_at: now };
}

type G = typeof globalThis & {
  __emDemo?: DemoState;
  __emBus?: EventEmitter;
  __emSaveTimer?: NodeJS.Timeout | null;
};
const g = globalThis as G;

export function demoBus(): EventEmitter {
  if (!g.__emBus) {
    g.__emBus = new EventEmitter();
    g.__emBus.setMaxListeners(500);
  }
  return g.__emBus;
}

/** Defaults for the account fields added in the staff-accounts migration. */
export const EMPLOYEE_ACCOUNT_DEFAULTS = {
  username: null,
  created_by: null,
  last_login_at: null,
  last_seen_at: null,
  last_logout_at: null,
  failed_login_count: 0,
  locked_until: null,
  session_version: 1,
  must_change_password: false,
  password_changed_at: null,
  reset_requested_at: null,
  deactivated_at: null,
  preferred_language: "en",
  can_manage_products: true,
  can_manage_promotions: false,
  can_edit_prices: false,
  primary_admin_slot: null,
} as const;

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  return { salt, hash: scryptSync(password, salt, 32).toString("hex") };
}

function freshState(): DemoState {
  const rows = buildSeedRows();
  const now = new Date().toISOString();
  const state: DemoState = {
    version: CURRENT_VERSION,
    orderSeq: 100,
    dayCounters: {},
    tables: {
      extras: rows.extras,
      extra_links: rows.extra_links,
      payments: [],
      app_settings: Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value, updated_at: now, updated_by: null })),
      employees: [],
      employee_shifts: [],
      dining_tables: rows.dining_tables,
      categories: rows.categories,
      products: rows.products,
      modifier_groups: rows.modifier_groups,
      modifier_options: rows.modifier_options,
      product_modifier_groups: rows.product_modifier_groups,
      orders: [],
      station_tickets: [],
      order_items: [],
      order_activity: [],
      account_tokens: [],
      staff_audit_log: [],
      promotions: [],
      promotion_products: [],
      initial_setup: [setupRow(SEED_DEMO_STAFF)],
      push_subscriptions: [],
      push_config: [],
      employee_sound_settings: [],
      payment_settlements: [],
      staff_push_subscriptions: [],
      print_devices: [],
      print_jobs: [],
    },
    credentials: [],
  };
  for (const s of SEED_DEMO_STAFF ? DEMO_STAFF : []) {
    const id = randomUUID();
    state.tables.employees.push({
      ...EMPLOYEE_ACCOUNT_DEFAULTS,
      id,
      auth_user_id: null,
      full_name: s.full_name,
      email: s.email,
      username: s.username,
      role: s.role,
      can_reassign: s.can_reassign,
      can_take_payments: takesPayments(s.role),
      preferred_language: s.preferred_language ?? "en",
      can_manage_promotions: !!s.can_manage_promotions,
      active: true,
      created_at: new Date().toISOString(),
    });
    state.credentials.push({ employee_id: id, ...hashPassword(s.password) });
  }
  return state;
}

export function demoState(): DemoState {
  if (g.__emDemo) return g.__emDemo;
  try {
    const raw = fs.readFileSync(FILE, "utf8");
    g.__emDemo = JSON.parse(raw) as DemoState;
    if (upgrade(g.__emDemo)) persist();
  } catch {
    g.__emDemo = freshState();
    persist();
  }
  return g.__emDemo!;
}

function flushNow() {
  if (!g.__emSaveTimer || !g.__emDemo) return;
  clearTimeout(g.__emSaveTimer);
  g.__emSaveTimer = null;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(g.__emDemo));
  } catch (e) {
    console.error("[demo-db] could not persist", e);
  }
}

type GF = typeof globalThis & { __emFlushHooked?: boolean };
function hookExit() {
  const gf = globalThis as GF;
  if (gf.__emFlushHooked) return;
  gf.__emFlushHooked = true;
  // A pending save must not be lost when the server stops (Ctrl-C, restart).
  process.once("exit", flushNow);
}

function persist() {
  hookExit();
  if (g.__emSaveTimer) return;
  g.__emSaveTimer = setTimeout(() => {
    g.__emSaveTimer = null;
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.writeFileSync(FILE, JSON.stringify(g.__emDemo));
    } catch (e) {
      console.error("[demo-db] could not persist", e);
    }
  }, 150);
}

/**
 * Brings an older demo file up to date — the demo-mode twin of
 * supabase/migrations/20261216000000_payments_extras_analytics.sql.
 * Existing orders, items and employees are kept; new fields get defaults.
 */
function upgrade(state: DemoState): boolean {
  if (state.version >= CURRENT_VERSION) return false;
  const t = state.tables as unknown as Record<string, Record<string, unknown>[]>;
  const now = new Date().toISOString();
  if (state.version < 2) {
    t.app_settings ??= Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value, updated_at: now, updated_by: null }));
    t.payments ??= [];
    for (const e of t.employees) e.can_take_payments ??= e.role === "ADMIN";
    for (const o of t.orders) {
      o.payment_method_selected ??= null;
      o.payment_status ??= o.status === "CANCELLED" ? "CANCELLED" : "PENDING";
      o.tax_rate_bps ??= 1300;
      o.tip_percent ??= null;
      o.tip_cents ??= 0;
      o.rounding_cents ??= 0;
      for (const k of ["paid_method", "paid_amount_cents", "paid_at", "paid_by", "refunded_at", "refunded_by", "refund_reason"]) o[k] ??= null;
    }
    for (const i of t.order_items) {
      i.extra_id ??= null;
      i.extras ??= [];
    }
    // Menu corrections
    for (const p of t.products) {
      if (p.name_en === "Smashed Avo") Object.assign(p, { name_en: "Smashed Avocado", name_es: "Smashed Avocado" });
      if (p.name_en === "Shakshuka") Object.assign(p, { name_en: "Shakshouka", name_es: "Shakshouka" });
      if (p.name_en === "Burrito Bowl" && !p.archived_at) Object.assign(p, { archived_at: now, available: false });
    }
    if (!t.extras?.length) {
      const seeded = buildSeedExtras(state.tables.categories, state.tables.products);
      t.extras = seeded.extras as unknown as Record<string, unknown>[];
      t.extra_links = seeded.extra_links as unknown as Record<string, unknown>[];
    }
  }
  if (state.version < 3) {
    // Twin of 20261217000100_staff_accounts_attribution.sql
    t.account_tokens ??= [];
    t.staff_audit_log ??= [];
    for (const e of t.employees) {
      for (const [k, v] of Object.entries(EMPLOYEE_ACCOUNT_DEFAULTS)) e[k] ??= v;
      const seed = DEMO_STAFF.find((d) => d.email === e.email);
      if (seed && !t.employees.some((x) => x.username === seed.username)) e.username = seed.username;
    }
    for (const seed of DEMO_STAFF.filter((d) => !t.employees.some((e) => e.email === d.email))) {
      const id = randomUUID();
      t.employees.push({
        ...EMPLOYEE_ACCOUNT_DEFAULTS,
        id,
        auth_user_id: null,
        full_name: seed.full_name,
        email: seed.email,
        username: seed.username,
        role: seed.role,
        can_reassign: seed.can_reassign,
        can_take_payments: takesPayments(seed.role),
        active: true,
        created_at: now,
      });
      state.credentials.push({ employee_id: id, ...hashPassword(seed.password) });
    }
    for (const o of t.orders) {
      if (o.handled_by !== undefined) continue;
      const first = state.tables.station_tickets
        .filter((x) => x.order_id === o.id && x.accepted_by)
        .sort((a, b) => (a.accepted_at! < b.accepted_at! ? -1 : 1))[0];
      o.handled_by = first?.accepted_by ?? null;
      o.handled_at = first?.accepted_at ?? null;
    }
  }
  if (state.version < 4) {
    // Twin of 20261218000000_barista_payments_language_time_sounds.sql
    for (const e of t.employees) {
      if (e.role === "CASHIER") {
        e.role = "BARISTA";
        if (e.full_name === "Demo Cashier (Carla)") e.full_name = "Demo Barista (Carla)";
      }
      e.can_take_payments = e.role === "ADMIN" || e.role === "BARISTA";
      e.preferred_language ??= DEMO_STAFF.find((d) => d.email === e.email)?.preferred_language ?? "en";
    }
    upgradeModifiersV4(state);
  }
  if (state.version < 5) {
    // Twin of 20261219000000_menu_availability_promotions.sql
    for (const e of t.employees) {
      e.can_manage_products ??= true;
      e.can_manage_promotions ??= false;
    }
    t.promotions ??= [];
    t.promotion_products ??= [];
    for (const l of t.product_modifier_groups) l.excluded_option_ids ??= [];
    for (const p of t.products) {
      p.created_by ??= null;
      p.updated_by ??= null;
    }
    if (!t.app_settings.some((x) => x.key === "promo_popup"))
      t.app_settings.push({ key: "promo_popup", value: DEFAULT_SETTINGS.promo_popup, updated_at: new Date().toISOString(), updated_by: null });
    upgradeModifiersV5(state);
  }
  if (state.version < 6) {
    // Twin of 20261221000000_initial_setup.sql: a demo that already has a Boss is set up.
    for (const e of t.employees) e.primary_admin_slot ??= null;
    t.initial_setup ??= [setupRow(t.employees.some((e) => e.role === "ADMIN"))];
  }
  if (state.version < 7) {
    // Twin of 20261222000000_order_flow_push.sql (additive; only NULLs are filled).
    for (const o of t.orders) {
      o.refund_review ??= false;
      o.prep_minutes ??= null;
      o.prep_started_at ??= null;
      o.prep_updated_at ??= null;
      o.prep_updated_by ??= null;
      o.cancel_reason ??= null;
      if (o.accepted_at === undefined || o.accepted_at === null) {
        const first = t.station_tickets
          .filter((x) => x.order_id === o.id && x.accepted_at)
          .sort((a, b) => String(a.accepted_at).localeCompare(String(b.accepted_at)))[0];
        o.accepted_at = first?.accepted_at ?? null;
        o.accepted_by = first?.accepted_by ?? null;
      }
    }
    t.push_subscriptions ??= [];
    t.push_config ??= [];
    if (!t.app_settings.some((x) => x.key === "default_prep_minutes"))
      t.app_settings.push({ key: "default_prep_minutes", value: 15, updated_at: new Date().toISOString(), updated_by: null });
  }
  if (state.version < 8) t.employee_sound_settings ??= [];
  if (state.version < 9) {
    // Twin of 20261224000000_daily_numbers_settlements_staff_push.sql.
    state.dayCounters ??= {};
    for (const o of state.tables.orders) {
      o.business_date ??= businessDate(o.created_at);
      state.dayCounters[o.business_date] = Math.max(state.dayCounters[o.business_date] ?? 100, o.order_number);
    }
    t.payment_settlements ??= [];
    t.staff_push_subscriptions ??= [];
    for (const o of state.tables.modifier_options) o.archived_at ??= null;
    for (const e of state.tables.employees) e.can_edit_prices ??= false;
    upgradeModifiersV9(state);
  }
  if (state.version < 11) {
    // Twin of 20261227000000_kitchen_printing.sql (new tables only).
    t.print_devices ??= [];
    t.print_jobs ??= [];
  }
  if (state.version < 10) {
    // Twin of 20261225000000_cash_tax_option.sql: existing payments were taxed.
    for (const o of state.tables.orders) {
      o.tax_waived_cents ??= 0;
      o.tax_waived_by ??= null;
      o.tax_waived_reason ??= null;
    }
    for (const p of state.tables.payments) {
      p.tax_applied ??= true;
      p.tax_waived_cents ??= 0;
      p.tax_waived_by ??= null;
      p.tax_waived_reason ??= null;
    }
  }
  state.version = CURRENT_VERSION;
  return true;
}

/** Next daily number for a business date (first of the day: #101). */
function nextDailyNumber(state: DemoState, bd: string) {
  state.dayCounters ??= {};
  const n = (state.dayCounters[bd] ?? FIRST_DAILY_NUMBER - 1) + 1;
  state.dayCounters[bd] = n;
  return n;
}

/** Demo twin of section 6 of migration 20261224000000 (coffee options, once). */
function upgradeModifiersV9(state: DemoState) {
  const T = state.tables;
  if (!T.products.length) return;
  const milk = T.modifier_groups.filter((g) => g.kind === "milk").sort((a, b) => a.sort - b.sort)[0];
  if (milk && !T.modifier_options.some((o) => o.group_id === milk.id && o.name_en.toLowerCase().startsWith("regular"))) {
    for (const o of T.modifier_options.filter((x) => x.group_id === milk.id)) {
      o.sort += 1;
      o.is_default = false;
      if (o.name_en.includes("3.25%") || /^(oat|almond|soy)/i.test(o.name_en)) o.price_delta_cents = 50;
      if (o.name_en.includes("3.25%") && ["Leche 3.25%", "3.25%", "Leche 3,25%"].includes(o.name_es)) o.name_es = "Leche entera 3.25%";
    }
    T.modifier_options.push({ id: randomUUID(), group_id: milk.id, name_en: "Regular Milk", name_es: "Leche regular", price_delta_cents: 0, is_default: true, available: true, sort: 0, archived_at: null });
    const coffee = T.categories.find((c) => c.slug === "coffee" && c.subtitle_en === "Hot or iced, same price. Oat milk +$0.50");
    if (coffee) Object.assign(coffee, { subtitle_en: "Hot or iced, same price. Milk other than regular +$0.50", subtitle_es: "Caliente o frío, mismo precio. Leche distinta a la regular +$0.50" });
  }
  if (!T.modifier_groups.some((g) => g.name_en === "Coffee flavour")) {
    const sg = seedGroups.find((g) => g.key === "coffee-flavour")!;
    const flav = { id: randomUUID(), name_en: sg.name_en, name_es: sg.name_es, kind: sg.kind, min_select: sg.min_select, max_select: sg.max_select, sort: Math.max(0, ...T.modifier_groups.map((g) => g.sort + 1)), none_label_en: null, none_label_es: null };
    T.modifier_groups.push(flav as (typeof T.modifier_groups)[number]);
    sg.options.forEach((o, i) => T.modifier_options.push({ id: randomUUID(), group_id: flav.id, name_en: o.en, name_es: o.es, price_delta_cents: 0, is_default: false, available: true, sort: i, archived_at: null }));
    for (const p of T.products.filter((x) => x.station === "BARISTA" && !x.archived_at && ["Latte", "Cappuccino", "Flat White", "Mocha", "Macchiato", "Cortado"].includes(x.name_en)))
      if (!T.product_modifier_groups.some((l) => l.product_id === p.id && l.group_id === flav.id))
        T.product_modifier_groups.push({ product_id: p.id, group_id: flav.id, sort: 1, excluded_option_ids: [] } as (typeof T.product_modifier_groups)[number]);
    const bar = new Set(T.products.filter((x) => x.station === "BARISTA").map((x) => x.id));
    for (const l of T.product_modifier_groups.filter((x) => bar.has(x.product_id))) {
      const g = T.modifier_groups.find((x) => x.id === l.group_id);
      if (g) l.sort = g.kind === "temperature" ? 0 : g.kind === "milk" ? 2 : g.name_en === "Coffee" ? 3 : 1;
    }
  }
  const fix: [string, string, string][] = [
    ["The Canuck", "Dos huevos como los quieras, con pan de masa madre, papas caseras y tocino o salchicha, a elegir.", "Dos huevos como los quieras, con pan tostado de masa madre, papas caseras y tocino o salchicha, a elegir."],
    ["Smashed Avocado", "Aguacate machacado y dos huevos sobre masa madre, con tomate, queso de cabra, balsámico y germinados.", "Aguacate machacado y dos huevos sobre pan de masa madre, con tomate, queso de cabra, balsámico y germinados."],
    ["French Omelette", "Omelette clásico y cremoso relleno de pavo y mozzarella, con papas caseras y masa madre.", "Omelette clásico y cremoso relleno de pavo y mozzarella, con papas caseras y pan de masa madre."],
    ["Shakshouka", "Dos huevos pochados en una salsa espesa de tomate y pimiento, con especias cálidas. Con pan tostado.", "Dos huevos escalfados en una salsa espesa de tomate y pimiento, con especias cálidas. Con pan tostado."],
    ["BLT Sandwich", "Tocino crujiente, lechuga fresca y tomate jugoso en masa madre tostada, con mayonesa.", "Tocino crujiente, lechuga fresca y tomate jugoso en pan de masa madre tostado, con mayonesa."],
    ["Deli Sandwich", "Pavo al horno y jamón ahumado con lechuga, tomate, queso y mayonesa o mostaza, a elegir, en masa madre.", "Pavo al horno y jamón ahumado con lechuga, tomate, queso y mayonesa o mostaza, a elegir, en pan de masa madre."],
    ["Veggie Sandwich", "Para los veganos de la casa. Pimiento, cebolla y champiñón a la parrilla, con tomate y aguacate en masa madre.", "Para los veganos de la casa. Pimiento, cebolla y champiñón a la parrilla, con tomate y aguacate en pan de masa madre."],
  ];
  for (const [name, from, to] of fix) for (const p of T.products) if (p.name_en === name && p.description_es === from) p.description_es = to;
  const names: [string, string][] = [["Colombian", "Colombiano"], ["Smashed Avocado", "Tostada de aguacate"], ["French Omelette", "Omelette francés"], ["French Toast", "Pan francés"], ["Pancakes", "Hotcakes"]];
  for (const [en, es] of names) for (const p of T.products) if (p.name_en === en && p.name_es === en) p.name_es = es;
  for (const c of T.categories) if (c.slug === "lunch" && c.subtitle_es === "Sándwiches en masa madre, y los platos") c.subtitle_es = "Sándwiches en pan de masa madre, y los platos";
}

/** Demo twin of the modifier section of migration 20261218000000. */
function upgradeModifiersV4(state: DemoState) {
  const T = state.tables;
  const seeded = buildSeedRows();
  const groupFor = (key: string, name_en: string) => {
    const sg = seedGroups.find((g) => g.key === key)!;
    let g = T.modifier_groups.find((x) => x.name_en === name_en);
    if (!g) {
      const tmpl = seeded.modifier_groups.find((x) => x.name_en === name_en)!;
      g = { ...tmpl, id: randomUUID() };
      T.modifier_groups.push(g);
    }
    const group = g;
    Object.assign(group, { name_en: sg.name_en, name_es: sg.name_es, min_select: sg.min_select, max_select: sg.max_select });
    sg.options.forEach((o, i) => {
      const ex = T.modifier_options.find((x) => x.group_id === group.id && x.name_en === o.en);
      if (ex) ex.sort = i + 1;
      else
        T.modifier_options.push({ id: randomUUID(), group_id: group.id, name_en: o.en, name_es: o.es, price_delta_cents: o.delta ?? 0, is_default: false, available: true, sort: i + 1 });
    });
    return group;
  };
  const meatOld = T.modifier_groups.find((x) => x.name_en === "Bacon or sausage");
  if (meatOld) meatOld.name_en = "Meat";
  const meat = groupFor("meat", "Meat");
  const eggs = groupFor("eggs", "Eggs");
  const bread = groupFor("bread", "Bread");
  const link = (productName: string, groupId: string, sort: number) => {
    const p = T.products.find((x) => x.name_en === productName);
    if (p && !T.product_modifier_groups.some((l) => l.product_id === p.id && l.group_id === groupId))
      T.product_modifier_groups.push({ product_id: p.id, group_id: groupId, sort });
  };
  link("The Canuck", meat.id, 1);
  for (const n of ["The Canuck", "Smashed Avocado"]) link(n, eggs.id, 2);
  for (const n of ["The Canuck", "Smashed Avocado", "French Omelette", "Shakshouka", "BLT Sandwich", "Deli Sandwich", "Veggie Sandwich", "Monte Cristo Sandwich"])
    link(n, bread.id, 3);
}

/** Demo twin of the modifier section of migration 20261219000000. */
function upgradeModifiersV5(state: DemoState) {
  const T = state.tables;
  const seeded = buildSeedRows();
  const opt = (groupId: string, en: string) => T.modifier_options.find((o) => o.group_id === groupId && o.name_en === en);
  // Protein: optional, with a "No protein" ticket line.
  const meat = T.modifier_groups.find((x) => x.name_en === "Meat" || x.name_en === "Protein");
  if (meat) {
    Object.assign(meat, { name_en: "Protein", name_es: "Proteína", min_select: 0, max_select: 1, none_label_en: "No protein", none_label_es: "Sin proteína" });
    ["Bacon", "Sausage", "Both (bacon & sausage)"].forEach((n, i) => {
      const o = opt(meat.id, n);
      if (o) o.sort = i;
    });
  }
  for (const g of T.modifier_groups) {
    g.none_label_en ??= null;
    g.none_label_es ??= null;
  }
  // Milk: 3.25%, oat, almond, soy.
  const milk = T.modifier_groups.find((x) => x.kind === "milk" && x.name_en === "Milk");
  if (milk) {
    const reg = opt(milk.id, "Regular milk");
    if (reg) Object.assign(reg, { name_en: "3.25% Milk", name_es: "Leche 3.25%" });
    const oat = opt(milk.id, "Oat milk");
    if (oat) oat.name_en = "Oat Milk";
    [
      ["3.25% Milk", "Leche 3.25%"],
      ["Oat Milk", "Leche de avena"],
      ["Almond Milk", "Leche de almendra"],
      ["Soy Milk", "Leche de soya"],
    ].forEach(([en, es], i) => {
      const o = opt(milk.id, en);
      if (o) o.sort = i;
      else T.modifier_options.push({ id: randomUUID(), group_id: milk.id, name_en: en, name_es: es, price_delta_cents: 0, is_default: false, available: true, sort: i });
    });
  }
  // New groups: Side (potatoes / yogurt) and Coffee (regular / decaf).
  const ensure = (name_en: string) => {
    let g = T.modifier_groups.find((x) => x.name_en === name_en);
    if (!g) {
      const tmpl = seeded.modifier_groups.find((x) => x.name_en === name_en)!;
      g = { ...tmpl, id: randomUUID(), sort: T.modifier_groups.length };
      T.modifier_groups.push(g);
      const group = g;
      for (const o of seeded.modifier_options.filter((x) => x.group_id === tmpl.id))
        T.modifier_options.push({ ...o, id: randomUUID(), group_id: group.id });
    }
    return g;
  };
  const side = ensure("Side");
  const coffee = ensure("Coffee");
  const link = (productName: string, groupId: string, sort: number) => {
    const p = T.products.find((x) => x.name_en === productName);
    if (p && !T.product_modifier_groups.some((l) => l.product_id === p.id && l.group_id === groupId))
      T.product_modifier_groups.push({ product_id: p.id, group_id: groupId, sort, excluded_option_ids: [] });
  };
  for (const n of ["The Canuck", "French Omelette"]) link(n, side.id, 4);
  for (const n of ["Espresso", "Canadiano", "Cappuccino", "Latte", "Flat White", "Macchiato", "Cortado", "Mocha", "Frappe"]) link(n, coffee.id, -1);
}

/** Mark the demo state dirty after a direct mutation (e.g. credentials). */
export function touchDemo() {
  persist();
}

export function resetDemo() {
  g.__emDemo = freshState();
  persist();
  demoBus().emit("change", { table: "*" });
}

function matches(row: Record<string, unknown>, filter?: Record<string, Cond | undefined>) {
  if (!filter) return true;
  for (const [col, cond] of Object.entries(filter)) {
    if (cond === undefined) continue;
    const v = row[col] as string | number | boolean | null | undefined;
    if (cond === null) {
      if (v !== null && v !== undefined) return false;
    } else if (typeof cond === "object") {
      if ("in" in cond) {
        if (!cond.in.includes(v as string | number)) return false;
      } else if ("gte" in cond) {
        if (v === null || v === undefined || v < cond.gte) return false;
      } else if ("lt" in cond) {
        if (v === null || v === undefined || v >= cond.lt) return false;
      } else if ("neq" in cond) {
        if (v === cond.neq) return false;
      } else if ("notNull" in cond) {
        if (v === null || v === undefined) return false;
      }
    } else if (v !== cond) return false;
  }
  return true;
}

const clone = <T,>(x: T): T => structuredClone(x);

function emit(table: TableName) {
  persist();
  demoBus().emit("change", { table });
}

export const demoDb: Db = {
  async select(table, filter, opts?: SelectOpts<never>) {
    let rows = (demoState().tables[table] as unknown as Record<string, unknown>[]).filter(
      (r) => matches(r, filter as Record<string, Cond>),
    );
    if (opts?.order?.length) {
      rows = [...rows].sort((a, b) => {
        for (const o of opts.order!) {
          const av = a[o.col] as string | number;
          const bv = b[o.col] as string | number;
          if (av === bv) continue;
          const r = av > bv ? 1 : -1;
          return o.asc === false ? -r : r;
        }
        return 0;
      });
    }
    if (opts?.limit) rows = rows.slice(0, opts.limit);
    return clone(rows) as never;
  },

  async insert(table, input) {
    const list = Array.isArray(input) ? input : [input];
    const now = new Date().toISOString();
    const out = list.map((r) => {
      const row = { id: randomUUID(), created_at: now, ...r } as Record<string, unknown>;
      if (table === "product_modifier_groups") delete row.id;
      return row;
    });
    demoConstraints(table, out);
    (demoState().tables[table] as unknown as Record<string, unknown>[]).push(...out);
    emit(table);
    return clone(out) as never;
  },

  async update(table, filter, patch) {
    const rows = (demoState().tables[table] as unknown as Record<string, unknown>[]).filter(
      (r) => matches(r, filter as Record<string, Cond>),
    );
    if (table === "print_jobs" || table === "print_devices") demoConstraints(table, rows.map((r) => ({ ...r, ...(patch as Record<string, unknown>) })), rows);
    for (const r of rows) Object.assign(r, patch);
    if (rows.length) emit(table);
    return clone(rows) as never;
  },

  async remove(table, filter) {
    const state = demoState();
    const list = state.tables[table] as unknown as Record<string, unknown>[];
    (state.tables as Record<string, unknown>)[table] = list.filter(
      (r) => !matches(r, filter as Record<string, Cond>),
    );
    emit(table);
  },

  async placeOrder(input: PlaceOrderInput) {
    const state = demoState();
    const existing = state.tables.orders.find(
      (o) => o.client_request_id === input.order.client_request_id,
    );
    if (existing) return { order: clone(existing), duplicate: true };

    const now = new Date().toISOString();
    const bd = businessDate(now);
    const order: Order = {
      id: randomUUID(),
      order_number: nextDailyNumber(state, bd),
      business_date: bd,
      status: "NEW",
      payment_method: "PAY_AT_COUNTER",
      payment_status: "PENDING",
      paid_method: null,
      paid_amount_cents: null,
      paid_at: null,
      paid_by: null,
      refunded_at: null,
      refunded_by: null,
      refund_reason: null,
      handled_by: null,
      handled_at: null,
      created_at: now,
      ready_at: null,
      completed_at: null,
      cancelled_at: null,
      cancelled_by: null,
      accepted_by: null,
      accepted_at: null,
      cancel_reason: null,
      refund_review: false,
      prep_minutes: null,
      prep_started_at: null,
      prep_updated_at: null,
      prep_updated_by: null,
      ...input.order,
    };
    const stations = [...new Set(input.items.map((i) => i.station))];
    const tickets: StationTicket[] = stations.map((station) => ({
      id: randomUUID(),
      order_id: order.id,
      order_number: order.order_number,
      table_name: order.table_name,
      station,
      status: "NEW",
      assigned_employee_id: null,
      accepted_by: null,
      accepted_at: null,
      started_by: null,
      started_at: null,
      ready_at: null,
      completed_by: null,
      completed_at: null,
      created_at: now,
    }));
    const items: OrderItem[] = input.items.map((i) => ({
      id: randomUUID(),
      order_id: order.id,
      ticket_id: tickets.find((t) => t.station === i.station)!.id,
      status: "NEW",
      accepted_by: null,
      accepted_at: null,
      prepared_by: null,
      started_at: null,
      ready_by: null,
      ready_at: null,
      completed_by: null,
      completed_at: null,
      created_at: now,
      ...i,
    }));
    state.tables.orders.push(order);
    state.tables.station_tickets.push(...tickets);
    state.tables.order_items.push(...items);
    state.tables.order_activity.push({
      id: randomUUID(),
      order_id: order.id,
      ticket_id: null,
      item_id: null,
      employee_id: null,
      action: "ORDER_PLACED",
      from_status: null,
      to_status: "NEW",
      details: `${items.length} line(s) → ${stations.join(" + ")} · pay ${order.payment_method_selected ?? "?"}`,
      created_at: now,
    });
    emit("orders");
    return { order: clone(order), duplicate: false };
  },

  async confirmPayment(input) {
    // Twin of confirm_payment_v2 (migration 12): recompute and check, then record.
    const state = demoState();
    const o = state.tables.orders.find((x) => x.id === input.orderId);
    if (!o || o.payment_status !== "PENDING" || o.status === "CANCELLED") throw new Error("NOT_PENDING");
    const applyTax = input.applyTax !== false;
    const reason = (input.taxReason ?? "").trim() || null;
    if (!applyTax) {
      if (input.method !== "CASH") throw new Error("TAX_REQUIRED_CARD");
      if (!reason || reason.length < 2 || reason.length > 200) throw new Error("TAX_REASON_REQUIRED");
      if (o.tax_cents <= 0) throw new Error("NO_TAX_TO_REMOVE");
    }
    const c = counterTotals(o.subtotal_cents, o.tax_cents, input.method, { applyTax, tipCents: input.tipCents });
    if (c.tipCents !== input.tipCents || c.roundingCents !== input.roundingCents || c.totalCents !== input.totalCents)
      throw new Error("BREAKDOWN_MISMATCH");
    const waived = c.waivedCents;
    const now = new Date().toISOString();
    Object.assign(o, {
      payment_status: "PAID",
      paid_method: input.method,
      tip_cents: c.tipCents,
      tip_percent: input.method === "CASH" ? null : o.tip_percent,
      tax_cents: c.taxCents,
      tax_waived_cents: waived,
      tax_waived_by: waived > 0 ? input.employeeId : null,
      tax_waived_reason: waived > 0 ? reason : null,
      rounding_cents: c.roundingCents,
      total_cents: c.totalCents,
      paid_amount_cents: c.totalCents,
      paid_at: now,
      paid_by: input.employeeId,
    });
    state.tables.payments.push({
      id: randomUUID(),
      order_id: o.id,
      kind: "PAYMENT",
      method: input.method,
      amount_cents: o.total_cents,
      subtotal_cents: o.subtotal_cents,
      tax_cents: o.tax_cents,
      tip_cents: o.tip_cents,
      rounding_cents: o.rounding_cents,
      recorded_by: input.employeeId,
      note: input.note,
      created_at: now,
      tax_applied: waived === 0,
      tax_waived_cents: waived,
      tax_waived_by: waived > 0 ? input.employeeId : null,
      tax_waived_reason: waived > 0 ? reason : null,
    });
    const act = (action: string, details: string) =>
      state.tables.order_activity.push({
        id: randomUUID(),
        order_id: o.id,
        ticket_id: null,
        item_id: null,
        employee_id: input.employeeId,
        action,
        from_status: null,
        to_status: null,
        details,
        created_at: now,
      });
    act("PAYMENT_CONFIRMED", `${input.method} ${o.total_cents}¢${waived > 0 ? " · no tax" : ""}`);
    if (waived > 0) act("TAX_REMOVED", `HST ${waived}¢ removed (cash) · reason: ${reason}`);
    emit("payments");
    emit("orders");
    return clone(o);
  },

  async settleOrders(input) {
    const state = demoState();
    const T = state.tables;
    const dup = T.payment_settlements.find((x) => x.client_request_id === input.requestId);
    if (dup) return { settlement: clone(dup), duplicate: true };
    const ids = [...new Set(input.orderIds)];
    if (!ids.length) throw new Error("NO_ORDERS");
    const orders = ids.map((id) => T.orders.find((o) => o.id === id));
    if (orders.some((o) => !o || o.payment_status !== "PENDING" || o.status === "CANCELLED")) throw new Error("NOT_PENDING");
    const list = (orders as Order[]).sort((a, b) => a.business_date.localeCompare(b.business_date) || a.order_number - b.order_number);
    const sub = list.reduce((n, o) => n + o.subtotal_cents, 0);
    const tax = list.reduce((n, o) => n + o.tax_cents, 0);
    const exact = sub + tax;
    const total = input.method === "CASH" ? cashRound(exact) : exact;
    const rounding = total - exact;
    const received = input.method === "CASH" ? (input.receivedCents ?? total) : total;
    if (received < total) throw new Error("RECEIVED_TOO_LOW");
    const settlement: PaymentSettlement = {
      id: randomUUID(),
      client_request_id: input.requestId,
      method: input.method,
      order_ids: ids,
      subtotal_cents: sub,
      tax_cents: tax,
      rounding_cents: rounding,
      total_cents: total,
      received_cents: received,
      recorded_by: input.employeeId,
      note: input.note || null,
      created_at: new Date().toISOString(),
    };
    T.payment_settlements.push(settlement);
    const last = list[list.length - 1];
    for (const o of list) {
      const r = o.id === last.id ? rounding : 0;
      await demoDb.confirmPayment({ orderId: o.id, method: input.method, tipCents: 0, roundingCents: r, totalCents: o.subtotal_cents + o.tax_cents + r, employeeId: input.employeeId, note: input.note || "Table settlement" });
      const pay = T.payments.find((p) => p.order_id === o.id && p.kind === "PAYMENT")!;
      Object.assign(pay, { settlement_id: settlement.id, received_cents: pay.amount_cents });
      T.order_activity.push({ id: randomUUID(), order_id: o.id, ticket_id: null, item_id: null, employee_id: input.employeeId, action: "TABLE_SETTLEMENT", from_status: null, to_status: null, details: `${settlement.id} · ${ids.length} orders · ${input.method} ${total}¢ · received ${received}¢`, created_at: settlement.created_at });
    }
    emit("payments");
    return { settlement: clone(settlement), duplicate: false };
  },

  async refundPayment(orderId, employeeId, reason) {
    const state = demoState();
    const o = state.tables.orders.find((x) => x.id === orderId);
    if (!o || o.payment_status !== "PAID" || !o.paid_method) throw new Error("NOT_PAID");
    const now = new Date().toISOString();
    Object.assign(o, { payment_status: "REFUNDED", refunded_at: now, refunded_by: employeeId, refund_reason: reason });
    state.tables.payments.push({
      id: randomUUID(),
      order_id: o.id,
      kind: "REFUND",
      method: o.paid_method,
      amount_cents: o.total_cents,
      subtotal_cents: o.subtotal_cents,
      tax_cents: o.tax_cents,
      tip_cents: o.tip_cents,
      rounding_cents: o.rounding_cents,
      recorded_by: employeeId,
      note: reason,
      created_at: now,
    });
    state.tables.order_activity.push({
      id: randomUUID(),
      order_id: o.id,
      ticket_id: null,
      item_id: null,
      employee_id: employeeId,
      action: "PAYMENT_REFUNDED",
      from_status: null,
      to_status: null,
      details: reason ?? "",
      created_at: now,
    });
    emit("payments");
    emit("orders");
    return clone(o);
  },
};

/**
 * The demo twin of the unique indexes and the kitchen-only trigger of
 * 20261227000000_kitchen_printing.sql, so tests see the same refusals.
 */
function demoConstraints(table: string, rows: Record<string, unknown>[], replacing: Record<string, unknown>[] = []) {
  const st = demoState().tables;
  const unique = (list: Record<string, unknown>[], col: string) => {
    for (const r of rows) {
      if (r[col] == null) continue;
      if (list.some((x) => !replacing.includes(x) && x[col] === r[col]) || rows.filter((y) => y[col] === r[col]).length > 1)
        throw new Error(`duplicate key value violates unique constraint "${table}_${col}_key"`);
    }
  };
  if (table === "print_devices") {
    unique(st.print_devices as unknown as Record<string, unknown>[], "token_hash");
    unique(st.print_devices as unknown as Record<string, unknown>[], "pairing_code_hash");
    if (rows.some((r) => r.station !== undefined && r.station !== "KITCHEN")) throw new Error("print_devices_station_check");
  }
  if (table === "print_jobs") {
    unique(st.print_jobs as unknown as Record<string, unknown>[], "idempotency_key");
    for (const r of rows) {
      if (!st.print_devices.some((d) => d.id === r.device_id && d.station === "KITCHEN")) throw new Error("Print jobs can only go to a kitchen printer");
      if (r.ticket_id && !st.station_tickets.some((t) => t.id === r.ticket_id && t.station === "KITCHEN" && t.order_id === r.order_id))
        throw new Error("Only kitchen tickets can be printed");
      const items = (r.payload as { items?: { station?: string }[] } | undefined)?.items;
      if (Array.isArray(items) && items.some((i) => i.station !== "KITCHEN")) throw new Error("A kitchen ticket may only contain kitchen items");
    }
  }
}
