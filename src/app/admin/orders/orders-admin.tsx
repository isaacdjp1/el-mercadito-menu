"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { RealtimeConfig } from "@/lib/server/env";
import type { Order, Station, Status } from "@/lib/types";
import { formatCents } from "@/lib/config";
import { api, clock, useLive } from "@/lib/client/hooks";
import { Empty, OrderTypeBadge, StationBadge, StatusPill } from "@/components/ui";
import { PageHeader } from "../shell";
import { useStaffLang } from "@/lib/client/use-lang";
import { shortBusinessDate } from "@/lib/business-date";

type Row = Order & { tickets: { id: string; station: Station; status: Status; assigned_employee_id: string | null }[] };

function todayLocal() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date());
}

export function OrdersAdmin({
  realtime,
  tables,
  employees,
  initial,
}: {
  realtime: RealtimeConfig;
  tables: { id: string; name: string }[];
  employees: { id: string; name: string; role: string }[];
  initial: Record<string, string>;
}) {
  const [f, setF] = useState<Record<string, string>>({ date: todayLocal(), ...initial });
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const names = Object.fromEntries(employees.map((e) => [e.id, e.name]));
  const { lang, s: L } = useStaffLang();

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
      setRows((await api<{ orders: Row[] }>(`/api/admin/orders?${qs}`)).orders);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [f]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useLive(realtime, ["orders", "station_tickets", "payments"], load);

  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const total = (rows ?? []).filter((o) => o.status !== "CANCELLED").reduce((s, o) => s + o.total_cents, 0);

  return (
    <>
      <PageHeader eyebrow={rows ? `${rows.length} orders · ${formatCents(total)}` : "Loading…"} title="Orders" />

      <div className="card mb-6 grid gap-3 p-4 sm:grid-cols-3 xl:grid-cols-9">
        <label>
          <span className="label">Date</span>
          <input type="date" className="input" value={f.date ?? ""} onChange={(e) => set("date", e.target.value)} />
        </label>
        <label>
          <span className="label">#</span>
          <input className="input tabular-nums" inputMode="numeric" placeholder="101" value={f.number ?? ""} onChange={(e) => set("number", e.target.value.replace(/[^0-9]/g, ""))} data-testid="order-number-filter" />
        </label>
        <label>
          <span className="label">Status</span>
          <select className="input" value={f.status ?? ""} onChange={(e) => set("status", e.target.value)}>
            <option value="">Any</option>
            <option value="ACTIVE">Active (not done)</option>
            {(["NEW", "ACCEPTED", "PREPARING", "READY", "COMPLETED", "CANCELLED"] as Status[]).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Table</span>
          <select className="input" value={f.table ?? ""} onChange={(e) => set("table", e.target.value)}>
            <option value="">All tables</option>
            {tables.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Station</span>
          <select className="input" value={f.station ?? ""} onChange={(e) => set("station", e.target.value)}>
            <option value="">Both</option>
            <option value="KITCHEN">Kitchen</option>
            <option value="BARISTA">Barista</option>
          </select>
        </label>
        <label>
          <span className="label">Employee</span>
          <select className="input" value={f.employee ?? ""} onChange={(e) => set("employee", e.target.value)}>
            <option value="">Anyone</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">{L.orders.payment}</span>
          <select className="input" value={f.payment ?? ""} onChange={(e) => set("payment", e.target.value)}>
            <option value="">{L.orders.allPayments}</option>
            {(["PENDING", "PAID", "REFUNDED", "CANCELLED"] as const).map((p) => (
              <option key={p} value={p}>
                {L.pay.status[p]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">{L.analytics.cash} / {L.analytics.card}</span>
          <select className="input" value={f.method ?? ""} onChange={(e) => set("method", e.target.value)}>
            <option value="">{L.orders.allMethods}</option>
            <option value="CASH">{L.pay.method.CASH}</option>
            <option value="CARD">{L.pay.method.CARD}</option>
          </select>
        </label>
        <div className="flex items-end">
          <button className="btn-ghost w-full" onClick={() => setF({ date: todayLocal() })}>
            Reset filters
          </button>
        </div>
      </div>

      {error && <p className="mb-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
      {rows && rows.length === 0 && <Empty>No orders match these filters.</Empty>}
      {rows && rows.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs tracking-wide text-ink-3 uppercase">
              <tr>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Table</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Stations</th>
                <th className="px-4 py-3">{L.orders.payment}</th>
                <th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((o) => (
                <tr key={o.id} className="hover:bg-paper/60">
                  <td className="px-4 py-3">
                    <Link href={`/admin/orders/${o.id}`} className="font-display text-lg font-medium tabular-nums hover:text-leaf">
                      #{o.order_number}
                    </Link>
                    {o.customer_name && <span className="block max-w-40 truncate text-xs text-ink-3">{o.customer_name}</span>}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-ink-3 tabular-nums">
                    {clock(o.created_at)}
                    {o.business_date && <span className="block text-[11px] text-ink-4">{shortBusinessDate(o.business_date, lang)}</span>}
                  </td>
                  <td className="px-4 py-3 font-medium whitespace-nowrap">
                    {o.table_name}
                    {o.order_type && (
                      <span className="mt-0.5 block">
                        <OrderTypeBadge type={o.order_type} />
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <StatusPill status={o.status} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      {o.tickets.map((t) => (
                        <span key={t.id} className="inline-flex items-center gap-1.5">
                          <StationBadge station={t.station} />
                          <StatusPill status={t.status} />
                          {t.assigned_employee_id && <span className="text-xs text-ink-3">{names[t.assigned_employee_id]}</span>}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-xs font-bold ${
                          o.payment_status === "PAID" ? "text-leaf" : o.payment_status === "PENDING" ? "text-st-new" : "text-st-cancel"
                        }`}
                      >
                        {o.payment_status === "PAID" && o.paid_method ? L.board.paidVia(o.paid_method) : o.payment_status === "PENDING" ? L.board.unpaid : L.pay.status[o.payment_status]}
                      </span>
                      {o.refund_review && <span className="rounded-full bg-st-cancel px-2 py-0.5 text-[0.65rem] font-bold text-white">{L.flow.refundReview}</span>}
                      {(o.tax_waived_cents ?? 0) > 0 && (
                        <span className="rounded-full bg-st-new-bg px-2 py-0.5 text-[0.65rem] font-bold text-st-new" data-testid="no-tax-badge">
                          {L.cashier.noTaxBadge}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={`px-4 py-3 text-right font-semibold whitespace-nowrap tabular-nums ${o.status === "CANCELLED" ? "text-ink-4 line-through" : ""}`}>{formatCents(o.total_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
