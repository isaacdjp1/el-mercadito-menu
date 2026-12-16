import "server-only";
import { z } from "zod";
import { RESTAURANT } from "@/lib/config";
import type { Employee, Shift, StaffSession, Station } from "@/lib/types";
import { db } from "./db";
import { HttpError } from "./http";
import { audit } from "./audit";
import { localDateStart } from "./time";

/**
 * Attendance: clock in / clock out and hours worked. Not payroll: no wages
 * are calculated. All day/week/month boundaries are America/Toronto local
 * time (weeks start Monday); shifts that cross midnight are split by day.
 *
 * Rules:
 * - one open shift per employee (also a unique index in Postgres);
 * - employees only clock themselves in or out, at the server's clock;
 * - only the Boss corrects entries, with a reason, keeping the original times
 *   and writing the change to staff_audit_log;
 * - an open shift older than STALE_HOURS is "needs review": it's excluded from
 *   totals until the Boss closes or corrects it (forgotten clock-outs, dead
 *   tablets) instead of silently inflating hours.
 */

export const STALE_HOURS = 16;
const H = 3_600_000;

const ymdFmt = new Intl.DateTimeFormat("en-CA", { timeZone: RESTAURANT.timezone, year: "numeric", month: "2-digit", day: "2-digit" });
export const ymdOf = (ms: number) => ymdFmt.format(new Date(ms));
export function addDaysYmd(ymd: string, n: number) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function weekStartYmd(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDaysYmd(ymd, -((dow + 6) % 7));
}
const monthStartYmd = (ymd: string) => ymd.slice(0, 8) + "01";
const dayStartMs = (ymd: string) => localDateStart(ymd).getTime();

export const isStale = (s: Pick<Shift, "started_at" | "ended_at">, now = Date.now()) =>
  !s.ended_at && now - Date.parse(s.started_at) > STALE_HOURS * H;

/** The [start, end) milliseconds a shift counts for (null when it doesn't count yet). */
function countedSpan(s: Shift, now: number): [number, number] | null {
  if (isStale(s, now)) return null;
  const start = Date.parse(s.started_at);
  const end = s.ended_at ? Date.parse(s.ended_at) : now;
  return end > start ? [start, end] : null;
}

/** Milliseconds worked per local day (YYYY-MM-DD) across the given shifts. */
export function msByDay(shifts: Shift[], now = Date.now()) {
  const out = new Map<string, number>();
  for (const s of shifts) {
    const span = countedSpan(s, now);
    if (!span) continue;
    let ymd = ymdOf(span[0]);
    while (dayStartMs(ymd) < span[1]) {
      const a = Math.max(span[0], dayStartMs(ymd));
      const b = Math.min(span[1], dayStartMs(addDaysYmd(ymd, 1)));
      if (b > a) out.set(ymd, (out.get(ymd) ?? 0) + (b - a));
      ymd = addDaysYmd(ymd, 1);
    }
  }
  return out;
}
const sumRange = (byDay: Map<string, number>, from: string, to: string) =>
  [...byDay].reduce((n, [d, ms]) => (d >= from && d <= to ? n + ms : n), 0);

// ───────────────────────────── Employee actions ─────────────────────────────

export async function currentShift(employeeId: string) {
  return (await db().select("employee_shifts", { employee_id: employeeId, ended_at: null }))[0] ?? null;
}

export async function clockIn(staff: StaffSession, station: Station | null) {
  if (await currentShift(staff.id)) throw new HttpError(409, "You are already clocked in", "ALREADY_CLOCKED_IN");
  let shift: Shift;
  try {
    [shift] = await db().insert("employee_shifts", { employee_id: staff.id, station, started_at: new Date().toISOString(), ended_at: null });
  } catch (e) {
    // Two devices pressing at once: the unique index one_open_shift_per_employee wins.
    if (e instanceof Error && /duplicate|unique|one_open_shift/i.test(e.message))
      throw new HttpError(409, "You are already clocked in", "ALREADY_CLOCKED_IN");
    throw e;
  }
  // Demo mode has no unique index: if a race slipped through, keep the first and drop ours.
  const open = await db().select("employee_shifts", { employee_id: staff.id, ended_at: null }, { order: [{ col: "started_at" }] });
  if (open.length > 1 && open[0].id !== shift.id) {
    await db().remove("employee_shifts", { id: shift.id });
    throw new HttpError(409, "You are already clocked in", "ALREADY_CLOCKED_IN");
  }
  await audit(staff.id, staff.id, "CLOCK_IN", { shift_id: shift.id, station });
  return shift;
}

export async function clockOut(staff: StaffSession) {
  const now = new Date().toISOString();
  // Conditional update: only an open shift can be closed, and only once.
  const [closed] = await db().update("employee_shifts", { employee_id: staff.id, ended_at: null }, { ended_at: now, ended_by: null });
  if (!closed) throw new HttpError(409, "You are not clocked in", "NOT_CLOCKED_IN");
  await audit(staff.id, staff.id, "CLOCK_OUT", { shift_id: closed.id, minutes: Math.round((Date.parse(now) - Date.parse(closed.started_at)) / 60000) });
  return closed;
}

/** Closes an employee's open shift on their behalf (deactivation). */
export async function endShift(employeeId: string, endedBy: string | null = null) {
  const [closed] = await db().update("employee_shifts", { employee_id: employeeId, ended_at: null }, { ended_at: new Date().toISOString(), ended_by: endedBy });
  if (closed && endedBy) await audit(employeeId, endedBy, "SHIFT_CLOSED_BY_BOSS", { shift_id: closed.id });
  return closed ?? null;
}

/** What an employee sees about their own hours. */
export async function mySummary(employeeId: string) {
  const now = Date.now();
  const shifts = await db().select("employee_shifts", { employee_id: employeeId }, { order: [{ col: "started_at", asc: false }] });
  const byDay = msByDay(shifts, now);
  const today = ymdOf(now);
  const open = shifts.find((s) => !s.ended_at) ?? null;
  return {
    now: new Date(now).toISOString(),
    current: open ? { ...open, needs_review: isStale(open, now) } : null,
    todayMs: byDay.get(today) ?? 0,
    weekMs: sumRange(byDay, weekStartYmd(today), today),
    monthMs: sumRange(byDay, monthStartYmd(today), today),
    days: Array.from({ length: 14 }, (_, i) => addDaysYmd(today, -i)).map((d) => ({ date: d, ms: byDay.get(d) ?? 0 })),
    shifts: shifts.slice(0, 30).map((s) => ({ ...s, needs_review: isStale(s, now), duration_ms: s.ended_at ? Date.parse(s.ended_at) - Date.parse(s.started_at) : null })),
  };
}

// ───────────────────────────── Boss: attendance ─────────────────────────────

export const attendanceQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  employeeId: z.string().uuid().optional(),
});

export async function attendance(q: z.infer<typeof attendanceQuerySchema>) {
  if (q.from > q.to) [q.from, q.to] = [q.to, q.from];
  const now = Date.now();
  const today = ymdOf(now);
  const d = db();
  // A shift that started up to STALE_HOURS before the range can still overlap it.
  const since = new Date(dayStartMs(q.from) - 2 * STALE_HOURS * H).toISOString();
  const [employees, recent, openAll] = await Promise.all([
    d.select("employees", {}, { order: [{ col: "full_name" }] }),
    d.select("employee_shifts", { started_at: { gte: since } }, { order: [{ col: "started_at", asc: false }] }),
    d.select("employee_shifts", { ended_at: null }),
  ]);
  const shifts = [...recent, ...openAll.filter((o) => !recent.some((r) => r.id === o.id))];
  const rangeEnd = dayStartMs(addDaysYmd(q.to, 1));
  const inRange = shifts.filter((s) => Date.parse(s.started_at) < rangeEnd && (s.ended_at ? Date.parse(s.ended_at) : now) > dayStartMs(q.from));
  const days: string[] = [];
  for (let x = q.from; x <= q.to; x = addDaysYmd(x, 1)) days.push(x);
  const names = new Map(employees.map((e) => [e.id, e.full_name]));
  const rows = employees
    .filter((e) => (!q.employeeId || e.id === q.employeeId) && (e.active || inRange.some((s) => s.employee_id === e.id)))
    .map((e: Employee) => {
      const mine = shifts.filter((s) => s.employee_id === e.id);
      const byDay = msByDay(mine, now);
      const open = mine.find((s) => !s.ended_at) ?? null;
      return {
        id: e.id,
        full_name: e.full_name,
        role: e.role,
        active: e.active,
        clockedIn: open ? { shift_id: open.id, started_at: open.started_at, needs_review: isStale(open, now) } : null,
        rangeMs: sumRange(byDay, q.from, q.to),
        todayMs: byDay.get(today) ?? 0,
        weekMs: sumRange(byDay, weekStartYmd(today), today),
        monthMs: sumRange(byDay, monthStartYmd(today), today),
        daily: days.map((day) => ({ date: day, ms: byDay.get(day) ?? 0 })),
        shiftCount: inRange.filter((s) => s.employee_id === e.id).length,
      };
    });
  return {
    query: q,
    now: new Date(now).toISOString(),
    days,
    employees: rows,
    shifts: inRange
      .filter((s) => !q.employeeId || s.employee_id === q.employeeId)
      .sort((a, b) => (a.started_at < b.started_at ? 1 : -1))
      .map((s) => ({
        ...s,
        employee_name: names.get(s.employee_id) ?? "—",
        corrected_by_name: s.corrected_by ? (names.get(s.corrected_by) ?? "—") : null,
        ended_by_name: s.ended_by ? (names.get(s.ended_by) ?? "—") : null,
        needs_review: isStale(s, now),
        duration_ms: s.ended_at ? Date.parse(s.ended_at) - Date.parse(s.started_at) : null,
      })),
    needsReview: openAll.filter((s) => isStale(s, now)).map((s) => ({ ...s, employee_name: names.get(s.employee_id) ?? "—" })),
  };
}
export type AttendanceData = Awaited<ReturnType<typeof attendance>>;

const iso = z.string().datetime({ offset: true });
export const correctionSchema = z
  .object({
    started_at: iso,
    ended_at: iso.nullable(),
    reason: z.string().trim().min(3, "Give a reason for the correction").max(300),
  })
  .strict();
export const addShiftSchema = correctionSchema.extend({ employeeId: z.string().uuid(), ended_at: iso });

async function assertValidSpan(employeeId: string, start: string, end: string | null, ignoreId: string | null) {
  const s = Date.parse(start);
  const e = end ? Date.parse(end) : null;
  const now = Date.now() + 60_000;
  if (s > now || (e !== null && e > now)) throw new HttpError(400, "Times can't be in the future", "FUTURE_TIME");
  if (e !== null && e <= s) throw new HttpError(400, "Clock-out must be after clock-in", "BAD_RANGE");
  if (e !== null && e - s > 24 * H) throw new HttpError(400, "A single shift can't be longer than 24 hours", "TOO_LONG");
  const others = (await db().select("employee_shifts", { employee_id: employeeId })).filter((x) => x.id !== ignoreId);
  for (const o of others) {
    const os = Date.parse(o.started_at);
    const oe = o.ended_at ? Date.parse(o.ended_at) : Infinity;
    if (s < oe && (e ?? Infinity) > os) throw new HttpError(409, "This overlaps another shift of the same employee", "OVERLAP");
  }
}

/** Boss: correct a time entry. Original times are kept; the change is audited. */
export async function correctShift(actor: StaffSession, shiftId: string, body: z.infer<typeof correctionSchema>) {
  const d = db();
  const s = (await d.select("employee_shifts", { id: shiftId }))[0];
  if (!s) throw new HttpError(404, "Time entry not found");
  const started = new Date(body.started_at).toISOString();
  const ended = body.ended_at ? new Date(body.ended_at).toISOString() : null;
  await assertValidSpan(s.employee_id, started, ended, s.id);
  const now = new Date().toISOString();
  const [updated] = await d.update("employee_shifts", { id: shiftId }, {
    started_at: started,
    ended_at: ended,
    original_started_at: s.corrected_at ? (s.original_started_at ?? null) : s.started_at,
    original_ended_at: s.corrected_at ? (s.original_ended_at ?? null) : s.ended_at,
    corrected_at: now,
    corrected_by: actor.id,
    correction_reason: body.reason,
    ended_by: ended && !s.ended_at ? actor.id : (s.ended_by ?? null),
  });
  await audit(s.employee_id, actor.id, "SHIFT_CORRECTED", {
    shift_id: shiftId,
    before: { started_at: s.started_at, ended_at: s.ended_at },
    after: { started_at: started, ended_at: ended },
    reason: body.reason,
  });
  return updated;
}

/** Boss: add a missing entry (forgot to clock in). Audited, never overlapping. */
export async function addShift(actor: StaffSession, body: z.infer<typeof addShiftSchema>) {
  const emp = (await db().select("employees", { id: body.employeeId }))[0];
  if (!emp) throw new HttpError(404, "Employee not found");
  const started = new Date(body.started_at).toISOString();
  const ended = new Date(body.ended_at).toISOString();
  await assertValidSpan(emp.id, started, ended, null);
  const now = new Date().toISOString();
  const [s] = await db().insert("employee_shifts", {
    employee_id: emp.id,
    station: null,
    started_at: started,
    ended_at: ended,
    original_started_at: null,
    original_ended_at: null,
    corrected_at: now,
    corrected_by: actor.id,
    correction_reason: body.reason,
    ended_by: actor.id,
  });
  await audit(emp.id, actor.id, "SHIFT_ADDED", { shift_id: s.id, started_at: started, ended_at: ended, reason: body.reason });
  return s;
}
