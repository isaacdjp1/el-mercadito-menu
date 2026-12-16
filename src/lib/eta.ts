// Preparation estimate helpers shared by the server (notifications) and the pages.
import type { Lang } from "./i18n";

/** Estimates move in 5-minute steps between 5 minutes and 4 hours. */
export const PREP_MIN = 5;
export const PREP_MAX = 240;
export const PREP_STEP = 5;
export const validPrepMinutes = (m: unknown): m is number =>
  typeof m === "number" && Number.isInteger(m) && m >= PREP_MIN && m <= PREP_MAX && m % PREP_STEP === 0;

/** Expected ready time = estimate start + estimated minutes (null until accepted). */
export function etaOf(o: { prep_minutes?: number | null; prep_started_at?: string | null }) {
  if (!o.prep_minutes || !o.prep_started_at) return null;
  return new Date(Date.parse(o.prep_started_at) + o.prep_minutes * 60000).toISOString();
}

/** "12:45 PM" / "12:45 p. m." in the restaurant's time zone. */
export function readyClock(iso: string, lang: Lang) {
  const s = new Date(iso).toLocaleTimeString(lang === "es" ? "es-US" : "en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Toronto",
  });
  // Same output on every engine: "12:45 PM" / "12:45 p. m."
  return lang === "es" ? s.replace(/\s*([ap])\.?\s*m\.?$/i, (_, x: string) => ` ${x.toLowerCase()}. m.`) : s.replace(/\s+/g, " ");
}

/** Whole minutes left until the estimate (never negative). */
export function minutesLeft(etaIso: string, now: number) {
  return Math.max(0, Math.ceil((Date.parse(etaIso) - now) / 60000));
}
