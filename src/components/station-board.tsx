"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { OrderItem, SelectedModifier, Shift, StaffSession, Station, TicketView } from "@/lib/types";
import type { RealtimeConfig } from "@/lib/server/env";
import { api, clock, elapsed, useLive, useNow } from "@/lib/client/hooks";
import { AlertToasts, SoundControl, useOrderAlerts } from "@/components/order-alerts";
import { ClockControl } from "@/components/clock-control";
import { StaffMenu } from "@/components/staff-menu";
import { MySoundPanel } from "@/components/my-sound";
import { OrderTypeBadge, STATUS_BORDER, StatusPill, Wordmark } from "@/components/ui";
import { useStaffLang } from "@/lib/client/use-lang";
import { LangSwitch } from "@/app/menu/customer-menu";
import type { StaffDict } from "@/lib/i18n-staff";
import { localized, pick } from "@/lib/localized";
import { RecentOrders } from "@/components/recent-orders";
import { asPayable, CancelOrderDialog, CounterView, PayBadge, PrepControl, type CounterData } from "@/components/order-controls";
import { ConfirmPayment } from "@/components/cashier";
import { KitchenBoard, type KitchenPrinter } from "@/components/kitchen-board";

interface BoardData {
  tickets: TicketView[];
  employees: { id: string; full_name: string; role: string; active: boolean }[];
  printers?: KitchenPrinter[];
}
type Filter = "all" | "mine" | "open";

export function StationBoard({
  station,
  staff,
  realtime,
  initialShift,
}: {
  station: Station;
  staff: StaffSession;
  realtime: RealtimeConfig;
  initialShift: Shift | null;
}) {
  const { lang, setLang, s: L } = useStaffLang();
  const B = L.board;
  const [data, setData] = useState<BoardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [okToast, setOkToast] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [showDone, setShowDone] = useState(false);
  const alerts = useOrderAlerts(station, staff.id, realtime);
  const { process: processAlerts, markOwn, fresh } = alerts;
  const now = useNow(10000);
  const isBar = station === "BARISTA";
  const [view, setView] = useState<"tickets" | "orders" | "recent">("tickets");
  const [menuOpen, setMenuOpen] = useState(false);
  const [soundOpen, setSoundOpen] = useState(false);
  const [counter, setCounter] = useState<CounterData | null>(null);
  const [paying, setPaying] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [d, c] = await Promise.all([
        api<BoardData>(`/api/station/${station.toLowerCase()}`),
        // The counter (whole orders, payments) is the Barista's; Kitchen never loads it.
        station === "BARISTA" ? api<CounterData>("/api/counter") : Promise.resolve(null),
      ]);
      processAlerts(d.tickets);
      setData(d);
      setCounter(c);
      setError(null);
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) window.location.href = `/login?next=/${station.toLowerCase()}`;
      setError(err.message);
    }
  }, [station, processAlerts]);

  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [load]);
  const live = useLive(realtime, isBar ? ["station_tickets", "order_items", "orders", "payments"] : ["station_tickets", "order_items", "orders"], load);
  const showToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 4500);
  };
  const orderOf = (id: string) => counter?.orders.find((o) => o.id === id) ?? null;
  const payingOrder = paying ? orderOf(paying) : null;
  const cancellingOrder = cancelling ? orderOf(cancelling) : null;

  const names = useMemo(() => Object.fromEntries((data?.employees ?? []).map((e) => [e.id, e.full_name])), [data]);
  const colleagues = (data?.employees ?? []).filter((e) => e.active && (e.role === station || e.role === "ADMIN"));

  const act = async (key: string, url: string, json: unknown, ok?: string) => {
    setBusy(key);
    try {
      await api(url, { method: "POST", json });
      if (ok) {
        setOkToast(ok);
        setTimeout(() => setOkToast(null), 3500);
      }
      await load();
    } catch (e) {
      setToast((e as Error).message);
      setTimeout(() => setToast(null), 4500);
      await load();
    } finally {
      setBusy(null);
    }
  };
  // The employee's own changes are never announced back to them.
  const ticketAct = (t: TicketView, action: string, toEmployeeId?: string, reason?: string) => {
    markOwn(t.id);
    const ok = action === "reprint" ? L.kitchen.reprinted : action === "reopen" ? L.kitchen.undone(t.order_number) : undefined;
    return act(`${t.id}:${action}`, `/api/tickets/${t.id}`, { action, toEmployeeId, reason }, ok);
  };
  const itemAct = (i: OrderItem, action: string) => {
    if (i.ticket_id) markOwn(i.ticket_id);
    return act(`${i.id}:${action}`, `/api/items/${i.id}`, { action });
  };

  const visible = (data?.tickets ?? []).filter((t) =>
    filter === "mine" ? t.assigned_employee_id === staff.id : filter === "open" ? !t.assigned_employee_id : true,
  );
  const cols = [
    { key: "new", title: B.colNew, hint: B.colNewHint, list: visible.filter((t) => t.status === "NEW") },
    { key: "work", title: B.colWork, hint: B.colWorkHint, list: visible.filter((t) => t.status === "ACCEPTED" || t.status === "PREPARING") },
    { key: "ready", title: B.colReady, hint: B.colReadyHint, list: visible.filter((t) => t.status === "READY") },
  ];
  const done = visible.filter((t) => t.status === "COMPLETED");

  return (
    <div className={`min-h-dvh ${isBar ? "bg-[#f4f1ea]" : "bg-paper"}`}>
      <header className="sticky top-0 z-20 border-b border-line bg-ink pt-[env(safe-area-inset-top)] text-snow">
        <div className="flex flex-col gap-2.5 px-3 py-2.5 sm:px-5 lg:flex-row lg:flex-wrap lg:items-center lg:gap-x-6 lg:gap-y-3 lg:py-3">
          {/* Brand, station, live — plus sound and the employee menu on phones */}
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-4">
            <Wordmark className="shrink-0 text-base whitespace-nowrap sm:text-lg" />
            {(() => {
              const [icon, ...rest] = (isBar ? B.badgeBarista : B.badgeKitchen).split(" ");
              const label = rest.join(" ");
              return (
                <span className="shrink-0 rounded-full bg-snow/10 px-2.5 py-1 text-xs font-semibold tracking-wide uppercase sm:px-3 sm:text-sm" title={label} aria-label={label}>
                  {icon}
                  <span className="hidden min-[355px]:inline"> {label}</span>
                </span>
              );
            })()}
            <span className={`flex shrink-0 items-center gap-1.5 text-xs ${live ? "text-leaf-br" : "text-amber-300"}`} title={live ? B.live : B.reconnecting}>
              <span className={`size-2 rounded-full ${live ? "bg-leaf-br" : "bg-amber-300"}`} />
              <span className="hidden min-[440px]:inline">{live ? B.live : B.reconnecting}</span>
            </span>
            <div className="ml-auto flex shrink-0 items-center gap-2 lg:hidden">
              <SoundControl soundUrl={alerts.soundUrl} blocked={alerts.blocked} mySound={alerts.mySound} onSaved={alerts.applyMySound} compact />
              <button
                data-testid="staff-menu-open"
                onClick={() => setMenuOpen(true)}
                aria-haspopup="dialog"
                aria-label={L.mySound.menu}
                className="grid size-10 place-items-center rounded-full bg-snow/10 text-lg"
              >
                ☰
              </button>
            </div>
          </div>

          {/* View and filter tabs: scroll sideways on narrow screens instead of overflowing */}
          <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] sm:-mx-5 sm:px-5 lg:mx-0 lg:gap-6 lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden">
            {isBar && (
              <div className="flex shrink-0 rounded-full bg-snow/10 p-1 text-sm" role="tablist">
                {(
                  [
                    ["tickets", L.flow.ticketsView],
                    ["orders", L.flow.ordersView],
                    ["recent", L.recent.view],
                  ] as const
                ).map(([k, label]) => (
                  <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)} data-testid={`view-${k}`} className={`min-h-9 rounded-full px-3.5 py-1.5 font-semibold whitespace-nowrap transition sm:px-4 ${view === k ? "bg-snow text-ink" : "text-snow/70"}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            <div className={`flex shrink-0 rounded-full bg-snow/10 p-1 text-sm ${!isBar ? "hidden" : view !== "tickets" ? "hidden lg:invisible lg:flex" : ""}`}>
              {(
                [
                  ["all", B.all],
                  ["mine", B.mine],
                  ["open", B.unassigned],
                ] as const
              ).map(([k, label]) => (
                <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={`min-h-9 rounded-full px-3.5 py-1.5 font-semibold whitespace-nowrap transition sm:px-4 ${filter === k ? "bg-snow text-ink" : "text-snow/70"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Wide screens: everything inline, as before */}
          <div className="ml-auto hidden flex-wrap items-center justify-end gap-2 lg:flex">
            <SoundControl soundUrl={alerts.soundUrl} blocked={alerts.blocked} mySound={alerts.mySound} onSaved={alerts.applyMySound} />
            <ClockControl initial={initialShift} station={station} />
            <div className="flex items-center gap-2 rounded-full bg-snow/10 p-1 pl-3">
              <span className="text-sm">
                <span className="text-snow/60">{B.signedInAs}</span>
                <span className="font-semibold">{staff.full_name}</span>
              </span>
              {staff.role === "ADMIN" && (
                <Link href="/admin" className="rounded-full bg-snow/15 px-3 py-1 text-xs font-semibold">
                  {B.admin}
                </Link>
              )}
              {staff.role !== "ADMIN" && (
                <Link href="/manage" className="rounded-full bg-snow/15 px-3 py-1 text-xs font-semibold whitespace-nowrap">
                  {B.manage}
                </Link>
              )}
              {staff.role !== "ADMIN" && staff.can_take_payments && (
                <Link href="/cashier" className="rounded-full bg-snow/15 px-3 py-1 text-xs font-semibold whitespace-nowrap">
                  $ {B.cashier}
                </Link>
              )}
              <button
                onClick={async () => {
                  await api("/api/auth/logout", { method: "POST" });
                  window.location.href = "/login";
                }}
                className="rounded-full bg-snow/15 px-3 py-1 text-xs font-semibold"
              >
                {B.signOut}
              </button>
            </div>
            <LangSwitch lang={lang} setLang={setLang} dark />
          </div>
        </div>
      </header>
      {menuOpen && (
        <StaffMenu
          staff={staff}
          station={station}
          initialShift={initialShift}
          onClose={() => setMenuOpen(false)}
          onSound={() => {
            setMenuOpen(false);
            setSoundOpen(true);
          }}
        />
      )}
      {soundOpen && <MySoundPanel view={alerts.mySound} effectiveUrl={alerts.soundUrl} onClose={() => setSoundOpen(false)} onSaved={alerts.applyMySound} />}

      {error && <p className="m-5 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}

      {isBar && view === "recent" ? (
        <RecentOrders staff={staff} realtime={realtime} toast={showToast} />
      ) : isBar && view === "orders" ? (
        <CounterView data={counter} staff={staff} reload={load} toast={showToast} />
      ) : !isBar ? (
        <KitchenBoard
          tickets={data?.tickets ?? []}
          printers={data?.printers ?? []}
          names={names}
          now={now}
          fresh={fresh}
          busy={busy}
          onTicket={(t, action, reason) => ticketAct(t, action, undefined, reason)}
          canCorrect={staff.role === "ADMIN"}
          L={L}
          lang={lang}
          soundUrl={alerts.soundUrl}
        />
      ) : (
      <>
      <main className="grid gap-5 p-3 sm:p-5 lg:grid-cols-3">
        {cols.map((c) => (
          <section key={c.key} className="min-w-0">
            <div className="mb-3 flex items-baseline justify-between px-1">
              <h2 className="font-display text-2xl font-medium">
                {c.title} <span className="text-ink-4 tabular-nums">{c.list.length}</span>
              </h2>
              <span className="text-xs text-ink-3">{c.hint}</span>
            </div>
            <div className="grid gap-4">
              {c.list.length === 0 && <div className="rounded-2xl border-2 border-dashed border-line py-12 text-center text-sm text-ink-4">{B.nothing}</div>}
              {c.list.map((t) => (
                <TicketCard
                  key={t.id}
                  t={t}
                  me={staff}
                  names={names}
                  colleagues={colleagues}
                  isBar={isBar}
                  now={now}
                  busy={busy}
                  fresh={fresh.has(t.id)}
                  onTicket={ticketAct}
                  onItem={itemAct}
                  L={L}
                  lang={lang}
                  canPay={isBar && staff.can_take_payments && !!orderOf(t.order_id)}
                  onPay={() => setPaying(t.order_id)}
                  onCancel={isBar ? () => setCancelling(t.order_id) : undefined}
                  onReload={load}
                  onError={showToast}
                />
              ))}
            </div>
          </section>
        ))}
      </main>

      <section className="px-5 pb-10">
        <button onClick={() => setShowDone(!showDone)} className="btn-ghost">
          {B.showDone(showDone, done.length)}
        </button>
        {showDone && (
          <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {done.map((t) => (
              <TicketCard key={t.id} t={t} me={staff} names={names} colleagues={colleagues} isBar={isBar} now={now} busy={busy} fresh={false} onTicket={ticketAct} onItem={itemAct} L={L} lang={lang} canPay={isBar && staff.can_take_payments && !!orderOf(t.order_id)} onPay={() => setPaying(t.order_id)} onReload={load} onError={showToast} />
            ))}
          </div>
        )}
      </section>
      </>
      )}

      {payingOrder && (
        <ConfirmPayment
          order={asPayable(payingOrder)}
          onClose={() => setPaying(null)}
          onDone={async () => {
            setPaying(null);
            await load();
          }}
        />
      )}
      {cancellingOrder && (
        <CancelOrderDialog
          order={cancellingOrder}
          onClose={() => setCancelling(null)}
          onDone={async () => {
            setCancelling(null);
            await load();
          }}
        />
      )}

      <AlertToasts toasts={alerts.toasts} dismiss={alerts.dismiss} />
      {okToast && (
        <div role="status" className="animate-sheet fixed inset-x-0 bottom-6 z-50 mx-auto w-fit max-w-[90vw] rounded-2xl bg-st-ready px-5 py-3 text-sm font-semibold text-white shadow-2xl">
          {okToast}
        </div>
      )}
      {toast && (
        <div className="animate-sheet fixed inset-x-0 bottom-6 z-50 mx-auto w-fit max-w-[90vw] rounded-2xl bg-st-cancel px-5 py-3 text-sm font-semibold text-white shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}

function modifierRows(mods: SelectedModifier[], isBar: boolean, B: StaffDict["board"], lang: "en" | "es") {
  const nm = (m: SelectedModifier) => localized(m, lang);
  const by = (k: string) => mods.filter((m) => m.kind === k).map(nm);
  const other = mods.filter((m) => !["size", "milk", "temperature"].includes(m.kind));
  if (!isBar) {
    // Kitchen: one labelled row per choice group ("Eggs: Over Easy"), in the
    // employee's language, so the cook sees exactly what was chosen.
    const groups = new Map<string, { label: string; values: string[] }>();
    for (const m of mods) {
      const key = m.group_id || m.group_name_en || "mods";
      const g = groups.get(key) ?? { label: pick(m.group_name_en, m.group_name_es, lang), values: [] };
      g.values.push(nm(m));
      groups.set(key, g);
    }
    return [...groups].map(([key, g]) => ({ key, label: g.label === "—" ? "" : g.label, value: g.values.join(", ") }));
  }
  // Drink tickets list Size / Milk / Temp explicitly, then one labelled row per
  // other choice group (Coffee: Decaf · Flavour: Vanilla), only the rows this
  // drink actually has.
  const otherGroups = new Map<string, { label: string; values: string[] }>();
  for (const m of other) {
    const key = m.group_id || m.group_name_en || "extras";
    const g = otherGroups.get(key) ?? { label: m.group_name_en ? pick(m.group_name_en, m.group_name_es, lang) : B.rowExtras, values: [] };
    g.values.push(nm(m));
    otherGroups.set(key, g);
  }
  return [
    { key: "size", label: B.rowSize, value: by("size").join(", ") },
    { key: "milk", label: B.rowMilk, value: by("milk").join(", ") },
    { key: "temp", label: B.rowTemp, value: by("temperature").join(", ") },
    ...[...otherGroups].map(([key, g]) => ({ key: `g-${key}`, label: g.label, value: g.values.join(", ") })),
  ].filter((r) => r.value);
}

function TicketCard({
  t,
  me,
  names,
  colleagues,
  isBar,
  now,
  busy,
  fresh,
  onTicket,
  onItem,
  L,
  lang,
  canPay,
  onPay,
  onCancel,
  onReload,
  onError,
}: {
  L: StaffDict;
  lang: "en" | "es";
  canPay?: boolean;
  onPay?: () => void;
  onCancel?: () => void;
  onReload: () => void;
  onError: (m: string) => void;
  t: TicketView;
  me: StaffSession;
  names: Record<string, string>;
  colleagues: { id: string; full_name: string }[];
  isBar: boolean;
  now: number;
  busy: string | null;
  fresh: boolean;
  onTicket: (t: TicketView, action: string, to?: string) => void;
  onItem: (i: OrderItem, action: string) => void;
}) {
  const mine = t.assigned_employee_id === me.id;
  const canWork = mine || (me.role === "ADMIN" && !!t.assigned_employee_id);
  const canReassign = me.can_reassign || me.role === "ADMIN";
  const age = Math.floor((now - Date.parse(t.created_at)) / 60000);
  const late = t.status !== "COMPLETED" && t.status !== "READY" && age >= 15;
  const warn = t.status !== "COMPLETED" && t.status !== "READY" && age >= 8;
  const isBusy = (k: string) => busy === k;
  const prepTime = t.started_at ? elapsed(t.started_at, t.ready_at ? Date.parse(t.ready_at) : now) : null;
  const allReady = t.items.every((i) => ["READY", "COMPLETED", "CANCELLED"].includes(i.status));
  const B = L.board;
  const nm = (x: { name_en: string; name_es: string }) => localized(x, lang);

  return (
    <article
      className={`overflow-hidden rounded-2xl border-t-[6px] bg-white shadow-[0_1px_2px_rgba(18,18,17,.05),0_8px_24px_rgba(18,18,17,.06)] ${STATUS_BORDER[t.status]} ${
        fresh ? "animate-new ring-2 ring-st-new" : ""
      } ${t.status === "COMPLETED" ? "opacity-70" : ""}`}
    >
      <header className="flex items-start justify-between gap-3 px-5 pt-4">
        <div>
          <p className="font-display text-4xl leading-none font-medium tabular-nums">#{t.order_number}</p>
          <p className="mt-1.5 text-lg font-semibold">{t.table_name.replace(/^Table/, L.common.table)}</p>
          {t.order_type && (
            <p className="mt-1">
              <OrderTypeBadge type={t.order_type} big />
            </p>
          )}
          {t.customer_name && <p className="text-sm text-ink-3">{B.forName(t.customer_name)}</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <PayBadge status={t.payment_status} method={t.paid_method} />
            {isBar && t.payment_status === "PAID" && t.paid_method && (
              <span className="text-[0.7rem] font-extrabold text-leaf-dp uppercase" data-testid="already-paid">✓ {L.flow.alreadyPaid(t.paid_method)}</span>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1.5 text-right">
          <StatusPill status={t.status} label={L.status[t.status]} big />
          <span className={`text-sm font-semibold tabular-nums ${late ? "text-st-cancel" : warn ? "text-st-new" : "text-ink-3"}`}>
            <span className="whitespace-nowrap">⏱ {elapsed(t.created_at, now)}</span> <span className="whitespace-nowrap">· {clock(t.created_at)}</span>
          </span>
          {prepTime && <span className="text-xs text-ink-3">{B.prep(prepTime, !!t.ready_at)}</span>}
        </div>
      </header>

      <div className="mx-5 mt-3 flex items-center gap-2 rounded-xl bg-paper px-3 py-2 text-sm">
        <span className="grid size-6 place-items-center rounded-full bg-ink text-[0.65rem] font-bold text-snow">
          {t.assigned_employee_id ? (names[t.assigned_employee_id] ?? "?").replace(/^Demo \w+ \(|\)$/g, "").slice(0, 1) : "?"}
        </span>
        {t.assigned_employee_id ? (
          <span>
            {mine ? <b>{B.you}</b> : <b>{names[t.assigned_employee_id] ?? B.unknown}</b>}
            <span className="text-ink-3">{B.assigned}</span>
          </span>
        ) : (
          <span className="text-ink-3">{B.unassigned}</span>
        )}
      </div>

      {t.order_notes && (
        <p className="mx-5 mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">📝 {t.order_notes}</p>
      )}

      <ul className="mt-3 divide-y divide-line border-y border-line">
        {t.items.map((i) => (
          <li key={i.id} className={`px-5 py-3 ${i.status === "COMPLETED" || i.status === "CANCELLED" ? "opacity-50" : ""}`}>
            <div className="flex items-start justify-between gap-3">
              <p className="text-lg leading-snug font-semibold">
                <span className="mr-1.5 inline-grid min-w-8 place-items-center rounded-lg bg-ink px-1.5 text-snow tabular-nums">{i.quantity}×</span>
                <span className={i.status === "CANCELLED" ? "line-through" : ""}>{nm(i)}</span>
              </p>
              <StatusPill status={i.status} label={L.status[i.status]} />
            </div>
            {i.promotion && (
              <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900" data-testid="ticket-promo">
                ★ {B.promo}: {pick(i.promotion.title_en, i.promotion.title_es, lang)}
              </p>
            )}
            {(i.extras ?? []).length > 0 && (
              <p className="mt-1.5 text-sm font-semibold text-ink-2">
                + {i.extras.map((x) => `${x.quantity * i.quantity}× ${nm(x)}`).join(", ")}
              </p>
            )}
            {modifierRows(i.modifiers, isBar, B, lang).length > 0 && (
              <dl className={`mt-2 ${isBar ? "grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm" : "text-sm text-ink-2"}`}>
                {modifierRows(i.modifiers, isBar, B, lang).map((r) =>
                  isBar ? (
                    <div key={r.key} className="contents">
                      <dt className="text-xs font-semibold tracking-wide text-ink-4 uppercase">{r.label}</dt>
                      <dd className={`font-medium ${r.value === "—" ? "text-ink-4" : (r.key === "milk" && /oat|avena|almond|almendra|soy|soya/i.test(r.value)) || /decaf|descafeinado/i.test(r.value) ? "text-st-prep" : ""}`}>{r.value}</dd>
                    </div>
                  ) : (
                    <dd key={r.key} data-testid="kitchen-choice">
                      {r.label && <span className="font-semibold text-ink-4">{r.label}: </span>}
                      <span className="font-semibold text-ink">{r.value}</span>
                    </dd>
                  ),
                )}
              </dl>
            )}
            {i.notes && <p className="mt-2 rounded-lg bg-st-new-bg px-2.5 py-1.5 text-sm font-semibold text-st-new">⚠ {i.notes}</p>}

            {canWork && !["COMPLETED", "CANCELLED"].includes(i.status) && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {i.status === "ACCEPTED" && (
                  <button className="btn-ghost btn-sm" disabled={!!busy} onClick={() => onItem(i, "start")}>
                    {B.start}
                  </button>
                )}
                {(i.status === "ACCEPTED" || i.status === "PREPARING") && (
                  <button className="btn btn-sm bg-st-ready-bg text-st-ready ring-1 ring-st-ready/30 hover:bg-st-ready hover:text-white" disabled={!!busy} onClick={() => onItem(i, "ready")}>
                    {isBusy(`${i.id}:ready`) ? "…" : B.ready}
                  </button>
                )}
                {i.status === "READY" && (
                  <button className="btn-primary btn-sm" disabled={!!busy} onClick={() => onItem(i, "complete")}>
                    {isBusy(`${i.id}:complete`) ? "…" : isBar ? B.handedOver : B.done}
                  </button>
                )}
              </div>
            )}
            {(i.ready_by || i.completed_by) && (
              <p className="mt-1.5 text-[0.7rem] text-ink-4">
                {i.ready_by && B.readyBy(clock(i.ready_at), names[i.ready_by] ?? "?")}
                {i.completed_by && B.doneBy(clock(i.completed_at), names[i.completed_by] ?? "?")}
              </p>
            )}
          </li>
        ))}
      </ul>

      <footer className="grid gap-2 p-4">
        {t.status === "NEW" && (
          <button className="btn btn-xl w-full bg-st-new text-white hover:brightness-110" disabled={!!busy} onClick={() => onTicket(t, "accept")} data-testid="ticket-accept">
            {isBusy(`${t.id}:accept`) ? B.accepting : isBar ? `✓ ${L.flow.acceptOrder}` : B.accept}
          </button>
        )}
        {t.order_accepted_at && t.prep_minutes && (t.order_status === "ACCEPTED" || t.order_status === "PREPARING") && t.status !== "COMPLETED" && t.status !== "CANCELLED" && (
          <PrepControl key={`${t.order_id}-${t.prep_minutes}`} orderId={t.order_id} minutes={t.prep_minutes} startedAt={t.prep_started_at} onSaved={onReload} onError={onError} compact />
        )}
        {(canPay && t.payment_status === "PENDING") || (onCancel && t.order_status !== "COMPLETED" && t.order_status !== "CANCELLED") ? (
          <div className="grid grid-cols-2 gap-2">
            {canPay && t.payment_status === "PENDING" ? (
              <button className="btn-leaf" onClick={onPay} data-testid="ticket-pay">
                $ {L.flow.markPaid}
              </button>
            ) : (
              <span />
            )}
            {onCancel && t.order_status !== "COMPLETED" && t.order_status !== "CANCELLED" && (
              <button className="btn-ghost text-st-cancel" onClick={onCancel} data-testid="ticket-cancel">
                {L.flow.cancelOrder}
              </button>
            )}
          </div>
        ) : null}
        {canWork && t.status === "ACCEPTED" && (
          <button className="btn btn-xl w-full bg-st-prep text-white hover:brightness-110" disabled={!!busy} onClick={() => onTicket(t, "start")}>
            {B.startPreparing}
          </button>
        )}
        {canWork && t.status === "PREPARING" && !allReady && (
          <button className="btn btn-xl w-full bg-st-ready text-white hover:brightness-110" disabled={!!busy} onClick={() => onTicket(t, "ready_all")}>
            {isBar ? B.allDrinksReady : B.allItemsReady}
          </button>
        )}
        {canWork && (t.status === "READY" || (t.status === "PREPARING" && allReady)) && (
          <button className="btn-primary btn-xl w-full" disabled={!!busy} onClick={() => onTicket(t, "complete")}>
            {isBusy(`${t.id}:complete`) ? B.completing : B.complete}
          </button>
        )}
        {t.assigned_employee_id && !mine && t.status !== "COMPLETED" && t.status !== "CANCELLED" && (
          <div className="flex items-center gap-2">
            {canReassign ? (
              <>
                <button className="btn-ghost btn-sm" disabled={!!busy} onClick={() => onTicket(t, "reassign", me.id)}>
                  {B.takeOver}
                </button>
                <ReassignSelect t={t} colleagues={colleagues} onPick={(id) => onTicket(t, "reassign", id)} B={B} />
              </>
            ) : (
              <p className="text-xs text-ink-3">{B.onlyAssignee(names[t.assigned_employee_id] ?? B.theAssignee)}</p>
            )}
          </div>
        )}
        {mine && canReassign && t.status !== "COMPLETED" && t.status !== "NEW" && (
          <ReassignSelect t={t} colleagues={colleagues} onPick={(id) => onTicket(t, "reassign", id)} B={B} />
        )}
        <details className="text-xs text-ink-3">
          <summary className="cursor-pointer select-none">{B.timeline}</summary>
          <ul className="mt-2 space-y-0.5">
            <li>{B.received} {clock(t.created_at)}</li>
            {t.accepted_at && <li>{B.accepted} {clock(t.accepted_at)} · {names[t.accepted_by ?? ""] ?? "?"}</li>}
            {t.started_at && <li>{B.started} {clock(t.started_at)} · {names[t.started_by ?? ""] ?? "?"}</li>}
            {t.ready_at && <li>{B.readyAt} {clock(t.ready_at)}</li>}
            {t.completed_at && <li>{B.completed} {clock(t.completed_at)} · {names[t.completed_by ?? ""] ?? "?"}</li>}
          </ul>
        </details>
      </footer>
    </article>
  );
}

function ReassignSelect({
  t,
  colleagues,
  onPick,
  B,
}: {
  t: TicketView;
  colleagues: { id: string; full_name: string }[];
  onPick: (id: string) => void;
  B: StaffDict["board"];
}) {
  return (
    <select
      className="input w-auto py-1.5 text-xs"
      value=""
      onChange={(e) => e.target.value && onPick(e.target.value)}
      aria-label={B.reassign}
    >
      <option value="">{B.reassignTo}</option>
      {colleagues
        .filter((c) => c.id !== t.assigned_employee_id)
        .map((c) => (
          <option key={c.id} value={c.id}>
            {c.full_name}
          </option>
        ))}
    </select>
  );
}
