// Shared domain types. Column names match the Postgres schema in
// supabase/migrations so the same rows flow through demo and Supabase modes.
import type { OrderType } from "./order-type";

export type Role = "ADMIN" | "KITCHEN" | "BARISTA";
export const ROLES: Role[] = ["ADMIN", "KITCHEN", "BARISTA"];
/** Payment management is a role rule: the Boss and the Barista (counter), never Kitchen. */
export const takesPayments = (role: Role) => role === "ADMIN" || role === "BARISTA";
export type Lang = "en" | "es";
export type Station = "KITCHEN" | "BARISTA";
export type Status =
  | "NEW"
  | "ACCEPTED"
  | "PREPARING"
  | "READY"
  | "COMPLETED"
  | "CANCELLED";

export const STATUSES: Status[] = [
  "NEW",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "COMPLETED",
  "CANCELLED",
];

export type ModifierKind = "size" | "milk" | "temperature" | "extra" | "choice";

export interface Employee {
  id: string;
  auth_user_id: string | null;
  full_name: string;
  email: string | null;
  username: string | null;
  role: Role;
  can_reassign: boolean;
  can_take_payments: boolean;
  active: boolean;
  created_at: string;
  created_by: string | null;
  last_login_at: string | null;
  last_seen_at: string | null;
  last_logout_at: string | null;
  failed_login_count: number;
  locked_until: string | null;
  session_version: number;
  must_change_password: boolean;
  password_changed_at: string | null;
  reset_requested_at: string | null;
  deactivated_at: string | null;
  preferred_language: Lang;
  /** Station staff: may create and edit products for their own station (Boss can switch it off). */
  can_manage_products: boolean;
  /** Station staff may change prices only when the Boss allows it. */
  can_edit_prices: boolean;
  /** May create and edit promotions (Boss grants it; station staff only for their station). */
  can_manage_promotions: boolean;
  /** 1 or 2 for the two Boss accounts created by the initial setup (protected); null for everyone else. */
  primary_admin_slot?: number | null;
}

/** Single-row state of the first-time setup (server only; browsers can't read it). */
export interface InitialSetup {
  id: number;
  /** SHA-256 of the one-time setup code. The code itself is never stored. */
  code_hash: string | null;
  code_expires_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  claimed_at: string | null;
  claim_id: string | null;
  completed_at: string | null;
  updated_at: string;
}

/** Employee fields that are safe to send to the Boss's browser. */
export type EmployeePublic = Omit<Employee, "session_version" | "auth_user_id">;

export type TokenKind = "INVITE" | "RESET";
export interface AccountToken {
  id: string;
  employee_id: string;
  kind: TokenKind;
  token_hash: string;
  expires_at: string;
  used_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface StaffAudit {
  id: string;
  employee_id: string | null;
  actor_id: string | null;
  action: string;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface Shift {
  id: string;
  employee_id: string;
  station: Station | null;
  started_at: string;
  ended_at: string | null;
  created_at?: string;
  /** Set when the Boss corrected the entry; the originals are kept. */
  original_started_at?: string | null;
  original_ended_at?: string | null;
  corrected_at?: string | null;
  corrected_by?: string | null;
  correction_reason?: string | null;
  /** null = the employee clocked out; otherwise the Boss who closed it. */
  ended_by?: string | null;
}

export interface DiningTable {
  id: string;
  number: number;
  name: string;
  code: string; // permanent public id used in the QR URL
  active: boolean;
  archived_at: string | null;
  created_at: string;
}

export interface Category {
  id: string;
  slug: string;
  name_en: string;
  name_es: string;
  subtitle_en: string | null;
  subtitle_es: string | null;
  sort: number;
  active: boolean;
}

export interface Product {
  id: string;
  category_id: string;
  name_en: string;
  name_es: string;
  description_en: string | null;
  description_es: string | null;
  price_cents: number;
  image_url: string | null;
  station: Station;
  available: boolean;
  popular: boolean;
  sort: number;
  archived_at: string | null;
  created_at: string;
  /** Who created it (null = seeded menu). Station staff may edit only products created by station staff. */
  created_by?: string | null;
  updated_by?: string | null;
}

export interface ModifierGroup {
  id: string;
  name_en: string;
  name_es: string;
  kind: ModifierKind;
  min_select: number;
  max_select: number;
  sort: number;
  /**
   * For optional groups: what the ticket says when nothing is chosen
   * ("No protein" / "Sin proteína"). Null = say nothing.
   */
  none_label_en?: string | null;
  none_label_es?: string | null;
}

export interface ModifierOption {
  id: string;
  group_id: string;
  name_en: string;
  name_es: string;
  price_delta_cents: number;
  is_default: boolean;
  available: boolean;
  sort: number;
  /** Archived options are hidden from the menu; past orders keep their snapshot. */
  archived_at?: string | null;
}

export interface ProductModifierGroup {
  product_id: string;
  group_id: string;
  sort: number;
  /** Options of the group this product does not offer (each drink its own milks). */
  excluded_option_ids?: string[];
}

export type PromoPricing = "PRICE" | "PERCENT" | "AMOUNT" | "NONE";

export interface Promotion {
  id: string;
  internal_name: string;
  title_en: string;
  title_es: string;
  description_en: string | null;
  description_es: string | null;
  /** Flyer, ideally 1080 × 1920 (9:16). */
  image_url: string | null;
  /** Optional alternative flyer for wide screens. */
  image_wide_url: string | null;
  pricing: PromoPricing;
  /** PRICE: bundle price in cents · PERCENT: 1–100 · AMOUNT: cents off · NONE: 0. */
  pricing_value: number;
  starts_at: string | null;
  ends_at: string | null;
  active: boolean;
  auto_popup: boolean;
  priority: number;
  cta_en: string | null;
  cta_es: string | null;
  station: Station | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface PromotionProduct {
  id: string;
  promotion_id: string;
  product_id: string;
  sort: number;
  /** Optional modifier groups not offered on the promotional item. */
  excluded_group_ids: string[];
}

/** Snapshot of the promotion an order item was sold under. */
export interface ItemPromotion {
  id: string;
  /** Same for every item of one promotional bundle in an order. */
  bundle: string;
  title_en: string;
  title_es: string;
  regular_cents: number;
  discount_cents: number;
}

export interface Order {
  id: string;
  /** Daily number shown to everyone: restarts at #101 each business day (Toronto). */
  order_number: number;
  /** YYYY-MM-DD business day (America/Toronto) the number belongs to. */
  business_date: string;
  table_id: string;
  table_name: string;
  status: Status;
  customer_name: string | null;
  notes: string | null;
  language: "en" | "es";
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  payment_method: "PAY_AT_COUNTER";
  /** What the customer said they'd pay with (an indication only). */
  payment_method_selected: PayMethod | null;
  payment_status: PaymentStatus;
  tax_rate_bps: number;
  tip_percent: number | null;
  tip_cents: number;
  /** Canadian cash rounding to $0.05 on the final total (−2…+2 ¢). */
  rounding_cents: number;
  /** What was actually received, set by the cashier on confirmation. */
  paid_method: PayMethod | null;
  paid_amount_cents: number | null;
  paid_at: string | null;
  paid_by: string | null;
  refunded_at: string | null;
  refunded_by: string | null;
  refund_reason: string | null;
  /** Employee who owns the order for sales attribution (first to accept a ticket). */
  handled_by: string | null;
  handled_at: string | null;
  public_token: string;
  client_request_id: string;
  created_at: string;
  ready_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  /** Who accepted the order at the counter (or the first station to accept a ticket), and when. */
  accepted_by?: string | null;
  accepted_at?: string | null;
  /** Reason the employee gave when cancelling. */
  cancel_reason?: string | null;
  /** Paid order that was cancelled: the Boss must review a refund. Never refunded automatically. */
  refund_review?: boolean;
  /** Estimated preparation time (5-minute steps) counted from prep_started_at. */
  prep_minutes?: number | null;
  prep_started_at?: string | null;
  prep_updated_at?: string | null;
  prep_updated_by?: string | null;
  /**
   * Cash payment recorded with "No tax (0%)": the HST removed (tax_cents then
   * holds the tax actually charged, 0). subtotal and items never change.
   */
  tax_waived_cents?: number;
  tax_waived_by?: string | null;
  tax_waived_reason?: string | null;
  /** BAR QR orders only: "For Here" or "Takeaway". null for regular tables and older orders. */
  order_type?: OrderType | null;
}

/** A browser push endpoint for one order (server only). */
export interface PushSubscriptionRow {
  id: string;
  order_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  lang: Lang;
  created_at: string;
  last_sent_at: string | null;
  failures: number;
}

/** VAPID key pair generated on first use (server only; the private key never leaves the server). */
export interface PushConfig {
  id: number;
  vapid_public_key: string;
  vapid_private_key: string;
  created_at: string;
}

export interface StationTicket {
  id: string;
  order_id: string;
  order_number: number;
  table_name: string;
  station: Station;
  status: Status;
  assigned_employee_id: string | null;
  accepted_by: string | null;
  accepted_at: string | null;
  started_by: string | null;
  started_at: string | null;
  ready_at: string | null;
  completed_by: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface SelectedModifier {
  group_id: string;
  group_name_en: string;
  group_name_es: string;
  kind: ModifierKind;
  option_id: string;
  name_en: string;
  name_es: string;
  price_delta_cents: number;
  /** True for the "nothing chosen" line of an optional group ("No protein"). */
  none?: boolean;
}

export interface SelectedExtra {
  extra_id: string;
  name_en: string;
  name_es: string;
  quantity: number; // orders of this extra per unit of the line
  quantity_included: number;
  unit_price_cents: number;
}

export interface OrderItem {
  id: string;
  order_id: string;
  ticket_id: string;
  /** null for an extra sold on its own (then extra_id is set). */
  product_id: string | null;
  extra_id: string | null;
  extras: SelectedExtra[];
  station: Station;
  name_en: string;
  name_es: string;
  quantity: number;
  unit_price_cents: number; // base + modifiers
  line_total_cents: number;
  modifiers: SelectedModifier[];
  notes: string | null;
  /** Set when sold under a promotion (price and title kept as they were). */
  promotion_id?: string | null;
  promotion?: ItemPromotion | null;
  status: Status;
  accepted_by: string | null;
  accepted_at: string | null;
  prepared_by: string | null;
  started_at: string | null;
  ready_by: string | null;
  ready_at: string | null;
  completed_by: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface OrderActivity {
  id: string;
  order_id: string;
  ticket_id: string | null;
  item_id: string | null;
  employee_id: string | null;
  action: string;
  from_status: Status | null;
  to_status: Status | null;
  details: string | null;
  created_at: string;
}

export type PayMethod = "CASH" | "CARD";
export type PaymentStatus = "PENDING" | "PAID" | "REFUNDED" | "CANCELLED";

export interface Extra {
  id: string;
  name_en: string;
  name_es: string;
  description_en: string | null;
  description_es: string | null;
  quantity_included: number;
  unit_en: string | null;
  unit_es: string | null;
  price_cents: number;
  image_url: string | null;
  station: Station;
  available: boolean;
  sold_standalone: boolean;
  sort: number;
  archived_at: string | null;
  created_at: string;
}

export interface ExtraLink {
  id: string;
  extra_id: string;
  product_id: string | null;
  category_id: string | null;
}

export interface Payment {
  id: string;
  order_id: string;
  kind: "PAYMENT" | "REFUND";
  method: PayMethod;
  amount_cents: number;
  subtotal_cents: number;
  tax_cents: number;
  tip_cents: number;
  rounding_cents: number;
  recorded_by: string;
  note: string | null;
  created_at: string;
  /** Cash actually handed over (change = received − amount). Card: the amount charged. */
  received_cents?: number | null;
  /** Set when the order was paid together with others in one table settlement. */
  settlement_id?: string | null;
  /** False when the cashier recorded this cash payment with "No tax (0%)". Older rows: true. */
  tax_applied?: boolean;
  /** HST removed by that choice (the tax that would have been charged). */
  tax_waived_cents?: number;
  tax_waived_by?: string | null;
  tax_waived_reason?: string | null;
}

/** Several orders of a table paid together at the counter (each keeps its own payment row). */
export interface PaymentSettlement {
  id: string;
  client_request_id: string;
  method: PayMethod;
  order_ids: string[];
  subtotal_cents: number;
  tax_cents: number;
  rounding_cents: number;
  total_cents: number;
  received_cents: number;
  recorded_by: string;
  note: string | null;
  created_at: string;
}

/** A Barista / Kitchen / Boss device registered for lock-screen notifications (server only). */
export interface StaffPushSubscriptionRow {
  id: string;
  employee_id: string;
  station: Station;
  endpoint: string;
  p256dh: string;
  auth: string;
  lang: Lang;
  created_at: string;
  last_sent_at: string | null;
  failures: number;
}

/** One employee's own notification sound and volume (server only). */
export interface EmployeeSoundSettings {
  employee_id: string;
  sound_path: string | null;
  sound_name: string | null;
  sound_bytes: number | null;
  sound_duration_ms: number | null;
  volume_pct: number;
  muted: boolean;
  updated_at: string;
}

/** A paired Kitchen Print Agent (server only; the token and pairing code are stored as hashes). */
export interface PrintDevice {
  id: string;
  name: string;
  station: "KITCHEN";
  connection: "WINDOWS" | "NETWORK" | "TEXT";
  printer_name: string | null;
  printer_model: string | null;
  network_host: string | null;
  network_port: number | null;
  paper_width_mm: 58 | 80;
  encoding: "PC850" | "ASCII";
  language: Lang;
  auto_print: boolean;
  active: boolean;
  token_hash: string | null;
  pairing_code_hash: string | null;
  pairing_expires_at: string | null;
  paired_at: string | null;
  last_seen_at: string | null;
  last_print_at: string | null;
  last_error: string | null;
  agent_version: string | null;
  agent_host: string | null;
  available_printers: string[];
  created_by: string | null;
  created_at: string;
  revoked_at: string | null;
}

export type PrintJobStatus = "PENDING" | "PRINTING" | "PRINTED" | "FAILED" | "CANCELLED";

/** What the kitchen printer receives: kitchen items only, no payment or contact details. */
export interface KitchenPrintPayload {
  version: 1;
  kind: "ORIGINAL" | "REPRINT" | "TEST";
  restaurant: string;
  order_number: number | null;
  table: string | null;
  order_type: OrderType | null;
  received_at: string;
  /** Local time, already formatted for America/Toronto ("12:45 PM"). */
  received_local: string;
  printed_for: string;
  order_notes: string | null;
  items: {
    station: "KITCHEN";
    quantity: number;
    name: string;
    choices: { label: string; value: string }[];
    extras: string[];
    notes: string | null;
  }[];
  reprint_of?: string | null;
  reprinted_local?: string | null;
}

export interface PrintJob {
  id: string;
  device_id: string;
  ticket_id: string | null;
  order_id: string | null;
  kind: "ORIGINAL" | "REPRINT" | "TEST";
  idempotency_key: string;
  status: PrintJobStatus;
  payload: KitchenPrintPayload;
  attempts: number;
  next_attempt_at: string;
  claimed_at: string | null;
  claim_expires_at: string | null;
  printed_at: string | null;
  last_error: string | null;
  requested_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AppSetting {
  key: string;
  value: unknown;
  updated_at: string;
  updated_by: string | null;
}

export interface TableRow {
  employees: Employee;
  employee_shifts: Shift;
  dining_tables: DiningTable;
  categories: Category;
  products: Product;
  modifier_groups: ModifierGroup;
  modifier_options: ModifierOption;
  product_modifier_groups: ProductModifierGroup;
  orders: Order;
  station_tickets: StationTicket;
  order_items: OrderItem;
  order_activity: OrderActivity;
  extras: Extra;
  extra_links: ExtraLink;
  payments: Payment;
  app_settings: AppSetting;
  account_tokens: AccountToken;
  staff_audit_log: StaffAudit;
  promotions: Promotion;
  promotion_products: PromotionProduct;
  initial_setup: InitialSetup;
  push_subscriptions: PushSubscriptionRow;
  push_config: PushConfig;
  employee_sound_settings: EmployeeSoundSettings;
  payment_settlements: PaymentSettlement;
  staff_push_subscriptions: StaffPushSubscriptionRow;
  print_devices: PrintDevice;
  print_jobs: PrintJob;
}
export type TableName = keyof TableRow;

/** A station ticket with its items, as shown on the kitchen/barista boards. */
export interface TicketView extends StationTicket {
  items: OrderItem[];
  order_notes: string | null;
  customer_name: string | null;
  payment_method_selected: PayMethod | null;
  payment_status: PaymentStatus;
  paid_method: PayMethod | null;
  /** BAR QR orders: "For Here" / "Takeaway"; null for regular tables. */
  order_type: OrderType | null;
  /** The whole order (all stations): status, acceptance and preparation estimate. */
  order_status: Status;
  order_accepted_at: string | null;
  prep_minutes: number | null;
  prep_started_at: string | null;
}

export interface MenuData {
  categories: (Category & {
    products: (Product & {
      groups: (ModifierGroup & { options: ModifierOption[]; excluded_option_ids: string[] })[];
      /** ids of extras that can be attached to this product */
      extra_ids: string[];
    })[];
  })[];
  extras: (Extra & { product_ids: string[]; category_ids: string[] })[];
  /** Promotions running right now (customer menu) or all of them (admin). */
  promotions: PromotionView[];
  promo_popup: PromoPopupSettings;
  tax_rate_bps: number;
  tax_label: string;
}

export interface PromotionView extends Promotion {
  products: { product_id: string; excluded_group_ids: string[] }[];
  /** Σ regular base prices of the bundle. */
  regular_cents: number;
  /** Bundle price before modifier surcharges. */
  price_cents: number;
  /** All products exist, are on the menu and in stock, and today is within the dates. */
  orderable: boolean;
}

export type PromoPopupMode = "every_visit" | "once_per_session" | "off";
export interface PromoPopupSettings {
  mode: PromoPopupMode;
  /** true: show every popup promotion in turn; false: only the top-priority one. */
  sequence: boolean;
}

export interface StaffSession {
  id: string;
  full_name: string;
  email: string | null;
  username: string | null;
  role: Role;
  can_reassign: boolean;
  can_take_payments: boolean;
  must_change_password: boolean;
  preferred_language: Lang;
  can_manage_products: boolean;
  /** Station staff may change prices only when the Boss allows it. */
  can_edit_prices: boolean;
  can_manage_promotions: boolean;
}
