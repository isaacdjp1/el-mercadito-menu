import type { Lang } from "@/lib/i18n";

/** "7h 05m" / "45m" from milliseconds (hours worked; never money). */
export function hm(ms: number) {
  const m = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
}
/** Same with seconds, for the live session timer. */
export function hms(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return `${h}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
const loc = (lang: Lang) => (lang === "es" ? "es-MX" : "en-CA");
export const tzTime = (iso: string, lang: Lang) => new Date(iso).toLocaleTimeString(loc(lang), { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit" });
export const tzDateTime = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleString(loc(lang), { timeZone: "America/Toronto", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** A YYYY-MM-DD local day label ("Mon, Dec 15"). */
export const dayLabel = (ymd: string, lang: Lang) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString(loc(lang), { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
/** ISO → value for <input type="datetime-local"> in Toronto time. */
export function toLocalInput(iso: string) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}`;
}
/** <input type="datetime-local"> value (Toronto wall time) → ISO with the right offset. */
export function fromLocalInput(v: string) {
  const [d, t] = v.split("T");
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  const guess = Date.UTC(y, mo - 1, da, h, mi);
  // Find Toronto's offset at that instant (DST-aware), then correct.
  const asTz = (ms: number) => {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
    const g = (k: string) => Number(p.find((x) => x.type === k)!.value);
    return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"));
  };
  let ms = guess - (asTz(guess) - guess);
  ms = guess - (asTz(ms) - ms);
  return new Date(ms).toISOString();
}
