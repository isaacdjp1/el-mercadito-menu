"use client";
// Floating "View my order" button and the active-orders panel. Lists only the
// orders placed from this browser (each with its own secret token); finished
// or cancelled orders drop off by themselves.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Lang } from "@/lib/i18n";
import { dict } from "@/lib/i18n";
import type { Status } from "@/lib/types";
import { forgetOrder, orderUrl, useActiveOrders, type ActiveOrder } from "@/lib/client/active-orders";

const ReceiptIcon = () => (
  <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M6 3h12v18l-2-1.4L14 21l-2-1.4L10 21l-2-1.4L6 21z" />
    <path d="M9 8h6M9 12h6M9 16h3" />
  </svg>
);

type Live = { status: Status; payment_status: string } | "gone";

export function MyOrdersButton({ lang, raised, exclude }: { lang: Lang; raised?: boolean; exclude?: string }) {
  const t = dict[lang];
  const all = useActiveOrders();
  const orders = all.filter((o) => o.id !== exclude);
  const [open, setOpen] = useState(false);
  const [live, setLive] = useState<Record<string, Live>>({});

  const check = useCallback(async (list: ActiveOrder[]) => {
    const results = await Promise.all(
      list.map(async (o) => {
        try {
          const r = await fetch(`/api/orders/${o.id}?token=${encodeURIComponent(o.token)}`, { cache: "no-store" });
          if (r.status === 404) return [o.id, "gone"] as const;
          if (!r.ok) return null;
          const j = (await r.json()) as { order: { status: Status; payment_status: string } };
          return [o.id, { status: j.order.status, payment_status: j.order.payment_status }] as const;
        } catch {
          return null;
        }
      }),
    );
    const next: Record<string, Live> = {};
    for (const r of results) if (r) next[r[0]] = r[1];
    // Finished (delivered and paid), cancelled or unknown orders leave the list.
    for (const [id, v] of Object.entries(next))
      if (v === "gone" || v.status === "CANCELLED" || (v.status === "COMPLETED" && v.payment_status !== "PENDING")) forgetOrder(id);
    setLive((x) => ({ ...x, ...next }));
  }, []);

  const key = orders.map((o) => o.id).join();
  useEffect(() => {
    if (!key) return;
    const list = orders;
    const first = setTimeout(() => check(list), 0);
    const id = setInterval(() => check(list), 30000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, check]);

  if (!orders.length) return null;
  const single = orders.length === 1 ? orders[0] : null;
  const pos = `fixed right-4 z-40 ${raised ? "bottom-[calc(5.5rem+env(safe-area-inset-bottom))]" : "bottom-[max(1rem,env(safe-area-inset-bottom))]"}`;
  const cls = "flex min-h-12 items-center gap-2 rounded-full bg-leaf px-4 py-2.5 text-sm font-bold text-white shadow-xl ring-4 ring-white/70 transition hover:brightness-110";

  return (
    <>
      {single ? (
        <Link href={orderUrl(single)} className={`${pos} ${cls}`} data-testid="my-order-button">
          <ReceiptIcon />
          <span>{t.myOrder}</span>
          <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs tabular-nums">#{single.number}</span>
        </Link>
      ) : (
        <button className={`${pos} ${cls}`} onClick={() => setOpen(true)} data-testid="my-order-button" aria-haspopup="dialog">
          <ReceiptIcon />
          <span>{t.myOrders(orders.length)}</span>
        </button>
      )}
      {open && (
        <div className="animate-fade fixed inset-0 z-[70] flex items-end justify-center bg-ink/50 sm:items-center" onClick={() => setOpen(false)} role="dialog" aria-modal="true" aria-label={t.activeOrders}>
          <div className="animate-sheet w-full max-w-md rounded-t-3xl bg-snow p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-3xl" onClick={(e) => e.stopPropagation()} data-testid="active-orders">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-medium">{t.activeOrders}</h2>
              <button onClick={() => setOpen(false)} className="grid size-10 place-items-center rounded-full bg-paper text-lg" aria-label={t.close}>
                ✕
              </button>
            </div>
            <p className="mt-1 text-sm text-ink-3">{t.activeOrdersHint}</p>
            <ul className="mt-4 grid gap-2">
              {orders.map((o) => {
                const v = live[o.id];
                return (
                  <li key={o.id} className="flex items-center gap-3 rounded-2xl border border-line bg-white p-3">
                    <ReceiptIcon />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold tabular-nums">{t.orderShort(o.number)}</p>
                      <p className="text-xs text-ink-3">
                        {o.label && `${t.table} ${o.label}`}
                        {v && v !== "gone" && ` · ${t.shortStatus[v.status]}`}
                      </p>
                    </div>
                    <Link href={orderUrl(o)} className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-snow" onClick={() => setOpen(false)}>
                      {t.openOrder}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
