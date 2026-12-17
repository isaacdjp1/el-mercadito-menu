"use client";
// Barista "Recent orders" and the Boss's table balances: orders grouped by
// table, never merged. Pay one order (normal payment) or settle several
// selected ones together (/api/counter/settle, one payment row per order).
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Order, OrderItem, PayMethod, StaffSession, Status } from "@/lib/types";
import type { RealtimeConfig } from "@/lib/server/env";
import type { RecentOrder } from "@/lib/server/order-flow";
import { formatCents } from "@/lib/config";
import { api, clock, useLive } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { localized } from "@/lib/localized";
import { owed, previewSettlement, summarizeTable, type TableState } from "@/lib/settlement";
import { shortBusinessDate } from "@/lib/business-date";
import { Modal, OrderTypeBadge, StatusPill } from "./ui";
import { ConfirmPayment } from "./cashier";
import { PayBadge } from "./order-controls";

interface RecentData {
  businessDate: string;
  today: string;
  orders: RecentOrder[];
}
type Filter = "all" | "open" | "unpaid" | "partial" | "paid" | "done";
const OPEN: string[] = ["NEW", "ACCEPTED", "PREPARING", "READY"];

export function RecentOrders({ staff, realtime, date, toast }: { staff: StaffSession; realtime: RealtimeConfig; date?: string; toast: (m: string) => void }) {
  const { lang, s: L } = useStaffLang();
  const R = L.recent;
  const [data, setData] = useState<RecentData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState<RecentOrder | null>(null);
  const [settling, setSettling] = useState<RecentOrder[] | null>(null);
  const canPay = staff.role === "ADMIN" || staff.can_take_payments;
  const name = (x: { name_en: string; name_es: string }) => localized(x, lang);
  const money = (c: number) => formatCents(c, lang);

  const load = useCallback(async () => {
    try {
      const d = await api<RecentData>(`/api/counter/recent${date ? `?date=${date}` : ""}`);
      setData(d);
      setError(null);
      // A selection never survives an order being paid elsewhere.
      setSelected((sel) => new Set([...sel].filter((id) => d.orders.some((o) => o.id === id && owed(o) > 0))));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [date]);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  useLive(realtime, ["orders", "payments", "order_items"], load, { pollMs: 15000 });

  const tables = useMemo(() => {
    const m = new Map<string, { id: string; label: string; num: number; orders: RecentOrder[] }>();
    for (const o of data?.orders ?? []) {
      const g = m.get(o.table_id) ?? { id: o.table_id, label: o.table_name.replace(/^Table/, L.common.table), num: o.table_number ?? 9999, orders: [] };
      g.orders.push(o);
      m.set(o.table_id, g);
    }
    return [...m.values()]
      .map((g) => ({ ...g, orders: g.orders.sort((a, b) => b.created_at.localeCompare(a.created_at)), summary: summarizeTable(g.orders) }))
      .sort((a, b) => a.num - b.num);
  }, [data, L.common.table]);

  const matchesFilter = (t: (typeof tables)[number]) => {
    const open = t.orders.some((o) => OPEN.includes(o.status));
    const st: TableState = t.summary.state;
    if (filter === "open") return open;
    if (filter === "unpaid") return st === "unpaid";
    if (filter === "partial") return st === "partial";
    if (filter === "paid") return st === "paid";
    if (filter === "done") return !open && t.orders.some((o) => o.status === "COMPLETED");
    return true;
  };
  const term = q.trim().replace(/^#/, "").toLowerCase();
  const matchesSearch = (t: (typeof tables)[number]) =>
    !term || t.label.toLowerCase().includes(term) || String(t.num) === term || t.orders.some((o) => String(o.order_number) === term);
  const shown = tables.filter((t) => matchesFilter(t) && matchesSearch(t));

  const toggle = (id: string) =>
    setSelected((sel) => {
      const n = new Set(sel);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  if (!data) return <p className="p-5 text-ink-3">{error ?? L.common.loading}</p>;
  const selectedOrders = data.orders.filter((o) => selected.has(o.id));
  const selectedTotal = selectedOrders.reduce((n, o) => n + owed(o), 0);

  return (
    <main className="grid gap-4 p-3 pb-28 sm:p-5 sm:pb-28" data-testid="recent-view">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-medium sm:text-3xl">{R.title}</h2>
          <p className="text-sm text-ink-3">
            {R.businessDay}: <b className="text-ink-2">{shortBusinessDate(data.businessDate, lang)}</b> · {R.intro}
          </p>
        </div>
        <input className="input w-full sm:max-w-60" type="search" placeholder={R.search} value={q} onChange={(e) => setQ(e.target.value)} data-testid="recent-search" />
      </div>
      <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden" role="tablist">
        {(Object.keys(R.filters) as Filter[]).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={filter === k}
            onClick={() => setFilter(k)}
            data-testid={`recent-filter-${k}`}
            className={`min-h-9 shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap ${filter === k ? "bg-ink text-snow" : "bg-white text-ink-2 ring-1 ring-line"}`}
          >
            {R.filters[k]}
          </button>
        ))}
      </div>
      {!canPay && <p className="rounded-xl bg-white p-3 text-sm text-ink-3">{R.readOnly}</p>}
      {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
      {!tables.length && <p className="rounded-2xl border-2 border-dashed border-line py-12 text-center text-sm text-ink-4">{R.nothing}</p>}
      {tables.length > 0 && !shown.length && <p className="py-8 text-center text-sm text-ink-4">{R.noMatch}</p>}

      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {shown.map((t) => {
          const S = t.summary;
          const unpaid = t.orders.filter((o) => owed(o) > 0);
          return (
            <section key={t.id} className="card min-w-0 p-4" data-testid="recent-table" data-table={t.num}>
              <header className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-display text-2xl font-medium">{t.label}</h3>
                <span
                  data-testid="table-state"
                  className={`rounded-full px-2.5 py-0.5 text-xs font-bold uppercase ${
                    S.state === "paid" ? "bg-leaf-l text-leaf-dp" : S.state === "partial" ? "bg-st-new-bg text-st-new" : S.state === "unpaid" ? "bg-st-cancel-bg text-st-cancel" : "bg-paper text-ink-3"
                  }`}
                >
                  {R.state[S.state]}
                </span>
              </header>
              <p className="text-xs text-ink-3">{R.orders(S.orders)}</p>

              {S.items.length > 0 && (
                <div className="mt-3 rounded-xl bg-paper p-3">
                  <p className="label mb-1">{R.consumption}</p>
                  <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm" data-testid="consumption">
                    {S.items.map((i) => (
                      <li key={i.name_en}>
                        <b className="tabular-nums">{i.quantity}</b> {name(i)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-0.5 text-sm sm:grid-cols-3" data-testid="table-totals">
                <Cell k={R.subtotal} v={money(S.subtotalCents)} />
                <Cell k={R.tax} v={money(S.taxCents)} />
                <Cell k={R.total} v={money(S.totalCents)} />
                <Cell k={R.paid} v={money(S.paidCents)} />
                <Cell k={R.balance} v={money(S.outstandingCents)} strong={S.outstandingCents > 0} testid="table-balance" />
              </dl>

              <ul className="mt-3 divide-y divide-line border-t border-line">
                {t.orders.map((o) => {
                  const due = owed(o);
                  return (
                    <li key={o.id} className="py-2.5" data-testid="recent-order" data-number={o.order_number}>
                      <div className="flex flex-wrap items-center gap-2">
                        {canPay && due > 0 && (
                          <input
                            type="checkbox"
                            className="size-5 accent-[var(--color-leaf)]"
                            checked={selected.has(o.id)}
                            onChange={() => toggle(o.id)}
                            aria-label={`#${o.order_number}`}
                            data-testid="select-order"
                          />
                        )}
                        <span className="font-display text-lg font-medium tabular-nums">#{o.order_number}</span>
                        <span className="text-xs text-ink-3 tabular-nums">{clock(o.created_at)}</span>
                        {o.business_date !== data.businessDate && <span className="rounded bg-paper px-1.5 text-[11px] text-ink-3">{R.olderUnpaid} · {shortBusinessDate(o.business_date, lang)}</span>}
                        <StatusPill status={o.status as Status} label={L.status[o.status as Status]} />
                        <OrderTypeBadge type={o.order_type} />
                        <PayBadge status={o.payment_status} method={o.paid_method} />
                        <span className="ml-auto font-semibold tabular-nums">{money(o.paid_amount_cents ?? o.total_cents)}</span>
                        {canPay && due > 0 && (
                          <button className="btn-ghost btn-sm" onClick={() => setPaying(o)} data-testid="pay-one">
                            {R.pay}
                          </button>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-ink-3">
                        {o.items
                          .filter((i) => i.status !== "CANCELLED")
                          .map((i) => `${i.quantity}× ${name(i)}`)
                          .join(" · ")}
                      </p>
                      {o.payments.map((p) => (
                        <p key={p.id} className="mt-0.5 text-xs text-ink-3" data-testid="payment-record">
                          {p.kind === "REFUND" ? "↩ " : "✓ "}
                          {L.pay.method[p.method]} {money(p.amount_cents)}
                          {p.method === "CASH" && p.received_cents != null && p.received_cents !== p.amount_cents && ` · ${R.received} ${money(p.received_cents)}`}
                          {p.rounding_cents !== 0 && ` · ${p.rounding_cents > 0 ? "+" : "−"}${money(Math.abs(p.rounding_cents))}`}
                          {p.settlement_id && <span className="ml-1 rounded bg-leaf-l px-1 text-leaf-dp">{R.settlementTag}</span>}
                          {p.tax_applied === false && (
                            <span className="ml-1 rounded bg-st-new-bg px-1 text-st-new" data-testid="no-tax-badge">
                              {L.cashier.noTaxBadge} · −{money(p.tax_waived_cents)}
                            </span>
                          )}
                          {p.recorded_by && ` · ${R.by} ${p.recorded_by}`} · {clock(p.created_at)}
                        </p>
                      ))}
                    </li>
                  );
                })}
              </ul>
              {canPay && unpaid.length > 1 && (
                <button className="mt-2 text-sm font-semibold text-leaf underline" onClick={() => setSelected((sel) => new Set([...sel, ...unpaid.map((o) => o.id)]))} data-testid="select-all-unpaid">
                  {R.selectAll}
                </button>
              )}
            </section>
          );
        })}
      </div>

      {canPay && selectedOrders.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-end gap-2">
            <button className="btn-ghost btn-sm" onClick={() => setSelected(new Set())}>
              {R.clear}
            </button>
            <button className="btn-leaf min-w-0 flex-1 sm:flex-none" onClick={() => setSettling(selectedOrders)} data-testid="settle-open">
              {R.select(selectedOrders.length, money(selectedTotal))}
            </button>
          </div>
        </div>
      )}

      {paying && (
        <ConfirmPayment
          order={paying as unknown as Order & { items: OrderItem[] }}
          onClose={() => setPaying(null)}
          onDone={async () => {
            setPaying(null);
            await load();
          }}
        />
      )}
      {settling && (
        <SettleDialog
          orders={settling}
          onClose={() => setSettling(null)}
          onDone={async (msg) => {
            setSettling(null);
            setSelected(new Set());
            toast(msg);
            await load();
          }}
        />
      )}
    </main>
  );
}

function Cell({ k, v, strong, testid }: { k: string; v: string; strong?: boolean; testid?: string }) {
  return (
    <div className="flex justify-between gap-2 sm:block">
      <dt className="text-xs text-ink-3">{k}</dt>
      <dd className={`tabular-nums ${strong ? "font-bold text-st-cancel" : "font-semibold"}`} data-testid={testid}>
        {v}
      </dd>
    </div>
  );
}

/** Several selected orders paid together, with an explicit confirmation. */
function SettleDialog({ orders, onClose, onDone }: { orders: RecentOrder[]; onClose: () => void; onDone: (msg: string) => void }) {
  const { lang, s: L } = useStaffLang();
  const R = L.recent;
  const F = L.flow;
  const money = (c: number) => formatCents(c, lang);
  const [method, setMethod] = useState<PayMethod>("CASH");
  const [received, setReceived] = useState("");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id per dialog: a retry after a network error can never pay twice.
  const [requestId] = useState(() => crypto.randomUUID());
  const p = previewSettlement(orders, method);
  const receivedCents = received.trim() ? Math.round((Number(received.replace(",", ".")) || 0) * 100) : p.totalCents;
  const tooLow = method === "CASH" && receivedCents < p.totalCents;
  const sorted = [...orders].sort((a, b) => a.business_date.localeCompare(b.business_date) || a.order_number - b.order_number);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ changeCents: number }>("/api/counter/settle", {
        method: "POST",
        json: { requestId, orderIds: sorted.map((o) => o.id), method, ...(method === "CASH" ? { receivedCents } : {}) },
      });
      onDone(R.settled(orders.length, money(p.totalCents)) + (method === "CASH" && r.changeCents > 0 ? ` · ${R.settledChange(money(r.changeCents))}` : ""));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={R.settleTitle}>
      <div className="grid grid-cols-1 gap-4 p-4 sm:p-6" data-testid="settle-dialog">
        <p className="text-sm text-ink-2">{R.settleWhich}</p>
        <ul className="divide-y divide-line rounded-xl bg-paper px-3 text-sm" data-testid="settle-orders">
          {sorted.map((o) => {
            return (
              <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <b className="tabular-nums">#{o.order_number}</b> <span className="text-ink-3">· {o.table_name.replace(/^Table/, L.common.table)}</span> <OrderTypeBadge type={o.order_type} />
                </span>
                <span className="tabular-nums">{money(o.subtotal_cents + o.tax_cents)}</span>
              </li>
            );
          })}
        </ul>

        <div className="grid grid-cols-2 gap-2" role="radiogroup">
          {(["CASH", "CARD"] as const).map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={method === m}
              onClick={() => setMethod(m)}
              data-testid={`settle-${m.toLowerCase()}`}
              className={`rounded-xl border-2 px-3 py-3 text-base font-bold transition ${method === m ? "border-ink bg-ink text-snow" : "border-line bg-white"}`}
            >
              {m === "CASH" ? "💵" : "💳"} {L.pay.method[m]}
            </button>
          ))}
        </div>

        <dl className="space-y-1 rounded-xl border border-line p-4 text-sm">
          <div className="flex justify-between">
            <dt>{R.subtotal}</dt>
            <dd className="tabular-nums">{money(p.subtotalCents)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>{R.tax} (13%)</dt>
            <dd className="tabular-nums">{money(p.taxCents)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>{R.exactAmount}</dt>
            <dd className="tabular-nums">{money(p.exactCents)}</dd>
          </div>
          {p.roundingCents !== 0 && (
            <div className="flex justify-between">
              <dt>{R.cashRounding}</dt>
              <dd className="tabular-nums">
                {p.roundingCents > 0 ? "+" : "−"}
                {money(Math.abs(p.roundingCents))}
              </dd>
            </div>
          )}
          <div className="flex items-end justify-between border-t border-line pt-2">
            <dt className="font-semibold">{R.combined}</dt>
            <dd className="font-display text-3xl font-medium tabular-nums" data-testid="settle-total">
              {money(p.totalCents)}
            </dd>
          </div>
          <p className="pt-1 text-xs text-ink-3">{R.roundingNote}</p>
        </dl>

        {method === "CASH" && (
          <div>
            <p className="label">{F.cashReceived}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="input max-w-40 tabular-nums"
                inputMode="decimal"
                placeholder={(p.totalCents / 100).toFixed(2)}
                value={received}
                onChange={(e) => setReceived(e.target.value.replace(/[^0-9.,]/g, ""))}
                data-testid="settle-received"
              />
              {[p.totalCents, Math.ceil(p.totalCents / 1000) * 1000, Math.ceil(p.totalCents / 2000) * 2000, Math.ceil(p.totalCents / 5000) * 5000]
                .filter((v, i, a) => a.indexOf(v) === i)
                .map((v) => (
                  <button key={v} type="button" className="btn-ghost btn-sm tabular-nums" onClick={() => setReceived((v / 100).toFixed(2))}>
                    {v === p.totalCents ? F.exact : money(v)}
                  </button>
                ))}
            </div>
            <p className={`mt-1.5 text-sm font-semibold ${tooLow ? "text-st-cancel" : "text-ink-2"}`}>{tooLow ? F.receivedTooLow : F.change(money(receivedCents - p.totalCents))}</p>
          </div>
        )}

        <label className="flex items-start gap-3 rounded-xl bg-paper p-3 text-sm font-medium">
          <input type="checkbox" className="mt-0.5 size-5" checked={checked} onChange={(e) => setChecked(e.target.checked)} data-testid="settle-confirm-check" />
          <span>
            {R.confirmCheck(orders.length)}
            <span className="block text-xs font-normal text-ink-3">{R.otherOrdersSafe}</span>
          </span>
        </label>
        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <button className="btn-leaf btn-xl w-full" disabled={busy || tooLow || !checked} onClick={confirm} data-testid="settle-confirm">
          ✓ {method === "CASH" ? R.confirmCash(money(p.totalCents)) : R.confirmCard(money(p.totalCents))}
        </button>
      </div>
    </Modal>
  );
}
