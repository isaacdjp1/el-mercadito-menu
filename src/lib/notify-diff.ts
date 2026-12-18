/**
 * Decides which station notifications to raise after each board refresh.
 * Pure (no browser APIs) so it is unit-tested in tests/unit/notify.mjs.
 *
 * - "new": a ticket in NEW status (or a kitchen ticket received automatically:
 *   ACCEPTED with nobody assigned) that this device has never announced.
 *   Rings once per ticket, ever (the seen map is persisted per device and
 *   station), so reloads, reconnects, polling and several realtime events for
 *   the same order never ring twice.
 * - "update": something changed on a ticket already on the board that the
 *   employee should notice: items added or cancelled, the ticket handed to
 *   them by someone else, or the order cancelled (it disappears while still
 *   open). Normal progress (accepted → preparing → ready) is not announced.
 * - The first load on a device with no history is a silent baseline.
 */

export interface TicketLike {
  id: string;
  order_number: number;
  status: string;
  assigned_employee_id: string | null;
  items: { id: string; status: string }[];
}

export interface SeenEntry {
  /** item ids (cancelled ones prefixed with "x:") */
  items: string;
  assigned: string | null;
  status: string;
  /** order number, for the cancelled-order message */
  n: number;
  /** last time the ticket was on the board (ms) */
  at: number;
}
export type SeenMap = Record<string, SeenEntry>;

export type UpdateReason = "items" | "assigned" | "cancelled";
export interface NotifyEvent {
  kind: "new" | "update";
  ticketId: string;
  orderNumber: number;
  reason?: UpdateReason;
}

const KEEP_MS = 24 * 3_600_000;
const OPEN = new Set(["NEW", "ACCEPTED", "PREPARING"]);

const itemsSig = (t: TicketLike) =>
  t.items
    .map((i) => (i.status === "CANCELLED" ? `x:${i.id}` : i.id))
    .sort()
    .join(",");

export function diffTickets(opts: {
  seen: SeenMap | null;
  tickets: TicketLike[];
  /** ids on the board at the previous refresh in this tab (null on first refresh) */
  previousIds: string[] | null;
  me: string;
  /** tickets this employee just acted on (their own changes are not announced) */
  ownActions?: Set<string>;
  now?: number;
}): { events: NotifyEvent[]; seen: SeenMap } {
  const now = opts.now ?? Date.now();
  const own = opts.ownActions ?? new Set<string>();
  const baseline = opts.seen === null;
  const prev = opts.seen ?? {};
  const next: SeenMap = {};
  const events: NotifyEvent[] = [];

  for (const t of opts.tickets) {
    const entry: SeenEntry = { items: itemsSig(t), assigned: t.assigned_employee_id, status: t.status, n: t.order_number, at: now };
    const before = prev[t.id];
    next[t.id] = entry;
    if (baseline) continue;
    if (!before) {
      // Kitchen tickets arrive already received (ACCEPTED, nobody assigned): still new to the cook.
      if (t.status === "NEW" || (t.status === "ACCEPTED" && !t.assigned_employee_id)) events.push({ kind: "new", ticketId: t.id, orderNumber: t.order_number });
      continue;
    }
    if (own.has(t.id)) continue;
    if (before.items !== entry.items) events.push({ kind: "update", ticketId: t.id, orderNumber: t.order_number, reason: "items" });
    else if (entry.assigned === opts.me && before.assigned !== opts.me && before.assigned !== null)
      events.push({ kind: "update", ticketId: t.id, orderNumber: t.order_number, reason: "assigned" });
  }

  // Open tickets that vanished since the last refresh in this tab were cancelled.
  if (!baseline && opts.previousIds) {
    const present = new Set(opts.tickets.map((t) => t.id));
    for (const id of opts.previousIds) {
      const before = prev[id];
      if (!present.has(id) && before && OPEN.has(before.status) && !own.has(id)) {
        events.push({ kind: "update", ticketId: id, orderNumber: before.n, reason: "cancelled" });
        next[id] = { ...before, status: "CANCELLED", at: now };
      }
    }
  }

  // Keep recent history so a ticket never rings twice, but don't grow forever.
  for (const [id, e] of Object.entries(prev)) if (!next[id] && now - e.at < KEEP_MS) next[id] = e;
  return { events, seen: next };
}
