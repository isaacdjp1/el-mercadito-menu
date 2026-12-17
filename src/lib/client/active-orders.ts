"use client";
// Orders placed from this browser, so the customer can get back to them
// ("View my order"). Stored only on this device: each entry carries the
// order's own secret token, so nobody else's order can ever appear here.
import { useSyncExternalStore } from "react";

export interface ActiveOrder {
  id: string;
  token: string;
  number: number;
  /** Table code, for the tracking link. */
  table: string;
  /** What the customer sees, e.g. "4". */
  label?: string;
  at: number;
}
const KEY = "em_orders";
const MAX_AGE = 18 * 3600 * 1000;
const listeners = new Set<() => void>();
let cache: { raw: string | null; list: ActiveOrder[] } = { raw: null, list: [] };

function read(): ActiveOrder[] {
  if (typeof window === "undefined") return [];
  const raw = localStorage.getItem(KEY);
  if (raw === cache.raw) return cache.list;
  let list: ActiveOrder[] = [];
  try {
    list = (JSON.parse(raw || "[]") as ActiveOrder[]).filter((o) => o && typeof o.id === "string" && typeof o.token === "string" && Date.now() - o.at < MAX_AGE);
  } catch {}
  cache = { raw, list };
  return list;
}
function write(list: ActiveOrder[]) {
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, 10)));
  listeners.forEach((f) => f());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === KEY && l();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
};
const EMPTY: ActiveOrder[] = [];

export function rememberOrder(o: Omit<ActiveOrder, "at">) {
  const list = read().filter((x) => x.id !== o.id);
  write([{ ...o, at: Date.now() }, ...list]);
}
export function forgetOrder(id: string) {
  const list = read();
  if (list.some((x) => x.id === id)) write(list.filter((x) => x.id !== id));
}
export const orderUrl = (o: Pick<ActiveOrder, "id" | "token" | "table">) =>
  `/order/${o.id}?token=${encodeURIComponent(o.token)}${o.table ? `&table=${encodeURIComponent(o.table)}` : ""}`;

export function useActiveOrders() {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}
