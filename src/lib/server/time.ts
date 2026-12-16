import { RESTAURANT } from "@/lib/config";

/** Start of the restaurant's local (Toronto) day containing `d`, as a Date. */
export function localDayStart(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: RESTAURANT.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const offset = Math.round((asUtc - d.getTime()) / 60000) * 60000;
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day")) - offset);
}

/** Parse a YYYY-MM-DD as the start of that local day. */
export function localDateStart(ymd: string) {
  const [y, m, day] = ymd.split("-").map(Number);
  // noon UTC is safely inside the local day; then snap to its start
  return localDayStart(new Date(Date.UTC(y, m - 1, day, 12)));
}
