/**
 * "For Here" or "Takeaway", asked ONLY for orders from the BAR QR code.
 *
 * The BAR QR is the table whose name is "BAR" in Admin → Tables & QR (any
 * capitalisation, surrounding spaces ignored). Its permanent QR code and
 * table record stay as they are; regular tables (Table 1, Table 2…) never
 * ask and their orders keep order_type = null.
 */
export type OrderType = "DINE_IN" | "TAKEAWAY";
export const ORDER_TYPES: OrderType[] = ["DINE_IN", "TAKEAWAY"];

export const isBarTable = (name: string | null | undefined) => /^\s*bar\s*$/i.test(name ?? "");

export const ORDER_TYPE_LABEL: Record<"en" | "es", Record<OrderType, string>> = {
  en: { DINE_IN: "For Here", TAKEAWAY: "Takeaway" },
  es: { DINE_IN: "Para Aquí", TAKEAWAY: "Para Llevar" },
};

/** Staff screens: both languages, e.g. "Takeaway / Para Llevar". */
export const orderTypeBilingual = (t: OrderType) => `${ORDER_TYPE_LABEL.en[t]} / ${ORDER_TYPE_LABEL.es[t]}`;
