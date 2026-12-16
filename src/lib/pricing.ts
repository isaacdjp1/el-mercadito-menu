// Pure money math in integer cents. Shared by the server (authoritative) and
// the customer UI (display only — the server recomputes everything).
import type { PayMethod } from "./types";

export const TIP_PERCENTS = [0, 10, 15, 18] as const;
export const MAX_TIP_CENTS = 50000; // $500 safety cap on custom tips

export type TipChoice = { percent: number } | { customCents: number } | null;

/** Tax on the pre-tip subtotal, rounded half-up to the cent. */
export function taxFor(subtotalCents: number, taxRateBps: number) {
  return Math.round((subtotalCents * taxRateBps) / 10000);
}

/**
 * Canadian cash rounding: the final amount payable rounds to the nearest
 * $0.05 (…1,…2 → down; …3,…4 → up; same for 6–9). Applied once, to the total.
 */
export function cashRound(cents: number) {
  return Math.round(cents / 5) * 5;
}

/** Tip is computed on the pre-tax subtotal and is never taxed. */
export function tipFor(subtotalCents: number, tip: TipChoice): { tipCents: number; tipPercent: number | null } {
  if (!tip) return { tipCents: 0, tipPercent: null };
  if ("percent" in tip) {
    const pct = Math.max(0, Math.min(100, Math.round(tip.percent)));
    return { tipCents: Math.round((subtotalCents * pct) / 100), tipPercent: pct };
  }
  return { tipCents: Math.max(0, Math.min(MAX_TIP_CENTS, Math.round(tip.customCents))), tipPercent: null };
}

export interface Totals {
  subtotalCents: number;
  taxCents: number;
  tipCents: number;
  tipPercent: number | null;
  roundingCents: number;
  totalCents: number;
}

/**
 * CARD: regular prices to the cent, optional tip.
 * CASH: no tip ever; subtotal + tax rounded to the nearest 5¢.
 */
export function computeTotals(subtotalCents: number, taxRateBps: number, method: PayMethod, tip: TipChoice = null): Totals {
  const taxCents = taxFor(subtotalCents, taxRateBps);
  if (method === "CASH") {
    const exact = subtotalCents + taxCents;
    const totalCents = cashRound(exact);
    return { subtotalCents, taxCents, tipCents: 0, tipPercent: null, roundingCents: totalCents - exact, totalCents };
  }
  const { tipCents, tipPercent } = tipFor(subtotalCents, tip);
  return { subtotalCents, taxCents, tipCents, tipPercent, roundingCents: 0, totalCents: subtotalCents + taxCents + tipCents };
}
