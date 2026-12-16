"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { PaymentStatus, PayMethod, SelectedExtra, SelectedModifier, Station, Status } from "@/lib/types";
import { formatCents } from "@/lib/config";
import { api } from "@/lib/client/hooks";
import { StatusPill, Wordmark } from "@/components/ui";
import { LangSwitch } from "@/app/menu/customer-menu";
import { useLang } from "@/lib/client/use-lang";

interface CustomerOrder {
  order: {
    id: string;
    order_number: number;
    table_name: string;
    status: Status;
    created_at: string;
    subtotal_cents: number;
    tax_cents: number;
    tax_rate_bps: number;
    tip_cents: number;
    rounding_cents: number;
    total_cents: number;
    payment_method_selected: PayMethod | null;
    payment_status: PaymentStatus;
    paid_method: PayMethod | null;
    paid_at: string | null;
    notes: string | null;
    customer_name: string | null;
  };
  tickets: { station: Station; status: Status }[];
  items: {
    id: string;
    name_en: string;
    name_es: string;
    quantity: number;
    line_total_cents: number;
    modifiers: SelectedModifier[];
    extras: SelectedExtra[];
    notes: string | null;
    station: Station;
    status: Status;
  }[];
}

const STEPS: Status[] = ["NEW", "ACCEPTED", "PREPARING", "READY", "COMPLETED"];

export function OrderStatusView({ id, token, tableCode }: { id: string; token: string; tableCode: string }) {
  const { lang, setLang, t } = useLang();
  const [data, setData] = useState<CustomerOrder | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<CustomerOrder>(`/api/orders/${id}?token=${encodeURIComponent(token)}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id, token]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const iv = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 4000);
    return () => clearInterval(iv);
  }, [load]);

  const status = data?.order.status ?? "NEW";
  const stepIdx = STEPS.indexOf(status);
  const name = (x: { name_en: string; name_es: string }) => (lang === "es" ? x.name_es : x.name_en);

  return (
    <main className="mx-auto min-h-dvh max-w-lg px-5 pt-5 pb-16">
      <div className="flex items-center justify-between">
        <Wordmark className="text-lg" />
        <LangSwitch lang={lang} setLang={setLang} />
      </div>

      {error && !data && <p className="mt-16 text-center text-ink-3">{error}</p>}

      {data && (
        <>
          <section className="mt-10 text-center">
            <p className="eyebrow">El Mercadito</p>
            <p className="mt-3 font-display text-7xl font-medium tracking-tight tabular-nums">
              <span className="sr-only">{t.orderNumber} </span>#{data.order.order_number}
            </p>
            <p className="mt-2 text-sm font-bold tracking-[0.2em] text-ink-3 uppercase">{data.order.table_name.replace(/^Table/, t.table)}</p>
            <p className="mt-4 text-lg font-semibold">{t.received}</p>
            <h1 className={`mt-4 font-display text-3xl font-medium ${status === "READY" ? "text-leaf" : ""}`}>{t.statusTitle[status]}</h1>
            <p className="mx-auto mt-2 max-w-sm text-ink-3">{t.statusHelp[status]}</p>
          </section>

          {status !== "CANCELLED" && (
            <ol className="mt-8 flex items-center gap-1.5" aria-label="Progress">
              {STEPS.map((s, i) => (
                <li key={s} className={`h-1.5 flex-1 rounded-full transition-colors duration-700 ${i <= stepIdx ? "bg-leaf" : "bg-linen"}`} />
              ))}
            </ol>
          )}

          {data.tickets.length > 1 && (
            <div className="mt-6 grid grid-cols-2 gap-3">
              {data.tickets.map((tk) => (
                <div key={tk.station} className="card p-4 text-center">
                  <p className="eyebrow">{tk.station === "KITCHEN" ? t.kitchen : t.barista}</p>
                  <div className="mt-2">
                    <StatusPill status={tk.status} label={t.shortStatus[tk.status]} />
                  </div>
                </div>
              ))}
            </div>
          )}

          <section className="card mt-6 p-5">
            <p className="eyebrow">{t.itemsLabel}</p>
            <ul className="divide-y divide-line">
              {data.items.map((i) => (
                <li key={i.id} className="flex items-start justify-between gap-3 py-3">
                  <div>
                    <p className="font-semibold">
                      {i.quantity}× {name(i)}
                    </p>
                    {i.modifiers.length > 0 && <p className="text-sm text-ink-3">{i.modifiers.map(name).join(" · ")}</p>}
                    {i.extras.length > 0 && (
                      <p className="text-sm text-ink-3">+ {i.extras.map((x) => `${x.quantity > 1 ? `${x.quantity}× ` : ""}${name(x)}`).join(", ")}</p>
                    )}
                    {i.notes && <p className="text-sm text-ink-3 italic">“{i.notes}”</p>}
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="text-sm font-semibold tabular-nums">{formatCents(i.line_total_cents, lang)}</span>
                    <StatusPill status={i.status} label={i.status === "COMPLETED" ? "✓" : t.shortStatus[i.status]} />
                  </div>
                </li>
              ))}
            </ul>
            <dl className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
              <div className="flex justify-between text-ink-3">
                <dt>{t.subtotal}</dt>
                <dd className="tabular-nums">{formatCents(data.order.subtotal_cents, lang)}</dd>
              </div>
              <div className="flex justify-between text-ink-3">
                <dt>{t.taxLabel("HST", data.order.tax_rate_bps)}</dt>
                <dd className="tabular-nums">{formatCents(data.order.tax_cents, lang)}</dd>
              </div>
              {data.order.tip_cents > 0 && (
                <div className="flex justify-between text-ink-3">
                  <dt>{t.tip}</dt>
                  <dd className="tabular-nums">{formatCents(data.order.tip_cents, lang)}</dd>
                </div>
              )}
              {data.order.rounding_cents !== 0 && (
                <div className="flex justify-between text-ink-3">
                  <dt>{t.rounding}</dt>
                  <dd className="tabular-nums">
                    {data.order.rounding_cents > 0 ? "+" : "−"}
                    {formatCents(Math.abs(data.order.rounding_cents), lang)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between text-base font-semibold">
                <dt>{t.total}</dt>
                <dd className="tabular-nums">{formatCents(data.order.total_cents, lang)}</dd>
              </div>
            </dl>
          </section>

          {(() => {
            // The method is recorded by the cashier when the customer pays at the counter.
            const method = data.order.paid_method;
            const paid = data.order.payment_status === "PAID";
            return (
              <section className={`mt-4 rounded-2xl p-5 ${paid ? "bg-leaf-l text-leaf-dp" : "bg-ink text-snow"}`} aria-live="polite">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-[0.65rem] font-bold tracking-[0.2em] uppercase opacity-70">{t.paymentLabel}</p>
                    <p className="mt-0.5 font-bold tracking-wide">{t.payAtCounterTitle}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-[0.65rem] font-bold tracking-[0.2em] uppercase opacity-70">{method ? t.paymentMethod : t.paymentLabel}</p>
                    <p className="mt-0.5 font-bold">
                      {method === "CASH" ? `💵 ${t.cash}` : method === "CARD" ? `💳 ${t.card}` : t.paymentStatus[data.order.payment_status]}
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex items-end justify-between gap-4 border-t border-current/15 pt-4">
                  <p className="text-sm font-semibold">{t.total}</p>
                  <p className="font-display text-4xl font-medium tabular-nums">{formatCents(data.order.total_cents, lang)}</p>
                </div>
                <p className="mt-4 text-center text-base font-semibold">
                  {paid ? `✓ ${t.paidThanks}` : data.order.payment_status === "PENDING" ? t.pleasePay : t.paymentStatus[data.order.payment_status]}
                </p>
              </section>
            );
          })()}

          {tableCode && (
            <Link href={`/menu?table=${encodeURIComponent(tableCode)}`} className="btn-ghost btn-xl mt-6 w-full">
              {t.orderMore}
            </Link>
          )}
        </>
      )}
    </main>
  );
}
