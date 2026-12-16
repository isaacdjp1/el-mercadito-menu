// Business configuration for El Mercadito.
export const RESTAURANT = {
  name: "El Mercadito",
  address: "85 Talbot St E, Leamington, ON N8H 1L3",
  phone: "226 402 7890",
  currency: "CAD",
  timezone: "America/Toronto",
};

/** Ontario HST, in basis points (13.00%). Applied server-side to every order. */
export const TAX_RATE_BPS = Number(process.env.TAX_RATE_BPS ?? 1300);

export const MAX_ITEM_QTY = 20;
export const MAX_LINES_PER_ORDER = 40;

export function formatCents(cents: number, lang: "en" | "es" = "en") {
  return new Intl.NumberFormat(lang === "es" ? "es-CA" : "en-CA", {
    style: "currency",
    currency: "CAD",
  }).format(cents / 100);
}

/** El Mercadito's official social profiles (shown in the customer menu header). */
export const SOCIAL_LINKS = {
  instagram: "https://www.instagram.com/elmercadito.cafe?bqrl=dnFwazc0OXNpMWhx",
  facebook: "https://www.facebook.com/share/1FHsCFzGbU/",
} as const;
