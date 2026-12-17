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

/**
 * One price format on every screen and device: "$0.50 CAD" in English,
 * "$0,50 CAD" in Spanish. Built from integer cents by hand rather than with
 * Intl, whose es-CA output differs between browsers ("0,50 $", "0,50 CAD",
 * "CA$0.50"). The space before CAD is non-breaking so a price never wraps.
 */
export function formatCents(cents: number, lang: "en" | "es" = "en") {
  const { amount, currency } = moneyParts(cents, lang);
  return `${amount} ${currency}`;
}

/** The two halves of formatCents ("$1,234.50" and "CAD"), for large figures that set the currency smaller. */
export function moneyParts(cents: number, lang: "en" | "es" = "en") {
  const abs = Math.abs(Math.round(cents));
  const [group, decimal] = lang === "es" ? [".", ","] : [",", "."];
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, group);
  const frac = String(abs % 100).padStart(2, "0");
  return { amount: `${cents < 0 && abs > 0 ? "-" : ""}$${whole}${decimal}${frac}`, currency: "CAD" };
}

/** El Mercadito's official social profiles (shown in the customer menu header). */
export const SOCIAL_LINKS = {
  instagram: "https://www.instagram.com/elmercadito.cafe?bqrl=dnFwazc0OXNpMWhx",
  facebook: "https://www.facebook.com/share/1FHsCFzGbU/",
} as const;
