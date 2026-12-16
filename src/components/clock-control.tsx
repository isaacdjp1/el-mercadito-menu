"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Shift, Station } from "@/lib/types";
import { api, useNow } from "@/lib/client/hooks";
import { hm } from "@/lib/client/format-time";
import { useStaffLang } from "@/lib/client/use-lang";

/**
 * Clock in / clock out, always visible in staff headers. Times come from the
 * server; the running timer is only a display.
 */
export function ClockControl({ initial, station = null, dark = true }: { initial: Shift | null; station?: Station | null; dark?: boolean }) {
  const { s } = useStaffLang();
  const C = s.clock;
  const [shift, setShift] = useState<Shift | null>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = useNow(30_000);

  // The same control appears in the phone menu and the wide header: always
  // show the server's current state (another device may have clocked in/out).
  useEffect(() => {
    let alive = true;
    api<{ current: Shift | null }>("/api/time")
      .then((r) => alive && setShift(r.current))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const toggle = async () => {
    if (shift && !confirm(C.confirmOut)) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ current: Shift | null }>("/api/time", { method: "POST", json: { action: shift ? "out" : "in", station } });
      setShift(r.current);
    } catch (e) {
      const code = (e as Error & { code?: string }).code;
      setErr(code === "ALREADY_CLOCKED_IN" ? C.already : code === "NOT_CLOCKED_IN" ? C.notIn : (e as Error).message);
      // Resync with the server (another device may have clocked in or out).
      try {
        setShift((await api<{ current: Shift | null }>("/api/time")).current);
      } catch {}
    } finally {
      setBusy(false);
    }
  };

  const pill = dark ? "bg-snow/10 text-snow" : "bg-paper text-ink ring-1 ring-line";
  return (
    <div className="relative flex items-center gap-1" data-testid="clock-control">
      {shift ? (
        <Link href="/time" className={`rounded-full px-3 py-2 text-sm font-semibold whitespace-nowrap tabular-nums ${pill}`} title={C.current}>
          <span className="mr-1.5 inline-block size-2 rounded-full bg-leaf-br align-middle" />
          {C.badge(hm(now - Date.parse(shift.started_at)))}
        </Link>
      ) : (
        <Link href="/time" className={`hidden rounded-full px-3 py-2 text-sm sm:inline-block ${pill} opacity-80`}>
          {s.nav.time}
        </Link>
      )}
      <button
        data-testid={shift ? "clock-out" : "clock-in"}
        onClick={toggle}
        disabled={busy}
        className={`rounded-full px-3.5 py-2 text-sm font-semibold whitespace-nowrap disabled:opacity-60 ${shift ? (dark ? "bg-snow text-ink" : "bg-ink text-snow") : "bg-amber-400 text-ink"}`}
      >
        {shift ? C.clockOut : `⏱ ${C.clockIn}`}
      </button>
      {err && (
        <p role="alert" className="absolute top-full right-0 z-30 mt-2 w-[min(15rem,calc(100vw-24px))] rounded-xl bg-st-cancel px-3 py-2 text-xs font-semibold text-white shadow-xl">
          {err}
        </p>
      )}
    </div>
  );
}
