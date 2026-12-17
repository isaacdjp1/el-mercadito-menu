"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { PaymentStatus, PayMethod, SelectedExtra, SelectedModifier, Station, Status } from "@/lib/types";
import { formatCents } from "@/lib/config";
import { api, useNow } from "@/lib/client/hooks";
import { etaOf, minutesLeft, readyClock } from "@/lib/eta";
import { browserFacts, notifSupport } from "@/lib/notif-support";
import type { Dict, Lang } from "@/lib/i18n";
import { OrderTypeBadge, StatusPill, Wordmark } from "@/components/ui";
import { LangSwitch } from "@/app/menu/customer-menu";
import { forgetOrder, rememberOrder } from "@/lib/client/active-orders";
import { MyOrdersButton } from "@/components/my-orders";
import { useScreenWakeLock } from "@/lib/client/wake-lock";
import type { OrderType } from "@/lib/order-type";
import { useLang } from "@/lib/client/use-lang";

interface CustomerOrder {
  order: {
    id: string;
    order_number: number;
    table_name: string;
    order_type: OrderType | null;
    status: Status;
    created_at: string;
    subtotal_cents: number;
    tax_cents: number;
    tax_rate_bps: number;
    tax_waived?: boolean;
    tip_cents: number;
    rounding_cents: number;
    total_cents: number;
    payment_method_selected: PayMethod | null;
    payment_status: PaymentStatus;
    paid_method: PayMethod | null;
    paid_at: string | null;
    notes: string | null;
    customer_name: string | null;
    accepted_at: string | null;
    prep_minutes: number | null;
    prep_started_at: string | null;
    ready_at: string | null;
    completed_at: string | null;
    cancelled_at: string | null;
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
    // A push for this order arrived: refresh at once.
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === "order-update") load();
    };
    const onVisible = () => document.visibilityState === "visible" && load();
    navigator.serviceWorker?.addEventListener("message", onMsg);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(iv);
      navigator.serviceWorker?.removeEventListener("message", onMsg);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);
  const now = useNow(15000);

  // Keep this order in the device's "View my order" list while it's active.
  const o = data?.order;
  const oKey = o ? `${o.id}|${o.status}|${o.payment_status}|${o.order_number}|${o.table_name}` : "";
  useEffect(() => {
    if (!oKey) return;
    const [oid, st, pay, num, tname] = oKey.split("|");
    if (st === "CANCELLED" || (st === "COMPLETED" && pay !== "PENDING")) forgetOrder(oid);
    else rememberOrder({ id: oid, token, number: Number(num), table: tableCode, label: tname.replace(/^\D+/, "") || undefined });
  }, [oKey, token, tableCode]);

  const status = data?.order.status ?? "NEW";
  const stepIdx = STEPS.indexOf(status);
  // Keep the screen on while the order is still being prepared (released at Ready / Completed / Cancelled).
  const waiting = !!data && (status === "NEW" || status === "ACCEPTED" || status === "PREPARING");
  const wake = useScreenWakeLock(waiting);
  const [hideWakeNote, setHideWakeNote] = useState(false);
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
            {data.order.order_type && (
              <p className="mt-2">
                <OrderTypeBadge type={data.order.order_type} lang={lang} big />
              </p>
            )}
            <p className="mt-4 text-lg font-semibold">{t.received}</p>
            <h1 className={`mt-4 font-display text-3xl font-medium ${status === "READY" ? "text-leaf" : ""}`}>{t.statusTitle[status]}</h1>
            <p className="mx-auto mt-2 max-w-sm text-ink-3">{t.statusHelp[status]}</p>
          </section>

          <Estimate o={data.order} status={status} now={now} lang={lang} t={t} />

          <span hidden data-testid="wake-lock" data-state={wake} data-waiting={waiting ? "1" : "0"} />
          {waiting && (wake === "unsupported" || wake === "denied") && !hideWakeNote && (
            <p className="mx-auto mt-4 flex max-w-sm items-start gap-2 rounded-xl bg-paper px-3.5 py-2.5 text-xs text-ink-3" data-testid="wake-note">
              <span className="min-w-0 flex-1">{t.screenMayTurnOff}</span>
              <button type="button" onClick={() => setHideWakeNote(true)} className="-m-1 shrink-0 p-1 text-ink-4" aria-label={t.close}>
                ✕
              </button>
            </p>
          )}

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
                <dt>{data.order.tax_waived ? t.noTax : t.taxLabel("HST", data.order.tax_rate_bps)}</dt>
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

          {status !== "CANCELLED" && status !== "COMPLETED" && <OrderNotifications id={id} token={token} lang={lang} t={t} />}

          {tableCode && (
            <Link href={`/menu?table=${encodeURIComponent(tableCode)}`} className="btn-ghost btn-xl mt-6 w-full">
              {t.orderMore}
            </Link>
          )}
        </>
      )}
      {/* Other orders from this phone (never this one, never anyone else's). */}
      <MyOrdersButton lang={lang} exclude={id} />
    </main>
  );
}

/** Estimated preparation time, expected ready time and a live countdown (stops at READY). */
function Estimate({ o, status, now, lang, t }: { o: CustomerOrder["order"]; status: Status; now: number; lang: Lang; t: Dict }) {
  const eta = etaOf(o);
  if (status === "NEW")
    return (
      <p className="mt-6 rounded-2xl bg-paper p-4 text-center text-sm font-semibold text-ink-2" data-testid="eta-waiting">
        {t.track.waiting}
      </p>
    );
  if ((status === "ACCEPTED" || status === "PREPARING") && eta && o.prep_minutes)
    return (
      <section className="mt-6 rounded-2xl border-2 border-leaf/30 bg-leaf-l/40 p-5 text-center" aria-live="polite" data-testid="eta">
        <p className="font-semibold">{t.track.preparing}</p>
        <p className="mt-2" data-testid="eta-minutes">{t.track.prepTime(o.prep_minutes)}</p>
        <p className="font-display text-2xl font-medium" data-testid="eta-clock">{t.track.readyAt(readyClock(eta, lang).replace(/ /g, "\u00a0"))}</p>
        <p className="mt-1 text-sm text-ink-3" data-testid="eta-left">{t.track.minutesLeft(minutesLeft(eta, now))}</p>
        <p className="mt-2 text-xs text-ink-4">{t.track.estimateNote}</p>
      </section>
    );
  if ((status === "READY" || status === "COMPLETED") && o.ready_at)
    return (
      <p className="mt-6 text-center text-sm font-semibold text-leaf" data-testid="eta-stopped">
        {t.track.readyTime(readyClock(o.ready_at, lang))}
      </p>
    );
  return null;
}

type NotifState = "checking" | "unsupported" | "ios-install" | "ios-old" | "denied" | "off" | "on" | "working" | "failed";

// Android / desktop Chrome & Edge offer installation through this event. It can
// fire before the card mounts, so it is captured as soon as this module loads.
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
let installEvent: InstallPrompt | null = null;
const installListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e as InstallPrompt;
    installListeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    installListeners.forEach((f) => f());
  });
}
function useInstallPrompt() {
  const [ev, setEv] = useState<InstallPrompt | null>(null);
  useEffect(() => {
    const f = () => setEv(installEvent);
    f();
    installListeners.add(f);
    return () => void installListeners.delete(f);
  }, []);
  return ev;
}

function keyBytes(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/**
 * Opt-in web push for this order. The browser permission prompt appears only
 * after the customer taps the button, never on its own, and never again once
 * they have answered. Without push the page keeps polling.
 */
function OrderNotifications({ id, token, lang, t }: { id: string; token: string; lang: Lang; t: Dict }) {
  const N = t.notif;
  const [state, setState] = useState<NotifState>("checking");
  const install = useInstallPrompt();
  const storeKey = `push:${id}`;

  useEffect(() => {
    let alive = true;
    (async () => {
      const support = notifSupport(browserFacts());
      let next: NotifState;
      if (support !== "supported") next = support;
      else {
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = await reg?.pushManager.getSubscription();
        next = sub && localStorage.getItem(storeKey) === sub.endpoint && Notification.permission === "granted" ? "on" : "off";
      }
      if (alive) setState(next);
    })().catch(() => alive && setState("off"));
    return () => {
      alive = false;
    };
  }, [storeKey]);

  const enable = async () => {
    setState("working");
    try {
      const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "denied" : "off");
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const { publicKey } = await api<{ publicKey: string }>("/api/push/key");
      const opts = { userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) };
      let sub = await reg.pushManager.getSubscription();
      const current = sub?.options.applicationServerKey;
      if (sub && current && btoa(String.fromCharCode(...new Uint8Array(current))) !== btoa(String.fromCharCode(...opts.applicationServerKey))) {
        // Made with an older server key: replace it.
        await sub.unsubscribe();
        sub = null;
      }
      if (!sub) sub = await reg.pushManager.subscribe(opts);
      const j = sub.toJSON();
      await api(`/api/orders/${id}/push`, { method: "POST", json: { token, endpoint: j.endpoint, keys: j.keys, lang } });
      localStorage.setItem(storeKey, sub.endpoint);
      setState("on");
    } catch {
      setState("failed");
    }
  };

  const disable = async () => {
    setState("working");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) await api(`/api/orders/${id}/push`, { method: "DELETE", json: { token, endpoint: sub.endpoint } });
      // The browser subscription itself stays: it may serve this phone's other orders.
      localStorage.removeItem(storeKey);
      setState("off");
    } catch {
      setState("failed");
    }
  };

  if (state === "checking") return null;
  const note =
    state === "unsupported" ? N.unsupported : state === "ios-old" ? N.iosOld : state === "denied" ? N.denied : state === "failed" ? N.failed : state === "on" ? N.on : null;
  return (
    <section className="card mt-4 p-5" data-testid="notif" data-state={state}>
      <p className="eyebrow">🔔 {N.title}</p>
      {(state === "off" || state === "working") && <p className="mt-2 text-sm text-ink-3">{N.explain}</p>}
      {note && <p className={`mt-2 text-sm ${state === "on" ? "font-semibold text-leaf" : "text-ink-3"}`}>{note}</p>}
      {state === "ios-install" && (
        <div className="mt-2 text-sm" data-testid="ios-install">
          <p className="font-semibold">{N.iosTitle}</p>
          <ol className="mt-2 grid gap-1.5 pl-5 text-ink-2 [list-style:decimal]">
            <li>
              {N.iosStep1}{" "}
              <svg viewBox="0 0 24 24" className="inline size-4 -translate-y-px" fill="none" stroke="currentColor" strokeWidth="2" aria-label={N.iosShare}>
                <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5M5 11v9h14v-9" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </li>
            <li>{N.iosStep2}</li>
            <li>{N.iosStep3}</li>
          </ol>
          <p className="mt-2 text-xs text-ink-3">{N.iosNote}</p>
        </div>
      )}
      {(state === "off" || state === "failed") && (
        <button className="btn-primary btn-xl mt-4 w-full" onClick={enable} data-testid="notif-enable">
          {N.enable}
        </button>
      )}
      {state === "working" && <p className="mt-4 text-center text-sm text-ink-3">{N.working}</p>}
      {state === "on" && (
        <button className="btn-ghost mt-3 w-full" onClick={disable} data-testid="notif-disable">
          {N.disable}
        </button>
      )}
      {install && (
        <button
          className="btn-ghost mt-3 w-full"
          data-testid="install-app"
          onClick={async () => {
            await install.prompt();
            await install.userChoice.catch(() => null);
            installEvent = null;
            installListeners.forEach((f) => f());
          }}
        >
          📲 {N.install}
        </button>
      )}
    </section>
  );
}
