"use client";
import { useCallback, useEffect, useState } from "react";
import type { AttendanceData } from "@/lib/server/timeclock";
import { api, useNow } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Modal } from "@/components/ui";
import { PageHeader } from "../shell";
import { RoleBadge } from "../staff/staff-admin";
import { dayLabel, fromLocalInput, hm, toLocalInput, tzDateTime, tzTime } from "@/lib/client/format-time";

type Preset = "today" | "week" | "month" | "custom";
type ShiftRow = AttendanceData["shifts"][number];

const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(d);
function addDays(s: string, n: number) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function presetRange(p: Preset) {
  const today = ymd(new Date());
  if (p === "today") return { from: today, to: today };
  if (p === "week") {
    const [y, m, d] = today.split("-").map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return { from: addDays(today, -((dow + 6) % 7)), to: today };
  }
  return { from: today.slice(0, 8) + "01", to: today };
}

export function AttendanceAdmin() {
  const { lang, s } = useStaffLang();
  const T = s.attendance;
  const [preset, setPreset] = useState<Preset>("week");
  const [range, setRange] = useState(presetRange("week"));
  const [employeeId, setEmployeeId] = useState("");
  const [d, setD] = useState<AttendanceData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<ShiftRow | null>(null);
  const [closing, setClosing] = useState(false);
  const [adding, setAdding] = useState(false);
  const now = useNow(30_000);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ ...range, ...(employeeId ? { employeeId } : {}) });
      setD(await api<AttendanceData>(`/api/admin/time?${q}`));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [range, employeeId]);
  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [load]);

  const live = (startIso: string) => hm(now - Date.parse(startIso));
  const clockedIn = (d?.employees ?? []).filter((e) => e.clockedIn && !e.clockedIn.needs_review);

  return (
    <>
      <PageHeader eyebrow={T.intro} title={T.title} actions={<button className="btn-leaf" onClick={() => setAdding(true)}>{T.addEntry}</button>} />

      <div className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        <div className="flex flex-wrap gap-1 rounded-2xl bg-paper p-1 md:rounded-full" role="radiogroup">
          {(
            [
              ["today", T.today],
              ["week", T.week],
              ["month", T.month],
            ] as const
          ).map(([p, label]) => (
            <button
              key={p}
              role="radio"
              aria-checked={preset === p}
              onClick={() => {
                setPreset(p);
                setRange(presetRange(p));
              }}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ${preset === p ? "bg-ink text-snow" : "text-ink-3 hover:bg-linen"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <label>
          <span className="label">{T.from}</span>
          <input type="date" className="input py-2" value={range.from} max={range.to} onChange={(e) => (setPreset("custom"), setRange((r) => ({ ...r, from: e.target.value || r.from })))} />
        </label>
        <label>
          <span className="label">{T.to}</span>
          <input type="date" className="input py-2" value={range.to} min={range.from} onChange={(e) => (setPreset("custom"), setRange((r) => ({ ...r, to: e.target.value || r.to })))} />
        </label>
        <label>
          <span className="label">{T.employee}</span>
          <select className="input py-2" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} data-testid="att-employee">
            <option value="">{T.allEmployees}</option>
            {(d?.employees ?? []).map((e) => (
              <option key={e.id} value={e.id}>
                {e.full_name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {err && <p className="mb-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{err}</p>}

      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <section className="card p-5" data-testid="att-now">
          <h2 className="font-display text-xl font-medium">
            {T.nowTitle} <span className="text-ink-4 tabular-nums">{clockedIn.length}</span>
          </h2>
          {clockedIn.length === 0 && <p className="mt-3 text-sm text-ink-3">{T.nobody}</p>}
          <ul className="mt-3 grid gap-2">
            {clockedIn.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-paper px-3 py-2">
                <span className="size-2.5 rounded-full bg-leaf" />
                <span className="font-semibold">{e.full_name}</span>
                <RoleBadge role={e.role} s={s} />
                <span className="text-sm text-ink-3">{T.since(tzTime(e.clockedIn!.started_at, lang))}</span>
                <span className="ml-auto font-semibold tabular-nums">{live(e.clockedIn!.started_at)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className={`card p-5 ${d?.needsReview.length ? "ring-2 ring-amber-400" : ""}`} data-testid="att-review">
          <h2 className="font-display text-xl font-medium">
            {T.needsReviewTitle} <span className="text-ink-4 tabular-nums">{d?.needsReview.length ?? 0}</span>
          </h2>
          <p className="text-xs text-ink-3">{T.needsReviewHint}</p>
          <ul className="mt-3 grid gap-2">
            {(d?.needsReview ?? []).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-3 py-2 text-sm">
                <span className="font-semibold">{r.employee_name}</span>
                <span className="text-ink-3">
                  {T.clockIn}: {tzDateTime(r.started_at, lang)}
                </span>
                <button
                  className="btn-ghost ml-auto py-1 text-sm"
                  onClick={() => {
                    setClosing(true);
                    setEdit({ ...r, corrected_by_name: null, ended_by_name: null, needs_review: true, duration_ms: null });
                  }}
                >
                  {T.close}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card mt-6 overflow-x-auto p-5" data-testid="att-totals">
        <h2 className="font-display text-xl font-medium">{T.totals}</h2>
        <table className="mt-3 w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="text-left text-xs text-ink-4 uppercase">
              <th className="py-2 font-semibold">{T.employee}</th>
              <th className="py-2 pl-3 text-right font-semibold whitespace-nowrap">{T.today}</th>
              <th className="py-2 pl-3 text-right font-semibold whitespace-nowrap">{T.week}</th>
              <th className="py-2 pl-3 text-right font-semibold whitespace-nowrap">{T.month}</th>
              <th className="py-2 pl-3 text-right font-semibold whitespace-nowrap">
                {T.range} · {dayLabel(range.from, lang)}–{dayLabel(range.to, lang)}
              </th>
              <th className="py-2 pl-3 text-right font-semibold">{T.shifts}</th>
            </tr>
          </thead>
          <tbody>
            {(d?.employees ?? []).map((e) => (
              <tr key={e.id} className="border-t border-line" data-testid="att-row">
                <td className="py-2">
                  <span className="font-semibold">{e.full_name}</span> <RoleBadge role={e.role} s={s} />
                </td>
                <td className="py-2 pl-3 text-right tabular-nums">{e.todayMs ? hm(e.todayMs) : "—"}</td>
                <td className="py-2 pl-3 text-right tabular-nums">{e.weekMs ? hm(e.weekMs) : "—"}</td>
                <td className="py-2 pl-3 text-right tabular-nums">{e.monthMs ? hm(e.monthMs) : "—"}</td>
                <td className="py-2 pl-3 text-right font-semibold tabular-nums">{e.rangeMs ? hm(e.rangeMs) : "—"}</td>
                <td className="py-2 pl-3 text-right tabular-nums">{e.shiftCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-ink-4">{s.clock.notPayroll}</p>
      </section>

      <section className="card mt-6 overflow-x-auto p-5" data-testid="att-shifts">
        <h2 className="font-display text-xl font-medium">{T.shifts}</h2>
        {d && d.shifts.length === 0 && <p className="mt-3 text-sm text-ink-3">{T.none}</p>}
        {d && d.shifts.length > 0 && (
          <table className="mt-3 w-full min-w-[46rem] text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-4 uppercase">
                <th className="py-2 font-semibold">{T.employee}</th>
                <th className="py-2 pl-3 font-semibold">{T.clockIn}</th>
                <th className="py-2 pl-3 font-semibold">{T.clockOut}</th>
                <th className="py-2 pl-3 text-right font-semibold">{T.duration}</th>
                <th className="py-2 pl-3 font-semibold" />
              </tr>
            </thead>
            <tbody>
              {d.shifts.map((r) => (
                <tr key={r.id} className="border-t border-line align-top" data-testid="att-shift">
                  <td className="py-2 font-semibold">{r.employee_name}</td>
                  <td className="py-2 pl-3 whitespace-nowrap">{tzDateTime(r.started_at, lang)}</td>
                  <td className="py-2 pl-3">
                    {r.ended_at ? (
                      <span className="whitespace-nowrap">{tzDateTime(r.ended_at, lang)}</span>
                    ) : (
                      <span className={`font-semibold ${r.needs_review ? "text-amber-700" : "text-leaf"}`}>{r.needs_review ? `⚠ ${T.needsReviewTitle}` : T.open}</span>
                    )}
                    {r.corrected_at && (
                      <span className="mt-0.5 block text-xs text-ink-3">
                        {T.corrected(r.corrected_by_name ?? "—")} · “{r.correction_reason}”
                        {r.original_started_at && (
                          <span className="block text-ink-4">{T.original(tzDateTime(r.original_started_at, lang), r.original_ended_at ? tzTime(r.original_ended_at, lang) : T.open)}</span>
                        )}
                      </span>
                    )}
                    {!r.corrected_at && r.ended_by_name && <span className="mt-0.5 block text-xs text-ink-3">{T.closedBy(r.ended_by_name)}</span>}
                  </td>
                  <td className="py-2 pl-3 text-right tabular-nums">{r.duration_ms !== null ? hm(r.duration_ms) : r.needs_review ? "—" : live(r.started_at)}</td>
                  <td className="py-2 pl-3 text-right">
                    <button className="btn-ghost py-1 text-sm" data-testid="att-correct" onClick={() => (setClosing(false), setEdit(r))}>
                      {T.correct}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {edit && (
        <CorrectionDialog
          row={edit}
          closing={closing}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            load();
          }}
        />
      )}
      {adding && d && (
        <AddDialog
          employees={d.employees}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            load();
          }}
        />
      )}
    </>
  );
}

function CorrectionDialog({ row, closing, onClose, onSaved }: { row: ShiftRow; closing: boolean; onClose: () => void; onSaved: () => void }) {
  const { s } = useStaffLang();
  const T = s.attendance;
  const [start, setStart] = useState(toLocalInput(row.started_at));
  const [end, setEnd] = useState(row.ended_at ? toLocalInput(row.ended_at) : closing ? toLocalInput(new Date().toISOString()) : "");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/admin/time/${row.id}`, { method: "PATCH", json: { started_at: fromLocalInput(start), ended_at: end ? fromLocalInput(end) : null, reason } });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`${closing ? T.close : T.correct} · ${row.employee_name}`}>
      <form
        className="grid gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="label">{T.clockIn}</span>
            <input className="input" type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            <span className="label">{T.clockOut}</span>
            <input className="input" type="datetime-local" value={end} required={!!row.ended_at || closing} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        <label>
          <span className="label">{T.reason}</span>
          <textarea className="input" required minLength={3} maxLength={300} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="att-reason" />
          <span className="mt-1 block text-xs text-ink-3">{T.reasonHint}</span>
        </label>
        {err && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {s.common.cancel}
          </button>
          <button className="btn-leaf" disabled={busy || reason.trim().length < 3}>
            {T.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AddDialog({ employees, onClose, onSaved }: { employees: AttendanceData["employees"]; onClose: () => void; onSaved: () => void }) {
  const { s } = useStaffLang();
  const T = s.attendance;
  const [employeeId, setEmployeeId] = useState(employees[0]?.id ?? "");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api("/api/admin/time", { method: "POST", json: { employeeId, started_at: fromLocalInput(start), ended_at: fromLocalInput(end), reason } });
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={T.addEntry.replace("+ ", "")}>
      <form
        className="grid gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label>
          <span className="label">{T.employee}</span>
          <select className="input" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.full_name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="label">{T.clockIn}</span>
            <input className="input" type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            <span className="label">{T.clockOut}</span>
            <input className="input" type="datetime-local" required value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        <label>
          <span className="label">{T.reason}</span>
          <textarea className="input" required minLength={3} maxLength={300} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          <span className="mt-1 block text-xs text-ink-3">{T.reasonHint}</span>
        </label>
        {err && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {s.common.cancel}
          </button>
          <button className="btn-leaf" disabled={busy || reason.trim().length < 3 || !start || !end}>
            {T.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
