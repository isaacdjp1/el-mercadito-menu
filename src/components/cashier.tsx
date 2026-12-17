"use client";
import { useCallback, useEffect, useState } from "react";
import type { Order, OrderItem, PayMethod, StaffSession } from "@/lib/types";
import type { RealtimeConfig } from "@/lib/server/env";
import { formatCents } from "@/lib/config";
import { counterTotals } from "@/lib/pricing";
import { api, clock, elapsed, useLive, useNow } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Modal, OrderTypeBadge, StatusPill } from "./ui";
import { localized } from "@/lib/localized";

type Pending = Order & { items: OrderItem[] };
type Recent = Order & { paid_by_name: string | null };

export function Cashier({ staff, realtime }: { staff: StaffSession; realtime: RealtimeConfig }) {
  const { lang, s } = useStaffLang();
  const [data, setData] = useState<{ pending: Pending[]; recent: Recent[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Pending | null>(null);
  const [refund, setRefund] = useState<Recent | null>(null);
  useNow(30000);

  const load = useCallback(async () => {
    try {
      setData(await api("/api/cashier"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const live = useLive(realtime, ["orders", "payments"], load, { pollMs: 15000 });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (!staff.can_take_payments) return <p className="card p-8 text-center text-ink-3">{s.cashier.noPermission}</p>;
  if (!data) return <p className="text-ink-3">{error ?? s.common.loading}</p>;
  const name = (x: { name_en: string; name_es: string }) => localized(x, lang);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow flex items-center gap-2">
            <span className={`size-2 rounded-full ${live ? "bg-leaf" : "bg-ink-4"}`} aria-hidden /> {s.pay.payAtCounter}
          </p>
          <h1 className="mt-1 font-display text-4xl font-medium tracking-tight">{s.cashier.title}</h1>
          <p className="mt-1 max-w-xl text-sm text-ink-3">{s.cashier.intro}</p>
        </div>
      </div>
      {error && <p className="mb-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}

      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        {s.cashier.pending}
        <span className="rounded-full bg-ink px-2 py-0.5 text-xs text-snow tabular-nums">{data.pending.length}</span>
      </h2>
      {data.pending.length === 0 ? (
        <p className="card p-8 text-center text-ink-3">{s.cashier.nothingPending}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.pending.map((o) => (
            <button
              key={o.id}
              onClick={() => setOpen(o)}
              className="card flex flex-col p-4 text-left transition hover:-translate-y-0.5 hover:shadow-[0_10px_30px_rgba(18,18,17,.08)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-display text-3xl font-medium tabular-nums">#{o.order_number}</p>
                  <p className="text-sm font-semibold text-ink-3">
                    {o.table_name.replace(/^Table/, s.common.table)} · {clock(o.created_at)} · {elapsed(o.created_at)}
                  </p>
                </div>
                {o.payment_method_selected ? (
                  <MethodBadge method={o.payment_method_selected} />
                ) : (
                  <span className="rounded-full bg-st-new-bg px-2.5 py-1 text-xs font-bold text-st-new">{s.board.unpaid}</span>
                )}
              </div>
              <p className="mt-2 line-clamp-2 text-sm text-ink-3">{o.items.map((i) => `${i.quantity}× ${name(i)}`).join(", ")}</p>
              <div className="mt-auto flex items-end justify-between pt-3">
                <StatusPill status={o.status} label={s.status[o.status]} />
                <span className="font-display text-2xl font-medium tabular-nums">{formatCents(o.total_cents, lang)}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      <h2 className="mt-10 mb-3 font-semibold">{s.cashier.recent}</h2>
      <div className="card divide-y divide-line">
        {data.recent.length === 0 && <p className="p-4 text-sm text-ink-3">—</p>}
        {data.recent.map((o) => (
          <div key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 text-sm">
            <span className="w-16 font-semibold tabular-nums">#{o.order_number}</span>
            <span className="w-24 text-ink-3">{o.table_name.replace(/^Table/, s.common.table)}</span>
            <MethodBadge method={o.paid_method} />
            <span className="text-ink-3">
              {s.cashier.paidAt} {clock(o.paid_at)} {o.paid_by_name ? `${s.cashier.by} ${o.paid_by_name}` : ""}
            </span>
            {o.tip_cents > 0 && <span className="text-ink-3">{s.common.tip} {formatCents(o.tip_cents, lang)}</span>}
            <span className={`ml-auto font-semibold tabular-nums ${o.payment_status === "REFUNDED" ? "text-st-cancel line-through" : ""}`}>
              {formatCents(o.total_cents, lang)}
            </span>
            <span className="w-24 text-right text-xs font-semibold">{o.payment_status === "PAID" && o.paid_method ? s.board.paidVia(o.paid_method) : s.pay.status[o.payment_status]}</span>
            {staff.role === "ADMIN" && o.payment_status === "PAID" && (
              <button className="btn-ghost btn-sm" onClick={() => setRefund(o)}>
                {s.cashier.refund}
              </button>
            )}
          </div>
        ))}
      </div>

      {open && (
        <ConfirmPayment
          order={open}
          onClose={() => setOpen(null)}
          onDone={async () => {
            setOpen(null);
            await load();
          }}
        />
      )}
      {refund && (
        <RefundDialog
          order={refund}
          onClose={() => setRefund(null)}
          onDone={async () => {
            setRefund(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

export function MethodBadge({ method, size = "sm" }: { method: PayMethod | null; size?: "sm" | "lg" }) {
  const { s } = useStaffLang();
  if (!method)
    return <span className="rounded-full bg-paper px-2.5 py-1 text-xs font-semibold text-ink-3">{s.pay.notChosen}</span>;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full font-bold ${size === "lg" ? "px-3 py-1.5 text-sm" : "px-2.5 py-1 text-xs"} ${
        method === "CASH" ? "bg-[#e7f3e4] text-[#2f6b25]" : "bg-[#e5eefb] text-[#1d4f91]"
      }`}
    >
      <span aria-hidden>{method === "CASH" ? "💵" : "💳"}</span>
      {s.pay.method[method]}
    </span>
  );
}

export function ConfirmPayment({ order: o, onClose, onDone }: { order: Order & { items?: OrderItem[] }; onClose: () => void; onDone: () => void }) {
  const { lang, s } = useStaffLang();
  const [method, setMethod] = useState<PayMethod>("CASH");
  const [custom, setCustom] = useState("");
  const [received, setReceived] = useState("");
  const [note, setNote] = useState("");
  // Cash only: HST is charged unless the cashier deliberately picks "No tax" (with a reason).
  const [applyTax, setApplyTax] = useState(true);
  const [taxReason, setTaxReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Same math as the server; the server recomputes from the order snapshot.
  // Tip: optional, private, card only — what the customer added on the terminal.
  const tipCents = method === "CARD" ? Math.round((Number(custom.replace(",", ".")) || 0) * 100) : 0;
  const canRemoveTax = o.tax_cents > 0;
  const noTax = method === "CASH" && canRemoveTax && !applyTax;
  const totals = counterTotals(o.subtotal_cents, o.tax_cents, method, { applyTax: !noTax, tipCents });
  const due = totals.totalCents;
  const reasonMissing = noTax && taxReason.trim().length < 2;
  // Cash: what the customer handed over (blank = exact amount). Card: always exact cents.
  const receivedCents = received.trim() ? Math.round((Number(received.replace(",", ".")) || 0) * 100) : due;
  const tooLow = method === "CASH" && receivedCents < due;
  const F = s.flow;

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/payments/${o.id}`, {
        method: "POST",
        json: {
          action: "confirm",
          method,
          tipCents: method === "CARD" ? tipCents : 0,
          note: note.trim() || null,
          ...(method === "CASH" ? { receivedCents } : {}),
          ...(noTax ? { applyTax: false, taxReason: taxReason.trim() } : {}),
        },
      });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const name = (x: { name_en: string; name_es: string }) => localized(x, lang);

  return (
    <Modal open onClose={onClose} title={`${s.cashier.confirm} · #${o.order_number}`}>
      <div className="grid grid-cols-1 gap-5 p-5 pb-0 sm:p-6 sm:pb-0">
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink-3">
          <span className="font-semibold text-ink">{o.table_name.replace(/^Table/, s.common.table)}</span>
          <OrderTypeBadge type={o.order_type} />
          {o.payment_method_selected && (
            <>
              ·<span>{s.pay.customerChose}</span>
              <MethodBadge method={o.payment_method_selected} />
            </>
          )}
        </div>
        {o.items && (
          <ul className="max-h-40 overflow-y-auto rounded-xl bg-paper p-3 text-sm">
            {o.items.map((i) => (
              <li key={i.id} className="flex justify-between gap-3 py-0.5">
                <span>
                  {i.quantity}× {name(i)}
                  {(i.extras ?? []).length > 0 && <span className="text-ink-3"> + {i.extras.map((x) => name(x)).join(", ")}</span>}
                </span>
                <span className="tabular-nums">{formatCents(i.line_total_cents, lang)}</span>
              </li>
            ))}
          </ul>
        )}

        <div>
          <p className="label">{s.cashier.receivedBy}</p>
          <div className="grid grid-cols-2 gap-2" role="radiogroup">
            {(["CASH", "CARD"] as const).map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={method === m}
                onClick={() => {
                  setMethod(m);
                  // Changing the method always returns to the default: tax charged.
                  setApplyTax(true);
                }}
                className={`rounded-xl border-2 px-3 py-3 text-base font-bold transition ${method === m ? "border-ink bg-ink text-snow" : "border-line bg-white"}`}
              >
                {m === "CASH" ? "💵" : "💳"} {s.pay.method[m]}
              </button>
            ))}
          </div>
          {o.payment_method_selected && method !== o.payment_method_selected && (
            <p className="mt-2 text-xs text-st-new">
              {s.cashier.switchedMethod}. {s.cashier.orderTotalChanged}
            </p>
          )}
        </div>

        {method === "CASH" && canRemoveTax && (
          <div>
            <p className="label">{s.cashier.taxChoice}</p>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={s.cashier.taxChoice} data-testid="tax-choice">
              {[true, false].map((on) => (
                <button
                  key={String(on)}
                  type="button"
                  role="radio"
                  aria-checked={applyTax === on}
                  data-testid={on ? "tax-charge" : "tax-none"}
                  onClick={() => setApplyTax(on)}
                  className={`rounded-xl border-2 px-3 py-2.5 text-sm font-semibold transition ${
                    applyTax === on ? (on ? "border-leaf bg-leaf-l text-leaf-dp" : "border-st-new bg-st-new-bg text-st-new") : "border-line bg-white"
                  }`}
                >
                  {on ? s.cashier.chargeTax(String(o.tax_rate_bps / 100)) : s.cashier.noTax}
                </button>
              ))}
            </div>
            {noTax && (
              <label className="mt-3 block">
                <span className="label">{s.cashier.taxReason}</span>
                <input
                  className="input"
                  value={taxReason}
                  maxLength={200}
                  onChange={(e) => setTaxReason(e.target.value)}
                  data-testid="tax-reason"
                  autoFocus
                />
                <span className="mt-1 block text-xs text-ink-3">{s.cashier.taxReasonHint}</span>
              </label>
            )}
          </div>
        )}

        {method === "CARD" && (
          <div>
            <p className="label">{s.cashier.tipOnTerminal}</p>
            <input className="input max-w-40" inputMode="decimal" placeholder="0.00" value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^0-9.,]/g, ""))} />
          </div>
        )}

        <dl className="space-y-1 rounded-xl border border-line p-4 text-sm">
          <Row k={s.common.subtotal} v={formatCents(o.subtotal_cents, lang)} />
          <Row k={noTax ? `${s.common.tax} (0%)` : `${s.common.tax} (${o.tax_rate_bps / 100}%)`} v={formatCents(totals.taxCents, lang)} />
          {method === "CARD" && totals.tipCents > 0 && <Row k={s.common.tip} v={formatCents(totals.tipCents, lang)} />}
          {method === "CASH" && totals.roundingCents !== 0 && (
            <Row k={s.common.rounding} v={`${totals.roundingCents > 0 ? "+" : "−"}${formatCents(Math.abs(totals.roundingCents), lang)}`} />
          )}
          <div className="flex items-end justify-between border-t border-line pt-2">
            <dt className="font-semibold">{s.cashier.amountDue}</dt>
            <dd className="font-display text-3xl font-medium tabular-nums">{formatCents(due, lang)}</dd>
          </div>
        </dl>

        {method === "CASH" && (
          <div>
            <p className="label">{F.cashReceived}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="input max-w-40 tabular-nums"
                inputMode="decimal"
                placeholder={(due / 100).toFixed(2)}
                value={received}
                onChange={(e) => setReceived(e.target.value.replace(/[^0-9.,]/g, ""))}
                data-testid="cash-received"
              />
              {[due, Math.ceil(due / 500) * 500, Math.ceil(due / 1000) * 1000, Math.ceil(due / 2000) * 2000]
                .filter((v, i, a) => a.indexOf(v) === i)
                .map((v) => (
                  <button key={v} type="button" className="btn-ghost btn-sm tabular-nums" onClick={() => setReceived((v / 100).toFixed(2))}>
                    {v === due ? F.exact : formatCents(v, lang)}
                  </button>
                ))}
            </div>
            <p className={`mt-1.5 text-sm font-semibold ${tooLow ? "text-st-cancel" : "text-ink-2"}`} data-testid="cash-change">
              {tooLow ? F.receivedTooLow : F.change(formatCents(receivedCents - due, lang))}
            </p>
          </div>
        )}

        <input className="input" placeholder={s.cashier.note} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        {/* Pinned to the bottom of the dialog: the confirm button is always reachable on short screens. */}
        <div className="sticky bottom-0 z-10 -mx-5 border-t border-line bg-snow/95 px-5 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          <button className="btn-leaf btn-xl w-full" disabled={busy || tooLow || reasonMissing} onClick={confirm} data-testid="confirm-payment">
            ✓ {method === "CASH" ? s.cashier.confirmCash(formatCents(due, lang)) : s.cashier.confirmCard(formatCents(due, lang))}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function RefundDialog({ order: o, onClose, onDone }: { order: Order; onClose: () => void; onDone: () => void }) {
  const { lang, s } = useStaffLang();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`${s.cashier.refund} · #${o.order_number}`}>
      <div className="grid gap-4 p-6">
        <p className="text-sm">
          <MethodBadge method={o.paid_method} /> <span className="ml-2 font-display text-2xl tabular-nums">{formatCents(o.total_cents, lang)}</span>
        </p>
        <label>
          <span className="label">{s.cashier.refundReason}</span>
          <input className="input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
        </label>
        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <button
          className="btn-danger"
          disabled={busy || reason.trim().length < 2}
          onClick={async () => {
            setBusy(true);
            try {
              await api(`/api/payments/${o.id}`, { method: "POST", json: { action: "refund", reason } });
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          {s.cashier.refundConfirm}
        </button>
      </div>
    </Modal>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between text-ink-3">
      <dt>{k}</dt>
      <dd className="tabular-nums">{v}</dd>
    </div>
  );
}
