"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { employeeSalesDetail } from "@/lib/server/analytics";
import { formatCents } from "@/lib/config";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { StatusPill } from "@/components/ui";
import { localized } from "@/lib/localized";
import { hm } from "@/lib/client/format-time";
import { PageHeader } from "../../../shell";
import { RoleBadge } from "../../../staff/staff-admin";
import { axisMoney, C, Card, presetRange, Tile, type Gran, type Preset } from "../../analytics";

type Data = NonNullable<Awaited<ReturnType<typeof employeeSalesDetail>>>;
const isYmd = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

export function EmployeeSalesDetail({ id, initial }: { id: string; initial: { from?: string; to?: string; g?: string } }) {
  const { lang, s } = useStaffLang();
  const A = s.analytics;
  const S = s.sales;
  const money = useCallback((c: number) => formatCents(c, lang), [lang]);
  const hasInitial = isYmd(initial.from) && isYmd(initial.to);
  const [preset, setPreset] = useState<Preset>(hasInitial ? "custom" : "d30");
  const [range, setRange] = useState(() =>
    hasInitial ? { from: initial.from!, to: initial.to!, g: (["day", "week", "month"].includes(initial.g ?? "") ? initial.g : "day") as Gran } : presetRange("d30"),
  );
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);

  useEffect(() => {
    const qs = new URLSearchParams({ from: range.from, to: range.to, granularity: range.g });
    api<Data>(`/api/admin/analytics/employees/${id}?${qs}`).then(
      (r) => {
        setD(r);
        setError(null);
      },
      (e) => setError((e as Error).message),
    );
  }, [id, range]);

  const fmtKey = useCallback(
    (k: string) => {
      const [y, m, day] = k.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, day, 12));
      const loc = lang === "es" ? "es-MX" : "en-CA";
      return range.g === "month"
        ? dt.toLocaleDateString(loc, { month: "short", year: "2-digit", timeZone: "UTC" })
        : dt.toLocaleDateString(loc, { month: "short", day: "numeric", timeZone: "UTC" });
    },
    [lang, range.g],
  );
  const series = useMemo(() => (d ? d.employee.series.map((b) => ({ ...b, label: fmtKey(b.key) })) : []), [d, fmtKey]);
  const when = (iso: string) =>
    new Date(iso).toLocaleString(lang === "es" ? "es-MX" : "en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  const e = d?.employee;
  return (
    <>
      <Link href="/admin/analytics" className="text-sm font-semibold text-ink-3 hover:text-ink">
        {S.back}
      </Link>
      <PageHeader
        eyebrow={S.title}
        title={e?.full_name ?? "…"}
        actions={
          e && (
            <div className="flex items-center gap-3">
              <RoleBadge role={e.role} s={s} />
              <Link href={`/admin/staff/${id}`} className="btn-ghost btn-sm">
                {s.accounts.profile} →
              </Link>
            </div>
          )
        }
      />

      <div className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        <div>
          <span className="label">{A.range}</span>
          <div className="flex flex-wrap gap-1 rounded-2xl bg-paper p-1 md:rounded-full" role="radiogroup" aria-label={A.range}>
            {(Object.keys(A.presets) as Preset[]).map((p) => (
              <button
                key={p}
                role="radio"
                aria-checked={preset === p}
                onClick={() => {
                  setPreset(p);
                  if (p !== "custom") setRange(presetRange(p));
                }}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold ${preset === p ? "bg-ink text-snow" : "text-ink-3 hover:bg-linen"}`}
              >
                {A.presets[p]}
              </button>
            ))}
          </div>
        </div>
        <label>
          <span className="label">{A.from}</span>
          <input type="date" className="input py-2" value={range.from} max={range.to} onChange={(ev) => (setPreset("custom"), setRange((r) => ({ ...r, from: ev.target.value || r.from })))} />
        </label>
        <label>
          <span className="label">{A.to}</span>
          <input type="date" className="input py-2" value={range.to} min={range.from} onChange={(ev) => (setPreset("custom"), setRange((r) => ({ ...r, to: ev.target.value || r.to })))} />
        </label>
        <label>
          <span className="label">{A.groupBy}</span>
          <select className="input py-2" value={range.g} onChange={(ev) => setRange((r) => ({ ...r, g: ev.target.value as Gran }))}>
            {(["day", "week", "month"] as Gran[]).map((g) => (
              <option key={g} value={g}>
                {A.granularity[g]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && <p className="mb-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
      {!d || !e ? (
        <p className="text-ink-3">{s.common.loading}</p>
      ) : (
        <div className="grid gap-6">
          <section className="grid grid-cols-2 gap-4 lg:grid-cols-5" aria-label={S.title}>
            <Tile label={S.sales} value={money(e.sales)} sub={`${e.paidOrders} ${s.common.orders.toLowerCase()} · ${S.collected.toLowerCase()} ${money(e.collected)}`} hero />
            <Tile label={S.ordersHandled} value={String(e.ordersHandled)} small />
            <Tile label={S.completed} value={String(e.completed)} small />
            <Tile label={S.aov} value={money(e.aov)} small />
            <Tile label={s.attendance.hoursOnProfile} value={hm(e.hoursMs)} small />
          </section>

          <Card title={S.overTime}>
            <div className="flex justify-end">
              <button className="mb-2 text-xs font-semibold text-ink-3 underline" onClick={() => setAsTable((v) => !v)}>
                {asTable ? A.showChart : A.showTable}
              </button>
            </div>
            {asTable ? (
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-sm tabular-nums">
                  <thead className="sticky top-0 bg-white text-left text-xs text-ink-3 uppercase">
                    <tr>
                      <th className="py-1.5">{A.period}</th>
                      <th className="py-1.5 text-right">{S.sales}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {series.map((r) => (
                      <tr key={r.key}>
                        <td className="py-1.5">{r.label}</td>
                        <td className="py-1.5 text-right">{money(r.sales)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="20%">
                    <CartesianGrid vertical={false} stroke={C.grid} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: C.axis }} tickLine={false} axisLine={{ stroke: C.grid }} interval="preserveStartEnd" minTickGap={16} />
                    <YAxis tickFormatter={axisMoney} tick={{ fontSize: 11, fill: C.axis }} tickLine={false} axisLine={false} width={48} />
                    <Tooltip
                      cursor={{ fill: "rgba(18,18,17,0.05)" }}
                      content={(p) => {
                        const x = p.active && p.payload?.[0]?.payload ? (p.payload[0].payload as { label: string; sales: number }) : null;
                        return x ? (
                          <div className="rounded-xl bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-line">
                            <p className="font-semibold text-ink-3">{x.label}</p>
                            <p className="font-bold tabular-nums">{money(x.sales)}</p>
                          </div>
                        ) : null;
                      }}
                    />
                    <Bar dataKey="sales" fill={C.one} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card title={S.prepTitle} sub={S.prepNote}>
              <dl className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-ink-3">{S.ticketsAccepted}</dt>
                  <dd className="font-display text-2xl tabular-nums">{e.ticketsAccepted}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-3">{S.itemsPrepared}</dt>
                  <dd className="font-display text-2xl tabular-nums">{e.itemsPrepared}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-3">{S.ticketsCompleted}</dt>
                  <dd className="font-display text-2xl tabular-nums">{e.ticketsCompleted}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-3">{S.prepValue}</dt>
                  <dd className="font-display text-2xl tabular-nums">{money(e.prepValue)}</dd>
                </div>
              </dl>
              {d.preparedProducts.length > 0 && (
                <ul className="mt-4 grid gap-1 text-sm" data-testid="prepared-products">
                  {d.preparedProducts.slice(0, 8).map((p) => (
                    <li key={p.name_en} className="flex justify-between border-t border-line pt-1">
                      <span>{localized(p, lang)}</span>
                      <span className="font-semibold tabular-nums">{p.qty}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={S.cashierTitle} sub={S.cashierNote}>
              <dl className="grid grid-cols-3 gap-3 text-center">
                <div>
                  <dt className="text-xs text-ink-3">{S.paymentsConfirmed}</dt>
                  <dd className="font-display text-2xl tabular-nums">{e.paymentsConfirmed}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-3">{S.amountConfirmed}</dt>
                  <dd className="font-display text-2xl tabular-nums">{money(e.amountConfirmed)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-3">{S.refunds}</dt>
                  <dd className="font-display text-2xl tabular-nums">{e.refundsRecorded}</dd>
                </div>
              </dl>
              {d.paymentsHandled.length > 0 && (
                <ul className="mt-4 grid max-h-56 gap-1 overflow-auto text-sm" data-testid="payments-handled">
                  {d.paymentsHandled.map((p) => (
                    <li key={p.id} className="flex justify-between gap-3 border-t border-line pt-1">
                      <span className="text-ink-3">
                        {when(p.created_at)} · #{p.order_number ?? "—"} · {p.method === "CASH" ? s.board.payCash : s.board.payCard}
                      </span>
                      <span className={`font-semibold tabular-nums ${p.kind === "REFUND" ? "text-st-cancel" : ""}`}>
                        {p.kind === "REFUND" ? "−" : ""}
                        {money(p.amount_cents)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card title={s.attendance.hoursOnProfile} sub={s.clock.notPayroll}>
            {d.shifts.length === 0 ? (
              <p className="text-sm text-ink-3">{s.clock.noShifts}</p>
            ) : (
              <ul className="grid gap-1 text-sm" data-testid="profile-shifts">
                {d.shifts.map((x) => (
                  <li key={x.id} className="flex justify-between gap-3 border-t border-line pt-1">
                    <span>
                      {when(x.started_at)} → {x.ended_at ? when(x.ended_at) : s.clock.open}
                      {x.corrected && <span className="ml-2 text-xs text-ink-4">({s.clock.corrected})</span>}
                    </span>
                    <span className="font-semibold tabular-nums">{x.ended_at ? hm(Date.parse(x.ended_at) - Date.parse(x.started_at)) : "—"}</span>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/admin/time" className="mt-3 inline-block text-sm font-semibold text-ink-3 underline">
              {s.attendance.viewAll}
            </Link>
          </Card>

          <Card title={S.history}>
            {d.history.length === 0 ? (
              <p className="text-sm text-ink-3">{S.noData}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="border-b border-line text-left text-xs tracking-wide text-ink-3 uppercase">
                    <tr>
                      <th className="py-2 pr-3">{S.order}</th>
                      <th className="px-3 py-2">{S.date}</th>
                      <th className="px-3 py-2">{S.table}</th>
                      <th className="px-3 py-2">{S.status}</th>
                      <th className="px-3 py-2">{S.payment}</th>
                      <th className="py-2 pl-3 text-right">{S.amount}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tabular-nums">
                    {d.history.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2 pr-3">
                          <Link href={`/admin/orders/${o.id}`} className="font-semibold hover:text-leaf">
                            #{o.order_number}
                          </Link>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-ink-3">{when(o.created_at)}</td>
                        <td className="px-3 py-2">{o.table_name.replace(/^Table/, s.common.table)}</td>
                        <td className="px-3 py-2">
                          <StatusPill status={o.status} label={s.status[o.status]} />
                        </td>
                        <td className="px-3 py-2 text-xs font-semibold">
                          {o.payment_status === "PAID" && o.paid_method ? s.board.paidVia(o.paid_method) : s.pay.status[o.payment_status]}
                        </td>
                        <td className="py-2 pl-3 text-right font-semibold">{money(o.total_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
