"use client";
import { useState } from "react";
import type { Order, OrderItem, PaymentStatus, PayMethod, StaffSession, Status } from "@/lib/types";
import type { CounterOrder } from "@/lib/server/order-flow";
import { formatCents } from "@/lib/config";
import { etaOf, readyClock } from "@/lib/eta";
import { api, clock, elapsed } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { localized } from "@/lib/localized";
import { Modal, OrderTypeBadge, StatusPill } from "./ui";
import { ConfirmPayment } from "./cashier";

export interface CounterData {
  orders: CounterOrder[];
  employees: { id: string; full_name: string }[];
}

/** UNPAID / PAID · CASH / PAID · CARD — always visible on an order card. */
export function PayBadge({ status, method, big }: { status: PaymentStatus; method: PayMethod | null; big?: boolean }) {
  const { s } = useStaffLang();
  const F = s.flow;
  if (status === "CANCELLED") return null;
  const paid = status === "PAID" && method;
  return (
    <span
      data-testid="pay-badge"
      data-pay={paid ? `PAID_${method}` : status}
      className={`inline-flex items-center gap-1 rounded-full font-extrabold tracking-wide whitespace-nowrap uppercase ${big ? "px-3 py-1 text-sm" : "px-2 py-0.5 text-xs"} ${
        paid ? "bg-leaf text-white" : status === "REFUNDED" ? "bg-st-cancel-bg text-st-cancel" : "bg-amber-100 text-amber-900 ring-1 ring-amber-300"
      }`}
    >
      {paid ? `${method === "CASH" ? "💵" : "💳"} ${F.paid(method)}` : status === "REFUNDED" ? F.refunded : `● ${F.unpaid}`}
    </span>
  );
}

/** −5 [15 min] +5 · Ready ≈ 12:45 PM · [Update customer] */
export function PrepControl({
  orderId,
  minutes,
  startedAt,
  onSaved,
  onError,
  compact,
}: {
  orderId: string;
  minutes: number;
  startedAt: string | null;
  onSaved: () => void;
  onError: (msg: string) => void;
  compact?: boolean;
}) {
  const { lang, s } = useStaffLang();
  const F = s.flow;
  const [val, setVal] = useState(minutes);
  const [busy, setBusy] = useState(false);
  const eta = etaOf({ prep_minutes: val, prep_started_at: startedAt });
  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/estimate/${orderId}`, { method: "POST", json: { minutes: val, expected: minutes } });
      onSaved();
    } catch (e) {
      onError((e as Error).message);
      setVal(minutes);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`rounded-xl bg-paper ${compact ? "p-2.5" : "p-3"}`} data-testid="prep-control">
      <p className="text-[0.65rem] font-bold tracking-[0.15em] text-ink-4 uppercase">⏲ {F.estimate}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <button className="btn-ghost btn-sm min-w-11 tabular-nums" disabled={busy || val <= 5} onClick={() => setVal(val - 5)} aria-label="−5 min" data-testid="prep-minus">
          −5
        </button>
        <span className="min-w-16 text-center font-display text-2xl font-medium tabular-nums" data-testid="prep-value">
          {val} <span className="text-sm text-ink-3">{F.min}</span>
        </span>
        <button className="btn-ghost btn-sm min-w-11 tabular-nums" disabled={busy || val >= 240} onClick={() => setVal(val + 5)} aria-label="+5 min" data-testid="prep-plus">
          +5
        </button>
        {eta && <span className="text-sm font-semibold text-ink-2" data-testid="prep-eta">{F.readyAround(readyClock(eta, lang))}</span>}
        <button className="btn-primary btn-sm ml-auto" disabled={busy || val === minutes} onClick={save} data-testid="prep-update">
          {busy ? "…" : F.updateCustomer}
        </button>
      </div>
    </div>
  );
}

export function CancelOrderDialog({ order, onClose, onDone }: { order: { id: string; order_number: number; payment_status: PaymentStatus }; onClose: () => void; onDone: () => void }) {
  const { s } = useStaffLang();
  const F = s.flow;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/counter/${order.id}`, { method: "POST", json: { action: "cancel", reason: reason.trim() } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={F.cancelTitle(order.order_number)}>
      <div className="grid gap-4 p-6">
        {order.payment_status === "PAID" && <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-300">⚠ {F.cancelPaidWarn}</p>}
        <label>
          <span className="label">{F.cancelReason}</span>
          <textarea className="input min-h-20" maxLength={300} placeholder={F.cancelReasonPh} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="cancel-reason" autoFocus />
        </label>
        <p className="text-xs text-ink-3">{F.cancelNote}</p>
        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            {F.keepOrder}
          </button>
          <button className="btn bg-st-cancel text-white" disabled={busy || reason.trim().length < 3} onClick={go} data-testid="cancel-confirm">
            {busy ? "…" : F.cancelConfirm}
          </button>
        </div>
      </div>
    </Modal>
  );
}

const asPayable = (o: CounterOrder) => o as unknown as Order & { items: OrderItem[] };

/**
 * Orders by table: each phone's order is its own card (own number, items,
 * totals, payment and status) under the table it was placed from.
 */
export function CounterView({ data, staff, reload, toast }: { data: CounterData | null; staff: StaffSession; reload: () => Promise<void>; toast: (m: string) => void }) {
  const { lang, s: L } = useStaffLang();
  const F = L.flow;
  const [paying, setPaying] = useState<CounterOrder | null>(null);
  const [cancelling, setCancelling] = useState<CounterOrder | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const names = Object.fromEntries((data?.employees ?? []).map((e) => [e.id, e.full_name]));
  if (!data) return <p className="p-5 text-ink-3">{L.common.loading}</p>;

  const byTable = new Map<string, { label: string; num: number; orders: CounterOrder[] }>();
  for (const o of data.orders) {
    const g = byTable.get(o.table_id) ?? { label: o.table_name.replace(/^Table/, L.common.table), num: o.table_number ?? 9999, orders: [] };
    g.orders.push(o);
    byTable.set(o.table_id, g);
  }
  const groups = [...byTable.entries()].sort((a, b) => a[1].num - b[1].num);

  const accept = async (o: CounterOrder) => {
    setBusy(o.id);
    try {
      await api(`/api/counter/${o.id}`, { method: "POST", json: { action: "accept" } });
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
      await reload();
    }
  };

  return (
    <main className="grid gap-5 p-3 sm:p-5 md:grid-cols-2 2xl:grid-cols-3" data-testid="counter-view">
      {groups.length === 0 && <p className="rounded-2xl border-2 border-dashed border-line py-12 text-center text-sm text-ink-4 md:col-span-2">{F.noOpen}</p>}
      {groups.map(([tableId, g]) => (
        <section key={tableId} className="rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(18,18,17,.05),0_8px_24px_rgba(18,18,17,.06)]" data-testid="table-group" data-table={g.label}>
          <header className="mb-3 flex items-baseline justify-between">
            <h2 className="font-display text-2xl font-medium">{g.label}</h2>
            <span className="text-sm text-ink-3">{F.orders(g.orders.length)}</span>
          </header>
          <div className="grid gap-3">
            {g.orders.map((o) => {
              const open = !["COMPLETED", "CANCELLED"].includes(o.status);
              const canPay = staff.can_take_payments && o.payment_status === "PENDING" && o.status !== "CANCELLED";
              return (
                <article key={o.id} className="rounded-xl border border-line p-3" data-testid="counter-order" data-order={o.order_number}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-display text-3xl leading-none font-medium tabular-nums">#{o.order_number}</p>
                      <p className="mt-1 text-xs text-ink-3">
                        {clock(o.created_at)} · {elapsed(o.created_at, Date.now())}
                        {o.customer_name ? ` · ${o.customer_name}` : ""}
                      </p>
                      {o.order_type && (
                        <p className="mt-1">
                          <OrderTypeBadge type={o.order_type} />
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <StatusPill status={o.status as Status} label={o.status === "NEW" ? F.pendingAcceptance : L.status[o.status as Status]} />
                      <PayBadge status={o.payment_status} method={o.paid_method} big />
                      {o.refund_review && (
                        <span className="rounded-full bg-st-cancel px-2 py-0.5 text-xs font-bold text-white" title={F.refundReviewHint} data-testid="refund-review">
                          {F.refundReview}
                        </span>
                      )}
                    </div>
                  </div>

                  <ul className="mt-2 text-sm">
                    {o.items.map((i) => (
                      <li key={i.id} className={`flex justify-between gap-2 ${i.status === "CANCELLED" ? "text-ink-4 line-through" : ""}`}>
                        <span>
                          {i.quantity}× {localized(i, lang)} <span className="text-xs text-ink-4">{i.station === "KITCHEN" ? "🍳" : "☕"}</span>
                        </span>
                        <span className="tabular-nums text-ink-3">{formatCents(i.line_total_cents, lang)}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-sm">
                    <span className="flex flex-wrap gap-1">
                      {o.tickets.map((t) => (
                        <StatusPill key={t.id} status={t.status as Status} label={`${t.station === "KITCHEN" ? "🍳" : "☕"} ${L.status[t.status as Status]}`} />
                      ))}
                    </span>
                    <span className="font-semibold tabular-nums">{formatCents(o.total_cents, lang)}</span>
                  </div>
                  {o.accepted_at && <p className="mt-1 text-xs text-ink-3">{F.acceptedBy(names[o.accepted_by ?? ""] ?? "?", clock(o.accepted_at))}</p>}
                  {o.cancel_reason && <p className="mt-1 text-xs text-st-cancel">✕ {o.cancel_reason}</p>}

                  {o.accepted_at && (o.status === "ACCEPTED" || o.status === "PREPARING") && o.prep_minutes && (
                    <div className="mt-2">
                      <PrepControl key={`${o.id}-${o.prep_minutes}`} orderId={o.id} minutes={o.prep_minutes} startedAt={o.prep_started_at ?? null} onSaved={reload} onError={toast} compact />
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {o.status === "NEW" && !o.accepted_at && (
                      <button className="btn bg-st-new text-white hover:brightness-110" disabled={busy === o.id} onClick={() => accept(o)} data-testid="counter-accept">
                        {busy === o.id ? F.accepting : `✓ ${F.acceptOrder}`}
                      </button>
                    )}
                    {canPay && (
                      <button className="btn-leaf" onClick={() => setPaying(o)} data-testid="counter-pay">
                        $ {F.markPaid}
                      </button>
                    )}
                    {o.payment_status === "PAID" && o.paid_method && (
                      <span className="rounded-xl bg-leaf-l px-3 py-2 text-sm font-extrabold text-leaf-dp uppercase" data-testid="already-paid">
                        ✓ {F.alreadyPaid(o.paid_method)}
                      </span>
                    )}
                    {open && (
                      <button className="btn-ghost text-st-cancel" onClick={() => setCancelling(o)} data-testid="counter-cancel">
                        {F.cancelOrder}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}
      {paying && (
        <ConfirmPayment
          order={asPayable(paying)}
          onClose={() => setPaying(null)}
          onDone={async () => {
            setPaying(null);
            await reload();
          }}
        />
      )}
      {cancelling && (
        <CancelOrderDialog
          order={cancelling}
          onClose={() => setCancelling(null)}
          onDone={async () => {
            setCancelling(null);
            await reload();
          }}
        />
      )}
    </main>
  );
}

export { asPayable };
