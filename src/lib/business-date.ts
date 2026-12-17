// The restaurant's business day (America/Toronto). Pure: used by the server
// (demo numbering, reports) and the screens (dates next to daily numbers).
export const RESTAURANT_TZ = "America/Toronto";
export const FIRST_DAILY_NUMBER = 101;

/** YYYY-MM-DD of the given instant in Toronto (handles DST and midnight). */
export function businessDate(at: Date | string | number = new Date()): string {
  const d = at instanceof Date ? at : new Date(at);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: RESTAURANT_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** "Dec 16" / "16 dic." for a YYYY-MM-DD business date. */
export function shortBusinessDate(ymd: string, lang: "en" | "es" = "en"): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(lang === "es" ? "es-CA" : "en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
}
