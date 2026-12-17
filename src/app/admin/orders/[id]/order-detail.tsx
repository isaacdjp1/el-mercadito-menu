"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { RealtimeConfig } from "@/lib/server/env";
import type { Order, OrderActivity, OrderItem, Payment, StaffSession, StationTicket } from "@/lib/types";
import { formatCents } from "@/lib/config";
import { api, clock, elapsed, useLive } from "@/lib/client/hooks";
import { Modal, OrderTypeBadge, StationBadge, StatusPill } from "@/components/ui";
import { PageHeader } from "../../shell";
import { ConfirmPayment, MethodBadge, RefundDialog } from "@/components/cashier";
import { useStaffLang } from "@/lib/client/use-lang";
import { localized } from "@/lib/localized";
import { shortBusinessDate } from "@/lib/business-date";

interface Detail {
  order: Order;
  items: OrderItem[];
  tickets: StationTicket[];
  activity: OrderActivity[];
  names: Record<string, string>;
  payments: Payment[];
  owners: { id: string; full_name: string; role: string }[];
}

export function OrderDetail({ id, realtime, staff }: { id: string; realtime: RealtimeConfig; staff: StaffSession }) {
  const { lang, s: L } = useStaffLang();
  const [payOpen, setPayOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [d, setD] = useState<Detail | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => setD(await api<Detail>(`/api/admin/orders/${id}`)), [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useLive(realtime, ["orders", "station_tickets", "order_items", "payments"], load);

  if (!d) return <p className="text-ink-3">{L.common.loading}</p>;
  const O = L.orders;
  const { order: o, names } = d;
  const who = (eid: string | null) => (eid ? names[eid] ?? O.unknown : "—");
  const open = !["COMPLETED", "CANCELLED"].includes(o.status);

  return (
    <>
      <Link href="/admin/orders" className="text-sm font-semibold text-ink-3 hover:text-ink">
        {O.back}
      </Link>
      <PageHeader
        eyebrow={`${o.table_name.replace(/^Table/, L.common.table)} · ${L.recent.businessDay} ${o.business_date ? shortBusinessDate(o.business_date, lang) : "—"} · ${new Date(o.created_at).toLocaleString(lang === "es" ? "es-MX" : "en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" })}`}
        title={O.title(o.order_number)}
        actions={
          <>
            <StatusPill status={o.status} label={L.status[o.status]} big />
            <OrderTypeBadge type={o.order_type} big />
            {open && (
              <button className="btn-danger btn-sm" onClick={() => setCancelOpen(true)}>
                {O.cancel}
              </button>
            )}
          </>
        }
      />

      {(o.cancel_reason || o.refund_review || o.accepted_at || o.prep_minutes) && (
        <section className="card mb-6 grid gap-2 p-5 text-sm" data-testid="order-flow-summary">
          {o.accepted_at && <p>{L.flow.acceptedBy(who(o.accepted_by ?? null), clock(o.accepted_at))}</p>}
          {o.prep_minutes && (
            <p>
              ⏲ {L.flow.estimate}: <b>{o.prep_minutes} {L.flow.min}</b>
            </p>
          )}
          {o.cancel_reason && (
            <p className="text-st-cancel">
              ✕ {O.cancel}: <b>{o.cancel_reason}</b> · {who(o.cancelled_by)}
            </p>
          )}
          {o.refund_review && (
            <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-300" data-testid="refund-review">
              <p className="font-bold text-amber-900">⚠ {L.flow.refundReview}</p>
              <p className="mt-1 text-amber-900">{L.flow.refundReviewHint}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn-danger btn-sm" onClick={() => setRefundOpen(true)}>
                  {L.cashier.refund}
                </button>
                <input className="input max-w-xs py-1.5 text-sm" placeholder={L.flow.closeReviewNote} value={reviewNote} maxLength={300} onChange={(e) => setReviewNote(e.target.value)} />
                <button
                  className="btn-ghost btn-sm"
                  disabled={reviewNote.trim().length < 3}
                  onClick={async () => {
                    try {
                      await api(`/api/admin/orders/${id}`, { method: "POST", json: { action: "close_review", note: reviewNote.trim() } });
                      setReviewNote("");
                      load();
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  {L.flow.closeReview}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="grid gap-6 xl:col-span-2">
          {d.tickets.map((t) => (
            <section key={t.id} className="card overflow-hidden">
              <header className="flex flex-wrap items-center gap-3 border-b border-line bg-paper/60 px-5 py-3">
                <StationBadge station={t.station} />
                <StatusPill status={t.status} label={L.status[t.status]} />
                <span className="text-sm">
                  {O.assigned}: <b>{who(t.assigned_employee_id)}</b>
                </span>
                <span className="ml-auto text-xs text-ink-3">
                  {t.ready_at ? O.readyIn(elapsed(t.created_at, Date.parse(t.ready_at))) : O.openFor(elapsed(t.created_at))}
                </span>
              </header>
              <table className="w-full text-sm">
                <thead className="text-left text-[0.65rem] tracking-wider text-ink-4 uppercase">
                  <tr>
                    <th className="px-4 pt-3 pb-1 sm:px-5">{O.item}</th>
                    <th className="hidden px-2 pt-3 pb-1 md:table-cell">{O.accepted}</th>
                    <th className="hidden px-2 pt-3 pb-1 md:table-cell">{O.prepared}</th>
                    <th className="hidden px-2 pt-3 pb-1 md:table-cell">{O.ready}</th>
                    <th className="hidden px-2 pt-3 pb-1 md:table-cell">{O.completed}</th>
                    <th className="px-4 pt-3 pb-1 text-right sm:px-5">{O.amount}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {d.items
                    .filter((i) => i.ticket_id === t.id)
                    .map((i) => (
                      <tr key={i.id} className="align-top">
                        <td className="min-w-0 px-4 py-3 sm:px-5">
                          <p className="font-semibold break-words">
                            {i.quantity}× {localized(i, lang)}
                          </p>
                          {i.modifiers.length > 0 && <p className="text-xs text-ink-3">{i.modifiers.map((m) => localized(m, lang)).join(" · ")}</p>}
                          {(i.extras ?? []).length > 0 && (
                            <p className="text-xs text-ink-3">
                              + {i.extras.map((x) => `${x.quantity}× ${localized(x, lang)} (${formatCents(x.unit_price_cents, lang)})`).join(", ")}
                            </p>
                          )}
                          {i.extra_id && !i.product_id && <p className="text-xs font-semibold text-leaf">{L.nav.extras}</p>}
                          {i.notes && <p className="text-xs text-st-new">“{i.notes}”</p>}
                          <div className="mt-1">
                            <StatusPill status={i.status} label={L.status[i.status]} />
                          </div>
                          {/* Phones: the four timestamps under the item instead of four extra columns. */}
                          <dl className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1.5 text-xs min-[360px]:grid-cols-2 md:hidden" data-testid="item-stamps">
                            {(
                              [
                                [O.accepted, i.accepted_at, i.accepted_by],
                                [O.prepared, i.started_at, i.prepared_by],
                                [O.ready, i.ready_at, i.ready_by],
                                [O.completed, i.completed_at, i.completed_by],
                              ] as const
                            ).map(([label, at, by]) => (
                              <div key={label} className="min-w-0">
                                <dt className="text-[0.7rem] font-semibold text-ink-4">{label}</dt>
                                <dd className="break-words">{at ? <><span className="tabular-nums">{clock(at)}</span> <span className="text-ink-3">· {who(by)}</span></> : <span className="text-ink-4">—</span>}</dd>
                              </div>
                            ))}
                          </dl>
                        </td>
                        <Stamp at={i.accepted_at} by={who(i.accepted_by)} />
                        <Stamp at={i.started_at} by={who(i.prepared_by)} />
                        <Stamp at={i.ready_at} by={who(i.ready_by)} />
                        <Stamp at={i.completed_at} by={who(i.completed_by)} />
                        <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums sm:px-5">
                          {formatCents(i.line_total_cents, lang)}
                          {i.quantity > 1 && <p className="text-xs text-ink-4">{formatCents(i.unit_price_cents, lang)} {O.each}</p>}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </section>
          ))}

          <section className="card p-5">
            <dl className="ml-auto max-w-xs space-y-1 text-sm">
              <div className="flex justify-between text-ink-3">
                <dt>{O.subtotal}</dt>
                <dd className="tabular-nums">{formatCents(o.subtotal_cents, lang)}</dd>
              </div>
              <div className="flex justify-between text-ink-3">
                <dt>{(o.tax_waived_cents ?? 0) > 0 ? L.cashier.noTax : O.hst(o.tax_rate_bps / 100)}</dt>
                <dd className="tabular-nums">{formatCents(o.tax_cents, lang)}</dd>
              </div>
              {(o.tax_waived_cents ?? 0) > 0 && (
                <div className="rounded-lg bg-st-new-bg px-2 py-1 text-xs text-st-new" data-testid="tax-waived-note">
                  {L.cashier.taxRemoved(formatCents(o.tax_waived_cents ?? 0, lang), who(o.tax_waived_by ?? null) ?? "—")}
                  {o.tax_waived_reason && <span className="block">“{o.tax_waived_reason}”</span>}
                </div>
              )}
              {o.tip_cents > 0 && (
                <div className="flex justify-between text-ink-3">
                  <dt>
                    {L.common.tip}
                    {o.tip_percent !== null ? ` (${o.tip_percent}%)` : ""}
                  </dt>
                  <dd className="tabular-nums">{formatCents(o.tip_cents, lang)}</dd>
                </div>
              )}
              {o.rounding_cents !== 0 && (
                <div className="flex justify-between text-ink-3">
                  <dt>{L.common.rounding}</dt>
                  <dd className="tabular-nums">
                    {o.rounding_cents > 0 ? "+" : "−"}
                    {formatCents(Math.abs(o.rounding_cents), lang)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between text-lg font-semibold">
                <dt>{L.common.total}</dt>
                <dd className="tabular-nums">{formatCents(o.total_cents, lang)}</dd>
              </div>
            </dl>
            {(o.customer_name || o.notes) && (
              <div className="mt-4 border-t border-line pt-4 text-sm">
                {o.customer_name && (
                  <p>
                    {O.customer}: <b>{o.customer_name}</b>
                  </p>
                )}
                {o.notes && <p className="text-ink-2">{O.notes}: “{o.notes}”</p>}
                <p className="text-ink-3">{O.language}: {o.language === "es" ? "Español" : "English"}</p>
              </div>
            )}
          </section>
        </div>

        <div className="grid content-start gap-6">
        <section className="card p-5" aria-labelledby="owner-h">
          <h2 id="owner-h" className="font-display text-xl font-medium">
            {L.sales.owner}
          </h2>
          <p className="text-xs text-ink-3">{L.sales.ownerHint}</p>
          <label className="mt-3 block">
            <span className="sr-only">{L.sales.changeOwner}</span>
            <select
              className="input py-2"
              value={o.handled_by ?? ""}
              disabled={staff.role !== "ADMIN"}
              onChange={async (e) => {
                try {
                  await api(`/api/admin/orders/${o.id}`, { method: "POST", json: { action: "owner", employeeId: e.target.value || null } });
                  load();
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            >
              <option value="">{L.sales.noOwner}</option>
              {o.handled_by && !d.owners.some((x) => x.id === o.handled_by) && <option value={o.handled_by}>{who(o.handled_by)}</option>}
              {d.owners.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.full_name} · {L.roles[x.role as keyof typeof L.roles] ?? x.role}
                </option>
              ))}
            </select>
          </label>
          {o.handled_by && o.paid_by && o.paid_by !== o.handled_by && (
            <p className="mt-2 text-xs text-ink-3">
              {L.sales.cashierTitle}: <b>{who(o.paid_by)}</b>
            </p>
          )}
        </section>
        <section className="card p-5" aria-label={L.orders.payment}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="eyebrow">{L.pay.payAtCounter}</p>
              <h2 className="mt-1 font-display text-xl font-medium">{L.orders.payment}</h2>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold tracking-wider uppercase ${
                o.payment_status === "PAID"
                  ? "bg-leaf-l text-leaf-dp"
                  : o.payment_status === "PENDING"
                    ? "bg-st-new-bg text-st-new"
                    : "bg-st-cancel-bg text-st-cancel"
              }`}
            >
              {L.pay.status[o.payment_status]}
            </span>
          </div>
          <dl className="mt-4 space-y-2 text-sm">
            {o.payment_method_selected && (
              <div className="flex items-center justify-between">
                <dt className="text-ink-3">{L.pay.customerChose}</dt>
                <dd>
                  <MethodBadge method={o.payment_method_selected} />
                </dd>
              </div>
            )}
            {o.paid_method && (
              <div className="flex items-center justify-between">
                <dt className="text-ink-3">{L.cashier.receivedBy}</dt>
                <dd>
                  <MethodBadge method={o.paid_method} />
                </dd>
              </div>
            )}
            {o.paid_at && (
              <div className="flex justify-between">
                <dt className="text-ink-3">{L.cashier.paidAt}</dt>
                <dd className="text-right">
                  {new Date(o.paid_at).toLocaleString(lang === "es" ? "es-MX" : "en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" })}
                  <br />
                  <span className="text-ink-3">
                    {L.cashier.by} {who(o.paid_by)}
                  </span>
                </dd>
              </div>
            )}
            {o.refunded_at && (
              <div className="flex justify-between text-st-cancel">
                <dt>{L.pay.status.REFUNDED}</dt>
                <dd className="text-right">
                  {clock(o.refunded_at)} · {who(o.refunded_by)}
                  {o.refund_reason && <span className="block text-xs">“{o.refund_reason}”</span>}
                </dd>
              </div>
            )}
          </dl>
          {d.payments.length > 0 && (
            <ul className="mt-4 space-y-1 border-t border-line pt-3 text-xs text-ink-3">
              {d.payments.map((p) => (
                <li key={p.id} className="flex justify-between gap-2 tabular-nums">
                  <span>
                    {p.kind} · {L.pay.method[p.method]} · {clock(p.created_at)} · {who(p.recorded_by)}
                    {p.tax_applied === false && (
                      <span className="ml-1 rounded bg-st-new-bg px-1 text-st-new">
                        {L.cashier.noTaxBadge} · −{formatCents(p.tax_waived_cents ?? 0, lang)}
                      </span>
                    )}
                  </span>
                  <span className={p.kind === "REFUND" ? "text-st-cancel" : ""}>
                    {p.kind === "REFUND" ? "−" : ""}
                    {formatCents(p.amount_cents, lang)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {o.payment_status === "PENDING" && o.status !== "CANCELLED" && staff.can_take_payments && (
            <button className="btn-leaf mt-4 w-full" onClick={() => setPayOpen(true)}>
              {L.cashier.confirm}
            </button>
          )}
          {o.payment_status === "PAID" && staff.role === "ADMIN" && (
            <button className="btn-ghost mt-4 w-full" onClick={() => setRefundOpen(true)}>
              {L.cashier.refund}
            </button>
          )}
        </section>
        <section className="card p-5">
          <h2 className="font-display text-xl font-medium">{O.history}</h2>
          <ol className="relative mt-4 space-y-4 border-l border-line pl-5">
            {d.activity.map((a) => (
              <li key={a.id} className="relative">
                <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full bg-leaf ring-4 ring-white" />
                <p className="text-sm">
                  <b>{a.employee_id ? who(a.employee_id) : O.customer}</b> · {O.activity[a.action] ?? a.action.replaceAll("_", " ").toLowerCase()}
                </p>
                {a.details && <p className="text-xs text-ink-3">{a.details}</p>}
                <p className="text-xs text-ink-4 tabular-nums">{clock(a.created_at)}</p>
              </li>
            ))}
          </ol>
        </section>
        </div>
      </div>
      {payOpen && (
        <ConfirmPayment
          order={{ ...o, items: d.items }}
          onClose={() => setPayOpen(false)}
          onDone={() => {
            setPayOpen(false);
            load();
          }}
        />
      )}
      {refundOpen && (
        <RefundDialog
          order={o}
          onClose={() => setRefundOpen(false)}
          onDone={() => {
            setRefundOpen(false);
            load();
          }}
        />
      )}

      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title={O.cancelTitle(o.order_number)}>
        <div className="grid gap-4 p-6">
          <p className="text-sm text-ink-2">{O.cancelHint}</p>
          <input className="input" placeholder={L.flow.cancelReason} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          {o.payment_status === "PAID" && <p className="text-sm font-semibold text-amber-900">⚠ {L.flow.cancelPaidWarn}</p>}
          {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
          <button
            className="btn bg-st-cancel text-white"
            disabled={reason.trim().length < 3}
            onClick={async () => {
              try {
                await api(`/api/admin/orders/${id}`, { method: "POST", json: { action: "cancel", reason: reason.trim() } });
                setCancelOpen(false);
                load();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            {O.cancel}
          </button>
        </div>
      </Modal>
    </>
  );
}

function Stamp({ at, by }: { at: string | null; by: string }) {
  return (
    <td className="hidden px-2 py-3 text-xs md:table-cell">
      {at ? (
        <>
          <p className="tabular-nums">{clock(at)}</p>
          <p className="text-ink-3">{by}</p>
        </>
      ) : (
        <span className="text-ink-4">—</span>
      )}
    </td>
  );
}
