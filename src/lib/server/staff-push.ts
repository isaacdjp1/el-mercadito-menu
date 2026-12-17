import "server-only";
import { z } from "zod";
import { after } from "next/server";
import type { StaffSession, Station } from "@/lib/types";
import { db } from "./db";
import { HttpError } from "./http";
import { allowedEndpoint, pushTo } from "./push";

/**
 * Web push for Barista and Kitchen devices.
 *
 * - Each employee registers their own device; a device (endpoint) belongs to
 *   the last employee who registered it, so a shared tablet follows whoever
 *   signed in on it.
 * - Routing: a new ticket or a cancellation goes to the devices of that
 *   station; a reassignment goes to the employee it was given to.
 * - Messages carry the order number and table only (no names, notes or amounts).
 * - Expired subscriptions (404/410) are deleted; repeated failures too.
 * - The custom order sound plays only while the board is open; in the
 *   background the phone uses its own notification sound.
 */

export const staffSubscribeSchema = z
  .object({
    endpoint: z.string().url().max(2048),
    keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
    lang: z.enum(["en", "es"]).default("en"),
    /** The Boss chooses which station's alerts this device gets. */
    station: z.enum(["KITCHEN", "BARISTA"]).optional(),
  })
  .strict();
const MAX_FAILURES = 5;
const MAX_DEVICES_PER_EMPLOYEE = 5;

function stationFor(staff: StaffSession, wanted?: Station): Station {
  if (staff.role === "KITCHEN" || staff.role === "BARISTA") return staff.role;
  if (staff.role === "ADMIN") return wanted ?? "BARISTA";
  throw new HttpError(403, "Only station staff get ticket notifications");
}

export async function subscribeStaffPush(staff: StaffSession, body: z.infer<typeof staffSubscribeSchema>) {
  if (!allowedEndpoint(body.endpoint)) throw new HttpError(400, "This browser's push service isn't supported", "BAD_ENDPOINT");
  const station = stationFor(staff, body.station);
  const d = db();
  // A device belongs to one employee: whoever registered it last.
  await d.remove("staff_push_subscriptions", { endpoint: body.endpoint });
  const mine = await d.select("staff_push_subscriptions", { employee_id: staff.id }, { order: [{ col: "created_at" }] });
  for (const old of mine.slice(0, Math.max(0, mine.length - MAX_DEVICES_PER_EMPLOYEE + 1))) await d.remove("staff_push_subscriptions", { id: old.id });
  await d.insert("staff_push_subscriptions", {
    employee_id: staff.id,
    station,
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
    lang: body.lang,
    last_sent_at: null,
    failures: 0,
  });
  const delivered = await sendStaffPush([{ endpoint: body.endpoint }], { kind: "test", station, lang: body.lang });
  return { ok: true, station, delivered };
}

export async function unsubscribeStaffPush(staff: StaffSession, endpoint: string) {
  await db().remove("staff_push_subscriptions", { employee_id: staff.id, endpoint });
  return { ok: true };
}

export async function staffPushStatus(staff: StaffSession, endpoint: string | null) {
  if (!endpoint) return { subscribed: false };
  const row = (await db().select("staff_push_subscriptions", { employee_id: staff.id, endpoint }))[0];
  return { subscribed: !!row, station: row?.station ?? null };
}

type StaffEvent =
  | { kind: "test"; station: Station; lang?: "en" | "es" }
  | { kind: "new"; station: Station; order: number; table: string }
  | { kind: "cancelled"; station: Station; order: number; table: string }
  | { kind: "assigned"; station: Station; order: number; table: string };

export function staffMessage(ev: StaffEvent, lang: "en" | "es") {
  const es = lang === "es";
  const table = "table" in ev ? ev.table.replace(/^Table/, es ? "Mesa" : "Table") : "";
  switch (ev.kind) {
    case "test":
      return es
        ? { title: "Notificaciones activadas", body: "Este dispositivo recibirá los tickets nuevos de tu estación." }
        : { title: "Notifications are on", body: "This device will get your station's new tickets." };
    case "new":
      return es ? { title: `Nuevo ticket #${ev.order}`, body: `${table} · toca para abrir el tablero` } : { title: `New ticket #${ev.order}`, body: `${table} · tap to open the board` };
    case "cancelled":
      return es ? { title: `Pedido #${ev.order} cancelado`, body: `${table} · no lo prepares` } : { title: `Order #${ev.order} cancelled`, body: `${table} · don't prepare it` };
    case "assigned":
      return es ? { title: `Ticket #${ev.order} asignado a ti`, body: table } : { title: `Ticket #${ev.order} assigned to you`, body: table };
  }
}

/**
 * Sends to the given devices (or, with no list, to the station's devices /
 * one employee's devices). Returns how many the push service accepted.
 */
export async function sendStaffPush(target: { endpoint: string }[] | { station: Station } | { employeeId: string }, ev: StaffEvent) {
  const d = db();
  const subs = Array.isArray(target)
    ? (await Promise.all(target.map((t) => d.select("staff_push_subscriptions", { endpoint: t.endpoint })))).flat()
    : "station" in target
      ? await d.select("staff_push_subscriptions", { station: target.station })
      : await d.select("staff_push_subscriptions", { employee_id: target.employeeId });
  let delivered = 0;
  await Promise.all(
    subs.map(async (s) => {
      const msg = staffMessage(ev, ev.kind === "test" ? (ev.lang ?? s.lang) : s.lang);
      const payload = JSON.stringify({
        ...msg,
        staff: true,
        event: ev.kind,
        tag: ev.kind === "test" ? "staff-test" : `staff-${ev.kind}-${"order" in ev ? ev.order : ""}`,
        url: s.station === "KITCHEN" ? "/kitchen" : "/barista",
      });
      const r = await pushTo(s, payload, ev.kind === "new" || ev.kind === "cancelled" ? "high" : "normal");
      if (r === "ok") {
        delivered++;
        await d.update("staff_push_subscriptions", { id: s.id }, { last_sent_at: new Date().toISOString(), failures: 0 });
      } else if (r === "gone" || s.failures + 1 >= MAX_FAILURES) await d.remove("staff_push_subscriptions", { id: s.id });
      else await d.update("staff_push_subscriptions", { id: s.id }, { failures: s.failures + 1 });
    }),
  );
  return delivered;
}

/** Fire-and-forget after the response (orders and staff actions stay fast). */
export function notifyStaff(target: { station: Station } | { employeeId: string }, ev: StaffEvent) {
  const run = () =>
    sendStaffPush(target, ev).catch((e) => {
      console.error("staff push failed", ev.kind, (e as Error).message);
    });
  try {
    after(run);
  } catch {
    void run();
  }
}
