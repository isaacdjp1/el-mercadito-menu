"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import type { RealtimeConfig } from "@/lib/server/env";
import type { Role, Status } from "@/lib/types";
import { formatCents } from "@/lib/config";
import { api, clock, elapsed, useLive, useNow } from "@/lib/client/hooks";
import { Money, StatusPill } from "@/components/ui";
import { PageHeader } from "./shell";

interface StationStats {
  total: number;
  byStatus: Record<string, number>;
  avgReadyMinutes: number | null;
}
interface OverviewData {
  totalOrders: number;
  activeOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  salesCents: number;
  subtotalCents: number;
  collectedCents: number;
  collectedCashCents: number;
  collectedCardCents: number;
  pendingCount: number;
  pendingCents: number;
  tables: { total: number; active: number; withOrders: number };
  kitchen: StationStats;
  barista: StationStats;
  hourly: Record<string, number>;
  staff: { id: string; full_name: string; role: Role; on_shift: boolean; actions: number }[];
  recentActivity: { id: string; action: string; employee_name: string; order_number: number | null; created_at: string; details: string | null; order_id: string }[];
  liveOrders: { id: string; order_number: number; table_name: string; status: Status; created_at: string; total_cents: number }[];
}

export function Overview({ realtime }: { realtime: RealtimeConfig }) {
  const [d, setD] = useState<OverviewData | null>(null);
  const now = useNow(15000);
  const load = useCallback(async () => setD(await api<OverviewData>("/api/admin/overview")), []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useLive(realtime, ["orders", "station_tickets", "order_items", "employee_shifts", "payments"], load);

  if (!d) return <p className="text-ink-3">Loading…</p>;
  const hours = Array.from({ length: 11 }, (_, i) => i + 7); // 7:00–17:00
  const maxHour = Math.max(1, ...hours.map((h) => d.hourly[h] ?? 0));

  return (
    <>
      <PageHeader
        eyebrow={new Date().toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Toronto" })}
        title="Today at El Mercadito"
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-6 [&>*]:min-w-0">
        <Kpi
          label="Collected today"
          value={<Money cents={d.collectedCents} />}
          sub={`Cash ${formatCents(d.collectedCashCents)} · Card ${formatCents(d.collectedCardCents)}`}
          accent
        />
        <Kpi label="Awaiting payment" value={<Money cents={d.pendingCents} />} sub={`${d.pendingCount} order${d.pendingCount === 1 ? "" : "s"} · ordered today ${formatCents(d.salesCents)}`} />
        <Kpi label="Total orders" value={d.totalOrders} sub={d.cancelledOrders ? `${d.cancelledOrders} cancelled` : "today"} />
        <Kpi label="Active orders" value={d.activeOrders} sub="in progress now" />
        <Kpi label="Completed" value={d.completedOrders} sub="today" />
        <Kpi label="Active tables" value={`${d.tables.withOrders}/${d.tables.active}`} sub="with open orders" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3 [&>*]:min-w-0">
        <section className="card p-4 sm:p-6 xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <h2 className="font-display text-xl font-medium">Live orders</h2>
            <Link href="/admin/orders?status=ACTIVE" className="text-sm font-semibold text-leaf">
              View all →
            </Link>
          </div>
          {d.liveOrders.length === 0 ? (
            <p className="py-10 text-center text-sm text-ink-3">No open orders right now.</p>
          ) : (
            <ul className="mt-4 divide-y divide-line">
              {d.liveOrders.map((o) => (
                <li key={o.id}>
                  <Link href={`/admin/orders/${o.id}`} className="flex items-center gap-2 py-3 hover:bg-paper/50 sm:gap-4">
                    <span className="w-14 shrink-0 font-display text-xl font-medium tabular-nums sm:w-16 sm:text-2xl">#{o.order_number}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{o.table_name}</span>
                    <span className="hidden shrink-0 text-sm whitespace-nowrap text-ink-3 tabular-nums min-[420px]:inline">{elapsed(o.created_at, now)}</span>
                    <span className="flex shrink-0 flex-col items-end gap-1 min-[420px]:flex-row min-[420px]:items-center min-[420px]:gap-3">
                      <span className="text-right text-sm font-semibold whitespace-nowrap tabular-nums min-[420px]:min-w-24">{formatCents(o.total_cents)}</span>
                      <StatusPill status={o.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-4 sm:p-6">
          <h2 className="font-display text-xl font-medium">Sales by hour</h2>
          <div className="mt-6 flex h-40 items-end gap-0.5 sm:gap-1.5">
            {hours.map((h) => {
              const v = d.hourly[h] ?? 0;
              return (
                <div key={h} className="group relative flex h-full flex-1 flex-col justify-end">
                  <div className="rounded-t-md bg-leaf/80 transition group-hover:bg-leaf" style={{ height: `${Math.max(v ? 4 : 0, (v / maxHour) * 100)}%` }} />
                  <span className="pointer-events-none absolute -top-6 left-1/2 hidden -translate-x-1/2 rounded bg-ink px-1.5 py-0.5 text-[0.65rem] whitespace-nowrap text-snow group-hover:block">
                    {formatCents(v)}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex gap-0.5 text-center text-[0.6rem] text-ink-4 sm:gap-1.5">
            {hours.map((h) => (
              <span key={h} className="min-w-0 flex-1">
                {h > 12 ? h - 12 : h}
              </span>
            ))}
          </div>
        </section>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
        <StationCard title="🍳 Kitchen activity" s={d.kitchen} href="/kitchen" />
        <StationCard title="☕ Barista activity" s={d.barista} href="/barista" />
        <section className="card p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-x-3">
            <h2 className="font-display text-xl font-medium">Employee activity</h2>
            <Link href="/admin/staff" className="text-sm font-semibold text-leaf">
              Staff →
            </Link>
          </div>
          <ul className="mt-4 space-y-2.5">
            {d.staff
              .sort((a, b) => Number(b.on_shift) - Number(a.on_shift) || b.actions - a.actions)
              .map((s) => (
                <li key={s.id} className="flex items-center gap-3 text-sm">
                  <span className={`size-2 rounded-full ${s.on_shift ? "bg-leaf" : "bg-crema"}`} title={s.on_shift ? "On shift" : "Off shift"} />
                  <span className="min-w-0 flex-1 truncate font-medium">{s.full_name}</span>
                  <span className="text-[0.65rem] font-bold tracking-wider text-ink-4 uppercase">{s.role}</span>
                  <span className="shrink-0 text-right whitespace-nowrap text-ink-3 tabular-nums sm:w-20">{s.actions} actions</span>
                </li>
              ))}
          </ul>
        </section>
      </div>

      <section className="card mt-6 p-4 sm:p-6">
        <h2 className="font-display text-xl font-medium">Recent activity</h2>
        <ul className="mt-4 divide-y divide-line text-sm">
          {d.recentActivity.length === 0 && <li className="py-6 text-center text-ink-3">Nothing yet today.</li>}
          {d.recentActivity.map((a) => (
            <li key={a.id} className="flex items-start gap-2 py-2.5 sm:items-center sm:gap-4">
              <span className="w-16 shrink-0 text-ink-4 tabular-nums">{clock(a.created_at)}</span>
              <Link href={`/admin/orders/${a.order_id}`} className="w-12 shrink-0 font-semibold tabular-nums hover:text-leaf sm:w-14">
                #{a.order_number}
              </Link>
              <span className="min-w-0 flex-1 break-words">
                <b>{a.employee_name}</b> · {a.action.replaceAll("_", " ").toLowerCase()}
                {a.details && <span className="text-ink-3"> — {a.details}</span>}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Kpi({ label, value, sub, accent }: { label: string; value: ReactNode; sub: string; accent?: boolean }) {
  return (
    <div className={`rounded-2xl p-4 sm:p-5 ${accent ? "bg-ink text-snow" : "card"}`}>
      <p className={`text-xs font-semibold tracking-wide uppercase ${accent ? "text-snow/60" : "text-ink-3"}`}>{label}</p>
      <p className="mt-2 font-display text-2xl leading-tight font-medium tabular-nums sm:text-3xl">{value}</p>
      <p className={`mt-1 text-xs ${accent ? "text-snow/50" : "text-ink-4"}`}>{sub}</p>
    </div>
  );
}

function StationCard({ title, s, href }: { title: string; s: StationStats; href: string }) {
  const rows: Status[] = ["NEW", "ACCEPTED", "PREPARING", "READY", "COMPLETED"];
  return (
    <section className="card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="font-display text-xl font-medium">{title}</h2>
        <Link href={href} className="text-sm font-semibold text-leaf">
          Open board ↗
        </Link>
      </div>
      <p className="mt-1 text-sm text-ink-3">
        {s.total} tickets today{s.avgReadyMinutes !== null && ` · avg ${s.avgReadyMinutes} min to ready`}
      </p>
      <div className="mt-4 grid grid-cols-5 gap-1 text-center sm:gap-2">
        {rows.map((r) => (
          <div key={r} className="min-w-0 rounded-xl bg-paper py-3">
            <p className="font-display text-2xl font-medium tabular-nums">{s.byStatus[r] ?? 0}</p>
            <p className="mt-0.5 truncate px-0.5 text-[0.6rem] font-bold text-ink-3 capitalize">{(r === "COMPLETED" ? "Done" : r === "PREPARING" ? "Prep" : r).toLowerCase()}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
