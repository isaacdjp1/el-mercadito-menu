"use client";
import { OrderTypeBadge } from "@/components/ui";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { RealtimeConfig } from "@/lib/server/env";
import Link from "next/link";
import type { AnalyticsData, EmployeeSalesData } from "@/lib/server/analytics";
import { formatCents } from "@/lib/config";
import { api, useLive } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { PageHeader } from "../shell";
import { RoleBadge } from "../staff/staff-admin";

// Validated with the dataviz palette checker (light surface): CVD ΔE 23.6, contrast ≥ 3:1.
export const C = { cash: "#3d8c4a", card: "#257de0", one: "#3d3c38", grid: "rgba(18,18,17,0.08)", axis: "#6b6963" };
export type Gran = "day" | "week" | "month";
export type Preset = "today" | "d7" | "d30" | "month" | "year" | "custom";

const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(d);
function addDays(s: string, n: number) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function presetRange(p: Preset): { from: string; to: string; g: Gran } {
  const today = ymd(new Date());
  switch (p) {
    case "today":
      return { from: today, to: today, g: "day" };
    case "d7":
      return { from: addDays(today, -6), to: today, g: "day" };
    case "month":
      return { from: today.slice(0, 8) + "01", to: today, g: "day" };
    case "year":
      return { from: today.slice(0, 5) + "01-01", to: today, g: "month" };
    default:
      return { from: addDays(today, -29), to: today, g: "day" };
  }
}

export function Analytics({ realtime }: { realtime: RealtimeConfig }) {
  const { lang, s } = useStaffLang();
  const A = s.analytics;
  const money = useCallback((c: number) => formatCents(c, lang), [lang]);
  const [preset, setPreset] = useState<Preset>("d30");
  const [range, setRange] = useState(() => presetRange("d30"));
  const [d, setD] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ from: range.from, to: range.to, granularity: range.g });
      setD(await api<AnalyticsData>(`/api/admin/analytics?${qs}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [range]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useLive(realtime, ["payments", "orders"], load, { pollMs: 60000 });

  const pick = (p: Preset) => {
    setPreset(p);
    if (p !== "custom") setRange(presetRange(p));
  };

  const fmtKey = useCallback(
    (k: string) => {
      const [y, m, day] = k.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, day, 12));
      const loc = lang === "es" ? "es-MX" : "en-CA";
      if (range.g === "month") return dt.toLocaleDateString(loc, { month: "short", year: "2-digit", timeZone: "UTC" });
      return dt.toLocaleDateString(loc, { month: "short", day: "numeric", timeZone: "UTC" });
    },
    [lang, range.g],
  );

  return (
    <>
      <PageHeader eyebrow={A.intro} title={A.title} />

      {/* Filters: one row, above everything they scope */}
      <div className="card mb-6 flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-0">
          <span className="label">{A.range}</span>
          {/* Rounded rectangle, not a pill: on phones the presets wrap onto two or three rows. */}
          <div className="flex flex-wrap gap-1 rounded-2xl bg-paper p-1 md:rounded-full" role="radiogroup" aria-label={A.range}>
            {(Object.keys(A.presets) as Preset[]).map((p) => (
              <button
                key={p}
                role="radio"
                aria-checked={preset === p}
                onClick={() => pick(p)}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold ${preset === p ? "bg-ink text-snow" : "text-ink-3 hover:bg-linen"}`}
              >
                {A.presets[p]}
              </button>
            ))}
          </div>
        </div>
        <label>
          <span className="label">{A.from}</span>
          <input
            type="date"
            className="input py-2"
            value={range.from}
            max={range.to}
            onChange={(e) => {
              setPreset("custom");
              setRange((r) => ({ ...r, from: e.target.value || r.from }));
            }}
          />
        </label>
        <label>
          <span className="label">{A.to}</span>
          <input
            type="date"
            className="input py-2"
            value={range.to}
            min={range.from}
            onChange={(e) => {
              setPreset("custom");
              setRange((r) => ({ ...r, to: e.target.value || r.to }));
            }}
          />
        </label>
        <label>
          <span className="label">{A.groupBy}</span>
          <select className="input py-2" value={range.g} onChange={(e) => setRange((r) => ({ ...r, g: e.target.value as Gran }))}>
            {(["day", "week", "month"] as Gran[]).map((g) => (
              <option key={g} value={g}>
                {A.granularity[g]}
              </option>
            ))}
          </select>
        </label>
        {d && (
          <button className="btn-ghost btn-sm ml-auto" onClick={() => downloadCsv(d, lang)}>
            ⬇ {A.exportCsv}
          </button>
        )}
      </div>

      {error && <p className="mb-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
      {!d ? (
        <p className="text-ink-3">{s.common.loading}</p>
      ) : (
        <div className={`grid gap-6 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {/* Fixed periods */}
          <section aria-label={A.totalRevenue} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Tile label={A.totalRevenue} value={money(d.headline.allTime.sales)} sub={`${A.allTime} · ${money(d.headline.allTime.collected)} ${A.collected.toLowerCase()}`} hero />
            <Tile label={A.today} value={money(d.headline.today.sales)} sub={`${d.headline.today.orders} ${A.ordersCount.toLowerCase()}`} />
            <Tile label={A.week} value={money(d.headline.week.sales)} sub={`${d.headline.week.orders} ${A.ordersCount.toLowerCase()}`} />
            <Tile label={A.month} value={money(d.headline.month.sales)} sub={`${d.headline.month.orders} ${A.ordersCount.toLowerCase()}`} />
          </section>

          {/* Selected range */}
          <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Tile label={A.ordersCount} value={String(d.range.orders)} small />
            <Tile label={A.aov} value={money(d.range.aov)} small />
            <Tile label={A.cashCollected} value={money(d.methods.CASH.collected)} swatch={C.cash} small />
            <Tile label={A.cardCollected} value={money(d.methods.CARD.collected)} swatch={C.card} small />
            <Tile label={A.tipsTotal} value={money(d.range.tips)} sub={A.tipsViaCard} small />
            <Tile label={s.sales.pendingOrders} value={String(d.headline.ordersInProgress)} small />
            <Tile label={s.sales.completedOrders} value={String(d.ordersCompleted)} small />
            <Tile
              label={A.outstanding}
              value={money(d.headline.outstanding.cents)}
              sub={A.outstandingHelp(d.headline.outstanding.count)}
              warn={d.headline.outstanding.count > 0}
              small
            />
          </section>

          {d.range.payments === 0 && d.range.refundCount === 0 ? (
            <p className="card p-10 text-center text-ink-3">{A.noData}</p>
          ) : (
            <>
              <div className="grid gap-6 xl:grid-cols-3">
                <Card title={A.revenueOverTime} sub={A.revenueOverTimeHelp} className="xl:col-span-2">
                  <TimeChart data={d.series} fmtKey={fmtKey} money={money} labels={{ cash: A.cash, card: A.card, total: s.common.total, tips: s.common.tips }} />
                </Card>
                <Card title={A.breakdown}>
                  <Breakdown d={d} money={money} />
                </Card>
              </div>

              <Card title={A.byMethod}>
                <MethodCompare d={d} money={money} />
              </Card>

              {d.byOrderType.length > 0 && (
                <Card title={A.byOrderType}>
                  <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="by-order-type">
                    {d.byOrderType.map((r) => (
                      <li key={r.type} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-paper px-3.5 py-2.5">
                        <OrderTypeBadge type={r.type} />
                        <span className="text-sm text-ink-3 tabular-nums">
                          {s.common.orders}: {r.orders} · <b className="whitespace-nowrap text-ink">{money(r.collected)}</b>
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}

              <Card title={A.byTable}>
                <TableRevenue rows={d.byTable} money={money} tableWord={s.common.table} labels={{ cash: A.cash, card: A.card }} />
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="border-b border-line text-left text-xs tracking-wide text-ink-3 uppercase">
                      <tr>
                        <th className="py-2 pr-3">{s.common.table}</th>
                        <th className="px-3 py-2 text-right">{s.common.orders}</th>
                        <th className="px-3 py-2 text-right">{A.netSales}</th>
                        <th className="px-3 py-2 text-right">{A.cash}</th>
                        <th className="px-3 py-2 text-right">{A.card}</th>
                        <th className="px-3 py-2 text-right">{s.common.tips}</th>
                        <th className="px-3 py-2 text-right">{A.collected}</th>
                        <th className="py-2 pl-3 text-right">{A.avg}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line tabular-nums">
                      {d.byTable.map((t) => (
                        <tr key={t.table_id}>
                          <td className="py-2 pr-3 font-semibold">{t.name.replace(/^Table/, s.common.table)}</td>
                          <td className="px-3 py-2 text-right">{t.orders}</td>
                          <td className="px-3 py-2 text-right">{money(t.sales)}</td>
                          <td className="px-3 py-2 text-right">{money(t.cash)}</td>
                          <td className="px-3 py-2 text-right">{money(t.card)}</td>
                          <td className="px-3 py-2 text-right">{money(t.tips)}</td>
                          <td className="px-3 py-2 text-right font-semibold">{money(t.collected)}</td>
                          <td className="py-2 pl-3 text-right">{money(t.aov)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-t-2 border-ink/20 font-semibold tabular-nums">
                      <tr>
                        <td className="py-2 pr-3">{s.common.total}</td>
                        <td className="px-3 py-2 text-right">{d.range.orders}</td>
                        <td className="px-3 py-2 text-right">{money(d.range.sales)}</td>
                        <td className="px-3 py-2 text-right">{money(d.methods.CASH.collected)}</td>
                        <td className="px-3 py-2 text-right">{money(d.methods.CARD.collected)}</td>
                        <td className="px-3 py-2 text-right">{money(d.range.tips)}</td>
                        <td className="px-3 py-2 text-right">{money(d.range.collected)}</td>
                        <td className="py-2 pl-3 text-right">{money(d.range.aov)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </Card>

              <div className="grid gap-6 xl:grid-cols-2">
                <Card title={`${A.productPerf} · ${A.best}`}>
                  <RankBars
                    rows={d.products.slice(0, 10).map((p) => ({ id: p.id, label: lang === "es" ? p.name_es : p.name_en, value: p.qty, extra: money(p.revenue) }))}
                    valueLabel={A.qty}
                  />
                </Card>
                <Card title={`${A.productPerf} · ${A.least}`}>
                  <RankBars
                    rows={[...d.products]
                      .sort((a, b) => a.qty - b.qty || a.revenue - b.revenue)
                      .slice(0, 10)
                      .map((p) => ({ id: p.id, label: lang === "es" ? p.name_es : p.name_en, value: p.qty, extra: money(p.revenue) }))}
                    valueLabel={A.qty}
                  />
                </Card>
                <Card title={A.byCategory}>
                  <RankBars
                    rows={d.categories.map((c) => ({ id: c.id, label: lang === "es" ? c.name_es : c.name_en, value: c.revenue, extra: `${c.qty} ${A.qty.toLowerCase()}` }))}
                    valueLabel={A.revenue}
                    format={money}
                  />
                </Card>
                <Card title={A.popularExtras}>
                  {d.extras.length === 0 ? (
                    <p className="text-sm text-ink-3">—</p>
                  ) : (
                    <div className="overflow-x-auto" data-testid="table-scroll">
                      <table className="w-full text-sm">
                        <thead className="text-left text-xs tracking-wide text-ink-3 uppercase">
                          <tr>
                            <th className="py-2"></th>
                            <th className="py-2 text-right">{A.qty}</th>
                            <th className="py-2 text-right">{A.standalone}</th>
                            <th className="py-2 text-right">{A.attached}</th>
                            <th className="py-2 text-right">{A.revenue}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line tabular-nums">
                          {d.extras.map((x) => (
                            <tr key={x.id}>
                              <td className="py-2 font-semibold">{lang === "es" ? x.name_es : x.name_en}</td>
                              <td className="py-2 text-right font-semibold">{x.qty}</td>
                              <td className="py-2 text-right text-ink-3">{x.standalone}</td>
                              <td className="py-2 text-right text-ink-3">{x.attached}</td>
                              <td className="py-2 text-right">{money(x.revenue)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              </div>
            </>
          )}

          <EmployeeSales range={range} tick={d.generatedAt} money={money} />

          <Reconciliation d={d} money={money} ok={A.reconciled} bad={A.notReconciled} />
        </div>
      )}
    </>
  );
}

// ───────────────────────────── Employee sales ─────────────────────────────

function EmployeeSales({ range, tick, money }: { range: { from: string; to: string; g: Gran }; tick: string; money: (c: number) => string }) {
  const { s } = useStaffLang();
  const S = s.sales;
  const [e, setE] = useState<EmployeeSalesData | null>(null);
  useEffect(() => {
    const qs = new URLSearchParams({ from: range.from, to: range.to, granularity: range.g });
    api<EmployeeSalesData>(`/api/admin/analytics/employees?${qs}`).then(setE, () => setE(null));
  }, [range, tick]);
  if (!e) return null;
  const qs = `from=${range.from}&to=${range.to}&granularity=${range.g}`;
  const owners = e.employees.filter((r) => r.ordersHandled > 0 || r.sales !== 0).sort((a, b) => b.sales - a.sales);
  const preps = e.employees.filter((r) => r.itemsPrepared > 0 || r.ticketsCompleted > 0).sort((a, b) => b.itemsPrepared - a.itemsPrepared);
  const cashiers = e.employees.filter((r) => r.paymentsConfirmed > 0 || r.refundsRecorded > 0).sort((a, b) => b.amountConfirmed - a.amountConfirmed);
  const bars = [
    ...owners.map((r) => ({ id: r.id, label: r.full_name, value: r.sales, extra: `${r.paidOrders} ${s.common.orders.toLowerCase()}` })),
    ...(e.unattributed.sales !== 0 ? [{ id: "none", label: S.unattributed, value: e.unattributed.sales, extra: `${e.unattributed.paidOrders} ${s.common.orders.toLowerCase()}` }] : []),
  ];
  return (
    <section className="grid gap-6" aria-labelledby="emp-sales">
      <Card title={S.title} sub={S.intro}>
        <h3 id="emp-sales" className="sr-only">
          {S.title}
        </h3>
        {owners.length === 0 && e.unattributed.sales === 0 ? (
          <p className="py-6 text-center text-sm text-ink-3">{S.noData}</p>
        ) : (
          <>
            <p className="mb-3 text-sm font-semibold">{S.compare}</p>
            <RankBars rows={bars} valueLabel={S.compare} format={money} />
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="border-b border-line text-left text-xs tracking-wide text-ink-3 uppercase">
                  <tr>
                    <th className="py-2 pr-3">{S.employee}</th>
                    <th className="px-3 py-2">{S.role}</th>
                    <th className="px-3 py-2 text-right">{S.ordersHandled}</th>
                    <th className="px-3 py-2 text-right">{S.completed}</th>
                    <th className="px-3 py-2 text-right">{S.sales}</th>
                    <th className="px-3 py-2 text-right">{S.collected}</th>
                    <th className="px-3 py-2 text-right">{S.aov}</th>
                    <th className="py-2 pl-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {owners.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 font-semibold">{r.full_name}</td>
                      <td className="px-3 py-2">
                        <RoleBadge role={r.role} s={s} />
                      </td>
                      <td className="px-3 py-2 text-right">{r.ordersHandled}</td>
                      <td className="px-3 py-2 text-right">{r.completed}</td>
                      <td className="px-3 py-2 text-right font-semibold">{money(r.sales)}</td>
                      <td className="px-3 py-2 text-right">{money(r.collected)}</td>
                      <td className="px-3 py-2 text-right">{money(r.aov)}</td>
                      <td className="py-2 pl-3 text-right">
                        <Link href={`/admin/analytics/employees/${r.id}?${qs}`} className="text-xs font-semibold whitespace-nowrap text-leaf hover:underline">
                          {S.viewDetails}
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {(e.unattributed.sales !== 0 || e.unattributed.ordersOpen > 0) && (
                    <tr className="text-ink-3">
                      <td className="py-2 pr-3 italic" colSpan={2}>
                        {S.unattributed}
                      </td>
                      <td className="px-3 py-2 text-right">{e.unattributed.ordersOpen}</td>
                      <td className="px-3 py-2 text-right">—</td>
                      <td className="px-3 py-2 text-right">{money(e.unattributed.sales)}</td>
                      <td className="px-3 py-2 text-right">{money(e.unattributed.collected)}</td>
                      <td className="px-3 py-2 text-right">—</td>
                      <td />
                    </tr>
                  )}
                </tbody>
                <tfoot className="border-t-2 border-ink/20 font-semibold tabular-nums">
                  <tr>
                    <td className="py-2 pr-3" colSpan={4}>
                      {S.total}
                    </td>
                    <td className="px-3 py-2 text-right">{money(e.totals.sales)}</td>
                    <td className="px-3 py-2 text-right">{money(e.totals.collected)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
            {!e.reconciles && <p className="mt-3 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{s.analytics.notReconciled}</p>}
          </>
        )}
      </Card>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title={S.prepTitle} sub={S.prepNote}>
          {preps.length === 0 ? (
            <p className="text-sm text-ink-3">—</p>
          ) : (
            <div className="overflow-x-auto" data-testid="table-scroll">
              <table className="w-full text-sm">
                <thead className="text-left text-xs tracking-wide text-ink-3 uppercase">
                  <tr>
                    <th className="py-2 align-bottom">{S.employee}</th>
                    <th className="py-2 pl-3 text-right align-bottom">{S.itemsPrepared}</th>
                    <th className="py-2 pl-3 text-right align-bottom">{S.ticketsCompleted}</th>
                    <th className="py-2 pl-3 text-right align-bottom">{S.prepValue}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {preps.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 font-semibold">{r.full_name}</td>
                      <td className="py-2 pl-3 text-right">{r.itemsPrepared}</td>
                      <td className="py-2 pl-3 text-right">{r.ticketsCompleted}</td>
                      <td className="py-2 pl-3 text-right text-ink-3">{money(r.prepValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title={S.cashierTitle} sub={S.cashierNote}>
          {cashiers.length === 0 ? (
            <p className="text-sm text-ink-3">—</p>
          ) : (
            <div className="overflow-x-auto" data-testid="table-scroll">
              <table className="w-full text-sm">
                <thead className="text-left text-xs tracking-wide text-ink-3 uppercase">
                  <tr>
                    <th className="py-2 align-bottom">{S.employee}</th>
                    <th className="py-2 pl-3 text-right align-bottom">{S.paymentsConfirmed}</th>
                    <th className="py-2 pl-3 text-right align-bottom">{S.amountConfirmed}</th>
                    <th className="py-2 pl-3 text-right align-bottom">{S.refunds}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {cashiers.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 font-semibold">{r.full_name}</td>
                      <td className="py-2 pl-3 text-right">{r.paymentsConfirmed}</td>
                      <td className="py-2 pl-3 text-right">{money(r.amountConfirmed)}</td>
                      <td className="py-2 pl-3 text-right text-ink-3">{r.refundsRecorded}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </section>
  );
}

// ───────────────────────────── Pieces ─────────────────────────────

export function Card({ title, sub, children, className = "" }: { title: string; sub?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`card min-w-0 p-5 ${className}`}>
      <h2 className="font-display text-xl font-medium">{title}</h2>
      {sub && <p className="text-xs text-ink-3">{sub}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function Tile({ label, value, sub, hero, small, swatch, warn }: { label: string; value: string; sub?: string; hero?: boolean; small?: boolean; swatch?: string; warn?: boolean }) {
  const money = /^(.+)\u00a0(CAD)$/.exec(value);
  return (
    <div className={`card @container min-w-0 p-5 ${hero ? "bg-ink text-snow" : ""} ${warn ? "ring-2 ring-st-new/40" : ""}`}>
      <p className={`flex items-center gap-2 text-sm font-medium ${hero ? "text-snow/70" : "text-ink-3"}`}>
        {swatch && <span className="size-2.5 rounded-sm" style={{ background: swatch }} aria-hidden />}
        {label}
      </p>
      <p
        className={`mt-1 font-display leading-tight font-medium tracking-tight tabular-nums ${
          hero ? "text-[clamp(1.5rem,13cqi,3rem)]" : small ? "text-2xl" : "text-[clamp(1.375rem,12cqi,2.25rem)]"
        }`}
      >
        {money ? (
          <>
            <span className="whitespace-nowrap">{money[1]}</span> <span className="text-[0.5em] font-semibold tracking-wide opacity-70">{money[2]}</span>
          </>
        ) : (
          <span className="whitespace-nowrap">{value}</span>
        )}
      </p>
      {sub && <p className={`mt-1 text-xs ${hero ? "text-snow/60" : warn ? "font-semibold text-st-new" : "text-ink-4"}`}>{sub}</p>}
    </div>
  );
}

export function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <ul className="mb-2 flex flex-wrap gap-4 text-xs text-ink-3">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: i.color }} aria-hidden />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

export const axisMoney = (c: number) => (Math.abs(c) >= 100000 ? `$${Math.round(c / 100000)}k` : `$${Math.round(c / 100)}`);

function TimeChart({
  data,
  fmtKey,
  money,
  labels,
}: {
  data: AnalyticsData["series"];
  fmtKey: (k: string) => string;
  money: (c: number) => string;
  labels: { cash: string; card: string; total: string; tips: string };
}) {
  const [asTable, setAsTable] = useState(false);
  const rows = useMemo(() => data.map((b) => ({ ...b, label: fmtKey(b.key) })), [data, fmtKey]);
  const { s } = useStaffLang();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Legend items={[{ color: C.cash, label: labels.cash }, { color: C.card, label: labels.card }]} />
        <button className="mb-2 text-xs font-semibold text-ink-3 underline" onClick={() => setAsTable((v) => !v)}>
          {asTable ? s.analytics.showChart : s.analytics.showTable}
        </button>
      </div>
      {asTable ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="sticky top-0 bg-white text-left text-xs text-ink-3 uppercase">
              <tr>
                <th className="py-1.5">{s.analytics.period}</th>
                <th className="py-1.5 text-right">{labels.cash}</th>
                <th className="py-1.5 text-right">{labels.card}</th>
                <th className="py-1.5 text-right">{labels.tips}</th>
                <th className="py-1.5 text-right">{labels.total}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="py-1.5">{r.label}</td>
                  <td className="py-1.5 text-right">{money(r.cash)}</td>
                  <td className="py-1.5 text-right">{money(r.card)}</td>
                  <td className="py-1.5 text-right">{money(r.tips)}</td>
                  <td className="py-1.5 text-right font-semibold">{money(r.collected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="20%">
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: C.axis }} tickLine={false} axisLine={{ stroke: C.grid }} interval="preserveStartEnd" minTickGap={16} />
              <YAxis tickFormatter={axisMoney} tick={{ fontSize: 11, fill: C.axis }} tickLine={false} axisLine={false} width={48} />
              <Tooltip
                cursor={{ fill: "rgba(18,18,17,0.05)" }}
                content={(p) => (
                  <ChartTip
                    p={p}
                    rows={(x) => [
                      { color: C.cash, label: labels.cash, value: money(x.cash) },
                      { color: C.card, label: labels.card, value: money(x.card) },
                      { label: labels.tips, value: money(x.tips) },
                      { label: labels.total, value: money(x.collected), strong: true },
                    ]}
                  />
                )}
              />
              {/* 2px surface gap between stacked segments; rounded data end on top */}
              <Bar dataKey="cash" stackId="m" fill={C.cash} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
              <Bar dataKey="card" stackId="m" fill={C.card} stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </>
  );
}

type Row = AnalyticsData["series"][number];
function ChartTip({
  p,
  rows,
}: {
  p: { active?: boolean; payload?: ReadonlyArray<{ payload?: unknown }> };
  rows: (x: Row & { label: string }) => { color?: string; label: string; value: string; strong?: boolean }[];
}) {
  if (!p.active || !p.payload?.length) return null;
  const x = p.payload[0].payload as Row & { label: string };
  return (
    <div className="rounded-xl bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-line">
      <p className="mb-1 font-semibold text-ink-3">{x.label}</p>
      {rows(x).map((r) => (
        <p key={r.label} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-ink-3">
            {r.color && <span className="h-0.5 w-3 rounded" style={{ background: r.color }} aria-hidden />}
            {r.label}
          </span>
          <span className={`tabular-nums ${r.strong ? "font-bold text-ink" : "font-semibold text-ink-2"}`}>{r.value}</span>
        </p>
      ))}
    </div>
  );
}

/** Two numbers per measure, cash vs card, on a shared baseline per row. */
function MethodCompare({ d, money }: { d: AnalyticsData; money: (c: number) => string }) {
  const { s } = useStaffLang();
  const A = s.analytics;
  const measures = [
    { label: A.collected, cash: d.methods.CASH.collected, card: d.methods.CARD.collected, fmt: money },
    { label: A.netSales, cash: d.methods.CASH.sales, card: d.methods.CARD.sales, fmt: money },
    { label: s.common.orders, cash: d.methods.CASH.orders, card: d.methods.CARD.orders, fmt: (n: number) => String(n) },
    { label: A.avg, cash: d.methods.CASH.aov, card: d.methods.CARD.aov, fmt: money },
    { label: s.common.tips, cash: d.methods.CASH.tips, card: d.methods.CARD.tips, fmt: money },
  ];
  return (
    <>
      <Legend items={[{ color: C.cash, label: A.cash }, { color: C.card, label: A.card }]} />
      <div className="grid gap-x-8 gap-y-4 md:grid-cols-2 xl:grid-cols-5">
        {measures.map((m) => {
          const max = Math.max(1, m.cash, m.card);
          return (
            <div key={m.label}>
              <p className="mb-1.5 text-xs font-semibold text-ink-3">{m.label}</p>
              {(["cash", "card"] as const).map((k) => (
                <div key={k} className="mb-1 flex items-center gap-2" title={`${k === "cash" ? A.cash : A.card}: ${m.fmt(m[k])}`}>
                  <span className="w-14 shrink-0 text-xs text-ink-3">{k === "cash" ? A.cash : A.card}</span>
                  <div className="h-3 flex-1 rounded-r bg-paper">
                    <div className="h-3 rounded-r" style={{ width: `${(Math.max(0, m[k]) / max) * 100}%`, background: C[k] }} />
                  </div>
                  <span className="w-20 shrink-0 text-right text-sm font-semibold tabular-nums">{m.fmt(m[k])}</span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}

function TableRevenue({
  rows,
  money,
  tableWord,
  labels,
}: {
  rows: AnalyticsData["byTable"];
  money: (c: number) => string;
  tableWord: string;
  labels: { cash: string; card: string };
}) {
  const data = rows.map((r) => ({ ...r, label: r.name.replace(/^Table/, tableWord) }));
  if (!data.length) return null;
  return (
    <>
      <Legend items={[{ color: C.cash, label: labels.cash }, { color: C.card, label: labels.card }]} />
      <div style={{ height: Math.max(120, data.length * 34 + 30) }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }} barCategoryGap="25%">
            <CartesianGrid horizontal={false} stroke={C.grid} />
            <XAxis type="number" tickFormatter={axisMoney} tick={{ fontSize: 11, fill: C.axis }} tickLine={false} axisLine={false} />
            <YAxis type="category" dataKey="label" tick={{ fontSize: 12, fill: "#3d3c38" }} tickLine={false} axisLine={false} width={86} />
            <Tooltip
              cursor={{ fill: "rgba(18,18,17,0.05)" }}
              content={(p) => {
                if (!p.active || !p.payload?.length) return null;
                const x = p.payload[0].payload as (typeof data)[number];
                return (
                  <div className="rounded-xl bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-line">
                    <p className="mb-1 font-semibold">{x.label}</p>
                    <p className="flex justify-between gap-4">
                      <span className="flex items-center gap-1.5 text-ink-3">
                        <span className="h-0.5 w-3 rounded" style={{ background: C.cash }} />
                        {labels.cash}
                      </span>
                      <b className="tabular-nums">{money(x.cash)}</b>
                    </p>
                    <p className="flex justify-between gap-4">
                      <span className="flex items-center gap-1.5 text-ink-3">
                        <span className="h-0.5 w-3 rounded" style={{ background: C.card }} />
                        {labels.card}
                      </span>
                      <b className="tabular-nums">{money(x.card)}</b>
                    </p>
                    <p className="mt-1 flex justify-between gap-4 border-t border-line pt-1">
                      <span className="text-ink-3">{x.orders} ×</span>
                      <b className="tabular-nums">{money(x.collected)}</b>
                    </p>
                  </div>
                );
              }}
            />
            <Bar dataKey="cash" stackId="t" fill={C.cash} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
            <Bar dataKey="card" stackId="t" fill={C.card} stroke="#fff" strokeWidth={1} radius={[0, 4, 4, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

/** Ranked horizontal bars, one hue, value at the tip. */
export function RankBars({
  rows,
  valueLabel,
  format = (n) => String(n),
}: {
  rows: { id: string; label: string; value: number; extra?: string }[];
  valueLabel: string;
  format?: (n: number) => string;
}) {
  if (!rows.length) return <p className="text-sm text-ink-3">—</p>;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="grid gap-2" aria-label={valueLabel}>
      {rows.map((r) => (
        <li key={r.id} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm sm:grid-cols-[minmax(0,12rem)_1fr_auto]" title={`${r.label}: ${format(r.value)}${r.extra ? ` · ${r.extra}` : ""}`}>
          <span className="truncate">{r.label}</span>
          <div className="h-3 rounded-r bg-paper">
            <div className="h-3 rounded-r" style={{ width: `${(Math.max(0, r.value) / max) * 100}%`, background: C.one }} />
          </div>
          <span className="min-w-[4.5rem] text-right tabular-nums">
            <b>{format(r.value)}</b>
            {r.extra && <span className="block text-[0.7rem] text-ink-4">{r.extra}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Breakdown({ d, money }: { d: AnalyticsData; money: (c: number) => string }) {
  const { s } = useStaffLang();
  const A = s.analytics;
  const rows = [
    { k: A.netSales, v: d.range.sales },
    { k: A.taxCollected, v: d.range.tax },
    { k: s.common.tips, v: d.range.tips },
    { k: s.common.rounding, v: d.range.rounding },
  ];
  return (
    <dl className="text-sm">
      {rows.map((r, i) => (
        <div key={r.k} className="flex justify-between border-b border-line py-2">
          <dt className="text-ink-3">
            {i > 0 && "+ "}
            {r.k}
          </dt>
          <dd className="tabular-nums">{money(r.v)}</dd>
        </div>
      ))}
      <div className="flex justify-between py-2 text-base font-semibold">
        <dt>= {A.collected}</dt>
        <dd className="tabular-nums">{money(d.range.collected)}</dd>
      </div>
      <div className="mt-2 grid gap-1 rounded-xl bg-paper p-3 text-xs text-ink-3">
        <p className="flex justify-between">
          <span>{A.refunds}</span>
          <span className="tabular-nums">
            {d.range.refundCount} · −{money(d.range.refunds)}
          </span>
        </p>
        <p className="flex justify-between">
          <span>{A.outstanding}</span>
          <span className="tabular-nums">
            {d.headline.outstanding.count} · {money(d.headline.outstanding.cents)}
          </span>
        </p>
      </div>
    </dl>
  );
}

function Reconciliation({ d, money, ok, bad }: { d: AnalyticsData; money: (c: number) => string; ok: string; bad: string }) {
  const c = d.reconciliation.checks;
  return (
    <details className={`rounded-2xl p-4 text-sm ${d.reconciliation.ok ? "bg-leaf-l text-leaf-dp" : "bg-st-cancel-bg text-st-cancel"}`}>
      <summary className="cursor-pointer font-semibold">
        {d.reconciliation.ok ? `✓ ${ok}` : `⚠ ${bad} (${d.reconciliation.issues.length})`}
      </summary>
      <ul className="mt-2 grid gap-0.5 font-mono text-xs">
        <li>collected = {money(c.collected)}</li>
        <li>sales + tax + tips + rounding = {money(c.parts)}</li>
        <li>cash + card = {money(c.methodSum)}</li>
        <li>Σ tables = {money(c.tableSum)}</li>
        <li>Σ chart periods = {money(c.seriesSum)}</li>
        <li>
          Σ products + extras = {money(c.itemsTotal)} · paid subtotals = {money(c.salesOfCounted)}
        </li>
        {d.reconciliation.issues.map((i) => (
          <li key={i}>⚠ {i}</li>
        ))}
      </ul>
    </details>
  );
}

function downloadCsv(d: AnalyticsData, lang: "en" | "es") {
  const c = (n: number) => (n / 100).toFixed(2);
  const lines: string[][] = [
    ["El Mercadito", `${d.query.from} → ${d.query.to}`, d.query.granularity],
    [],
    ["period", "collected", "cash", "card", "net_sales", "tax", "tips", "rounding", "refunds", "orders"],
    ...d.series.map((b) => [b.key, c(b.collected), c(b.cash), c(b.card), c(b.sales), c(b.tax), c(b.tips), c(b.rounding), c(b.refunds), String(b.payments - b.refundCount)]),
    [],
    ["table", "orders", "net_sales", "cash", "card", "tips", "collected", "avg_order"],
    ...d.byTable.map((t) => [t.name, String(t.orders), c(t.sales), c(t.cash), c(t.card), c(t.tips), c(t.collected), c(t.aov)]),
    [],
    ["product", "qty", "revenue"],
    ...d.products.map((p) => [lang === "es" ? p.name_es : p.name_en, String(p.qty), c(p.revenue)]),
    [],
    ["extra", "qty", "revenue"],
    ...d.extras.map((x) => [lang === "es" ? x.name_es : x.name_en, String(x.qty), c(x.revenue)]),
  ];
  const csv = lines.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `el-mercadito-${d.query.from}_${d.query.to}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}
