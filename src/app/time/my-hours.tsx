"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Shift, StaffSession } from "@/lib/types";
import { api, useNow } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { LangSwitch } from "@/app/menu/customer-menu";
import { Wordmark } from "@/components/ui";
import { dayLabel, hm, hms, tzDateTime, tzTime } from "@/lib/client/format-time";

type Row = Shift & { needs_review: boolean; duration_ms: number | null };
interface Summary {
  now: string;
  current: (Shift & { needs_review: boolean }) | null;
  todayMs: number;
  weekMs: number;
  monthMs: number;
  days: { date: string; ms: number }[];
  shifts: Row[];
}

export function MyHours({ staff, home }: { staff: StaffSession; home: string }) {
  const { lang, setLang, s } = useStaffLang();
  const C = s.clock;
  const [d, setD] = useState<Summary | null>(null);
  const [skew, setSkew] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = useNow(1000) + skew;

  const apply = useCallback((r: Summary) => {
    setD(r);
    setSkew(Date.parse(r.now) - Date.now()); // timers follow the server clock
  }, []);
  const load = useCallback(async () => {
    try {
      apply(await api<Summary>("/api/time"));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [apply]);
  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [load]);

  const toggle = async () => {
    if (d?.current && !confirm(C.confirmOut)) return;
    setBusy(true);
    setErr(null);
    try {
      apply(await api<Summary>("/api/time", { method: "POST", json: { action: d?.current ? "out" : "in" } }));
    } catch (e) {
      const code = (e as Error & { code?: string }).code;
      setErr(code === "ALREADY_CLOCKED_IN" ? C.already : code === "NOT_CLOCKED_IN" ? C.notIn : (e as Error).message);
      await load();
    } finally {
      setBusy(false);
    }
  };

  // Live totals: add the running part of the open session (server totals are as of d.now).
  const running = d?.current && !d.current.needs_review ? Math.max(0, now - Date.parse(d.now)) : 0;
  const max = Math.max(1, ...(d?.days ?? []).map((x) => x.ms));

  return (
    <div className="min-h-dvh bg-paper">
      <header className="flex flex-wrap items-center justify-between gap-3 bg-ink px-5 py-3 text-snow">
        <div className="flex items-center gap-3">
          <Wordmark className="text-lg text-snow" />
          <span className="rounded-full bg-snow/15 px-2.5 py-0.5 text-xs font-semibold">⏱ {C.title}</span>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link href={home} className="rounded-full bg-snow/15 px-3 py-1 text-xs font-semibold">
            ← {staff.role === "ADMIN" ? s.board.admin : s.roles[staff.role]}
          </Link>
          <LangSwitch lang={lang} setLang={setLang} dark />
        </div>
      </header>

      <main className="mx-auto grid max-w-4xl gap-6 p-5 sm:p-8">
        <section className="card p-6 sm:p-8" data-testid="my-clock">
          <p className="eyebrow">{staff.full_name}</p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-6">
            <div>
              <p className={`text-sm font-semibold ${d?.current ? "text-leaf" : "text-ink-3"}`}>
                {d?.current ? `● ${C.clockedIn} · ${C.since(tzTime(d.current.started_at, lang))}` : C.clockedOut}
              </p>
              <p className="mt-1 font-display text-6xl font-medium tabular-nums sm:text-7xl" data-testid="session-timer">
                {d?.current ? hms(now - Date.parse(d.current.started_at)) : "0:00:00"}
              </p>
              <p className="mt-1 text-sm text-ink-3">{C.current}</p>
            </div>
            <button
              data-testid={d?.current ? "big-clock-out" : "big-clock-in"}
              onClick={toggle}
              disabled={busy || !d}
              className={`rounded-2xl px-8 py-5 text-xl font-semibold shadow-sm disabled:opacity-60 ${d?.current ? "bg-ink text-snow" : "bg-leaf text-white"}`}
            >
              {d?.current ? C.clockOut : `⏱ ${C.clockIn}`}
            </button>
          </div>
          {d?.current?.needs_review && <p className="mt-4 rounded-xl bg-amber-100 p-3 text-sm text-amber-900">{C.needsReview}</p>}
          {err && (
            <p role="alert" className="mt-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">
              {err}
            </p>
          )}
          <p className="mt-4 text-xs text-ink-4">
            {C.intro} {C.signOutNote} {C.notPayroll}
          </p>
        </section>

        <section className="grid grid-cols-3 gap-3" data-testid="my-totals">
          {(
            [
              [C.today, (d?.todayMs ?? 0) + running],
              [C.week, (d?.weekMs ?? 0) + running],
              [C.month, (d?.monthMs ?? 0) + running],
            ] as const
          ).map(([label, ms]) => (
            <div key={label} className="card p-4">
              <p className="text-xs font-semibold tracking-wide text-ink-4 uppercase">{label}</p>
              <p className="mt-1 font-display text-3xl font-medium tabular-nums">{hm(ms)}</p>
            </div>
          ))}
        </section>

        <section className="card p-6">
          <h2 className="font-semibold">{C.lastDays}</h2>
          <ul className="mt-3 grid gap-1.5">
            {(d?.days ?? []).map((x) => (
              <li key={x.date} className="grid grid-cols-[7.5rem_1fr_4.5rem] items-center gap-3 text-sm">
                <span className="text-ink-3">{dayLabel(x.date, lang)}</span>
                <span className="h-3 rounded-full bg-paper">
                  <span className="block h-3 rounded-full bg-ink" style={{ width: `${(x.ms / max) * 100}%`, minWidth: x.ms ? 6 : 0 }} />
                </span>
                <span className="text-right tabular-nums">{x.ms ? hm(x.ms) : "—"}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card overflow-x-auto p-6">
          <h2 className="font-semibold">{C.previous}</h2>
          {d && d.shifts.length === 0 && <p className="mt-3 text-sm text-ink-3">{C.noShifts}</p>}
          {d && d.shifts.length > 0 && (
            <table className="mt-3 w-full min-w-[30rem] text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-4 uppercase">
                  <th className="py-2 font-semibold">{C.start}</th>
                  <th className="py-2 font-semibold">{C.end}</th>
                  <th className="py-2 text-right font-semibold">{C.duration}</th>
                </tr>
              </thead>
              <tbody>
                {d.shifts.map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <td className="py-2">{tzDateTime(r.started_at, lang)}</td>
                    <td className="py-2">
                      {r.ended_at ? tzTime(r.ended_at, lang) : <span className="font-semibold text-leaf">{C.open}</span>}
                      {r.corrected_at && <span className="ml-2 rounded bg-paper px-1.5 py-0.5 text-[0.65rem] font-semibold text-ink-3">{C.corrected}</span>}
                    </td>
                    <td className="py-2 text-right tabular-nums">{r.duration_ms !== null ? hm(r.duration_ms) : r.needs_review ? "⚠" : hm(now - Date.parse(r.started_at))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </div>
  );
}
