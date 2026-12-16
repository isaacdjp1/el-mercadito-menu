// Promotion pricing, shared by the server (authoritative) and the customer
// menu (display only). Integer cents throughout.
import type { Promotion, PromoPricing } from "./types";

/** Bundle price (before modifier surcharges) for a promotion over `regular` cents of base prices. */
export function promoBundlePrice(pricing: PromoPricing, value: number, regular: number): number {
  const v = Math.max(0, Math.trunc(value || 0));
  switch (pricing) {
    case "PRICE":
      return Math.min(v, regular);
    case "PERCENT":
      return regular - Math.round((regular * Math.min(v, 100)) / 100);
    case "AMOUNT":
      return Math.max(0, regular - v);
    default:
      return regular;
  }
}

/**
 * Splits `total` cents across items in proportion to `weights`, as integers
 * that add up to exactly `total` (largest remainders get the leftover cents).
 */
export function allocateCents(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const sum = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (sum <= 0) {
    const base = Math.floor(total / weights.length);
    const out = weights.map(() => base);
    for (let i = 0; i < total - base * weights.length; i++) out[i] += 1;
    return out;
  }
  const raw = weights.map((w) => (total * Math.max(0, w)) / sum);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((s, x) => s + x, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i] += 1;
  return out;
}

/** A promotion is live when it's active, not deleted, and `now` is within its dates. */
export function isPromoLive(p: Pick<Promotion, "active" | "archived_at" | "starts_at" | "ends_at">, now = Date.now()): boolean {
  if (!p.active || p.archived_at) return false;
  if (p.starts_at && Date.parse(p.starts_at) > now) return false;
  if (p.ends_at && Date.parse(p.ends_at) <= now) return false;
  return true;
}

export const PROMO_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
export const PROMO_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
