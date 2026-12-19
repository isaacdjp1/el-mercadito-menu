"use client";
import { useState } from "react";
import type { Lang, OrderItem, TicketView } from "@/lib/types";
import type { StaffDict } from "@/lib/i18n-staff";
import { clock } from "@/lib/client/hooks";
import { localized, pick } from "@/lib/localized";
import { OrderTypeBadge } from "@/components/ui";
import { playAlert, unlockAudio, useSoundState } from "@/lib/client/sound";

export interface KitchenPrinter {
  id: string;
  name: string;
  online: boolean;
  paired: boolean;
  auto_print: boolean;
  pending: number;
  failed: number;
  last_print_at: string | null;
}

/**
 * The kitchen screen. Orders arrive on their own (no Accept), oldest first;
 * the cook reads everything on the card and presses one button: READY.
 * Ready tickets move to the side rail ("Picked up" there is optional).
 */
export function KitchenBoard({
  tickets,
  printers,
  names,
  now,
  fresh,
  busy,
  onTicket,
  L,
  lang,
  soundUrl,
  canCorrect = false,
}: {
  canCorrect?: boolean;
  tickets: TicketView[];
  printers: KitchenPrinter[];
  names: Record<string, string>;
  now: number;
  fresh: Set<string>;
  busy: string | null;
  onTicket: (t: TicketView, action: string, reason?: string) => Promise<void> | void;
  L: StaffDict;
  lang: Lang;
  soundUrl: string | null;
}) {
  const K = L.kitchen;
  const [showDone, setShowDone] = useState(false);
  const queue = tickets.filter((t) => t.status === "NEW" || t.status === "ACCEPTED" || t.status === "PREPARING").sort((a, b) => a.created_at.localeCompare(b.created_at));
  const ready = tickets.filter((t) => t.status === "READY").sort((a, b) => (b.ready_at ?? "").localeCompare(a.ready_at ?? ""));
  const done = tickets.filter((t) => t.status === "COMPLETED");
  const canPrint = printers.some((p) => p.paired);
  // Boss only (the server checks it too): put a ticket marked READY by mistake back in the queue.
  const undo = (t: TicketView) => {
    const reason = window.prompt(K.undoPrompt(t.order_number));
    if (reason && reason.trim()) void onTicket(t, "reopen", reason.trim());
  };

  return (
    <div className="p-3 pb-32 sm:p-5 sm:pb-32" data-testid="kitchen-board">
      <SoundBanner K={K} soundUrl={soundUrl} />
      {printers.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2" data-testid="printer-status">
          {printers.map((p) => (
            <span
              key={p.id}
              data-online={p.online}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ${p.online ? "bg-st-ready-bg text-st-ready" : "bg-amber-100 text-amber-900"}`}
            >
              {p.online ? K.printerOnline(p.name) : K.printerOffline(p.name)}
              {p.pending > 0 && <span className="ml-2 font-normal">· {K.printerPending(p.pending)}</span>}
              {p.failed > 0 && <span className="ml-2 font-bold text-st-cancel">· {K.printerFailed(p.failed)}</span>}
            </span>
          ))}
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <section className="min-w-0" aria-labelledby="k-queue">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 px-1">
            <h2 id="k-queue" className="font-display text-3xl font-medium">
              {K.queue} <span className="text-ink-4 tabular-nums" data-testid="queue-count">{queue.length}</span>
            </h2>
            <span className="text-sm text-ink-3">{K.queueHint}</span>
          </div>
          {queue.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-line py-16 text-center text-lg text-ink-4">{K.nothing}</div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17.5rem),1fr))] items-start gap-4">
              {queue.map((t) => (
                <KitchenTicket key={t.id} t={t} now={now} fresh={fresh.has(t.id)} busy={busy} onTicket={onTicket} L={L} lang={lang} canPrint={canPrint} />
              ))}
            </div>
          )}
        </section>

        <aside className="min-w-0" aria-labelledby="k-ready">
          <div className="mb-3 px-1">
            <h2 id="k-ready" className="font-display text-2xl font-medium">
              {K.readyRail} <span className="text-ink-4 tabular-nums">{ready.length}</span>
            </h2>
            <p className="text-xs text-ink-3">{K.readyRailHint}</p>
          </div>
          {ready.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-line py-8 text-center text-sm text-ink-4">{K.nothingReady}</div>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-2 xl:grid-cols-1">
              {ready.map((t) => (
                <li key={t.id} data-testid="ready-ticket" data-order={t.order_number} className="flex items-center gap-3 rounded-2xl border-l-[6px] border-st-ready bg-white px-4 py-3 shadow-sm">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-display text-2xl font-medium tabular-nums">#{t.order_number}</span>
                      <span className="font-semibold">{t.table_name.replace(/^Table/, L.common.table)}</span>
                      {t.order_type && <OrderTypeBadge type={t.order_type} lang={lang} />}
                    </p>
                    <p className="text-sm text-ink-3">
                      {K.readyAgo(Math.max(0, Math.floor((now - Date.parse(t.ready_at ?? t.created_at)) / 60000)))}
                      {t.assigned_employee_id && names[t.assigned_employee_id] ? ` · ${names[t.assigned_employee_id]}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <button className="btn-ghost btn-sm" disabled={!!busy} onClick={() => onTicket(t, "complete")} data-testid="picked-up">
                      {K.pickedUp}
                    </button>
                    {canCorrect && (
                      <button className="text-xs font-semibold text-st-cancel underline underline-offset-2" disabled={!!busy} onClick={() => undo(t)} data-testid="undo-ready">
                        {K.undoReady}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      <section className="mt-8 pb-10">
        <button onClick={() => setShowDone(!showDone)} className="btn-ghost">
          {K.showDone(showDone, done.length)}
        </button>
        {showDone && (
          <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-2">
            {done.map((t) => (
              <li key={t.id} data-testid="done-ticket" data-order={t.order_number} className="flex items-center justify-between gap-2 rounded-xl bg-white/70 px-4 py-2.5 text-sm text-ink-3">
                <span>
                  <b className="text-ink tabular-nums">#{t.order_number}</b> · {t.table_name.replace(/^Table/, L.common.table)} · {clock(t.completed_at)}
                </span>
                {canCorrect && (
                  <button className="shrink-0 text-xs font-semibold text-st-cancel underline underline-offset-2" disabled={!!busy} onClick={() => undo(t)} data-testid="undo-ready">
                    {K.undoReady}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function KitchenTicket({
  t,
  now,
  fresh,
  busy,
  onTicket,
  L,
  lang,
  canPrint,
}: {
  t: TicketView;
  now: number;
  fresh: boolean;
  busy: string | null;
  onTicket: (t: TicketView, action: string) => Promise<void> | void;
  L: StaffDict;
  lang: Lang;
  canPrint: boolean;
}) {
  const K = L.kitchen;
  const age = Math.max(0, Math.floor((now - Date.parse(t.created_at)) / 60000));
  const isNew = fresh || age < 3;
  const tone = age >= 15 ? "text-st-cancel" : age >= 8 ? "text-st-new" : "text-ink-2";
  const marking = busy === `${t.id}:ready`;
  const items = t.items.filter((i) => i.status !== "CANCELLED");
  const cancelled = t.items.filter((i) => i.status === "CANCELLED");

  return (
    <article
      data-testid="kitchen-ticket"
      data-order={t.order_number}
      data-new={isNew}
      className={`flex flex-col overflow-hidden rounded-2xl bg-white shadow-[0_1px_2px_rgba(18,18,17,.06),0_10px_28px_rgba(18,18,17,.08)] ${
        isNew ? "border-[3px] border-st-new" : "border-[3px] border-transparent"
      } ${fresh ? "animate-new" : ""}`}
    >
      <header className={`flex items-start justify-between gap-3 px-4 pt-3 pb-3 ${isNew ? "bg-st-new-bg" : "bg-paper"}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="font-display text-5xl leading-none font-medium tabular-nums" data-testid="order-number">
              #{t.order_number}
            </p>
            {isNew && <span className="rounded-md bg-st-new px-2 py-0.5 text-xs font-extrabold tracking-wider text-white">{K.newBadge}</span>}
          </div>
          <p className="mt-2 text-2xl leading-tight font-bold" data-testid="ticket-table">
            {t.table_name.replace(/^Table/, L.common.table)}
          </p>
          {t.order_type && (
            <p className="mt-1.5">
              <OrderTypeBadge type={t.order_type} lang={lang} big />
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className={`text-2xl leading-none font-bold tabular-nums ${tone}`} data-testid="elapsed" title={K.received}>
            ⏱ {K.minutes(age)}
          </p>
          <p className="mt-1.5 text-sm text-ink-3 tabular-nums">
            {K.received} {clock(t.created_at)}
          </p>
        </div>
      </header>

      {t.order_notes && (
        <p className="mx-4 mt-3 rounded-xl border-2 border-amber-400 bg-amber-50 px-3 py-2 text-base font-semibold text-amber-950" data-testid="order-notes">
          <span className="block text-xs font-extrabold tracking-wide text-amber-800 uppercase">📝 {K.notes}</span>
          {t.order_notes}
        </p>
      )}

      <ul className="mt-2 divide-y divide-line">
        {items.map((i) => (
          <KitchenItem key={i.id} i={i} lang={lang} />
        ))}
        {cancelled.map((i) => (
          <li key={i.id} className="px-4 py-2 text-base text-ink-4 line-through">
            {i.quantity}× {localized(i, lang)}
          </li>
        ))}
      </ul>

      <footer className="mt-auto grid gap-2 border-t border-line p-3">
        <button
          className="min-h-16 w-full rounded-2xl bg-st-ready text-2xl font-extrabold tracking-wide text-white shadow-sm transition hover:brightness-110 active:scale-[.99] disabled:opacity-60"
          disabled={!!busy}
          onClick={() => onTicket(t, "ready")}
          data-testid="kitchen-ready"
        >
          {marking ? K.marking : K.ready}
        </button>
        {canPrint && (
          <button className="justify-self-start rounded-full px-2 py-1 text-sm font-semibold text-ink-3 hover:text-ink" disabled={!!busy} onClick={() => onTicket(t, "reprint")} data-testid="kitchen-reprint">
            {busy === `${t.id}:reprint` ? K.reprinting : K.reprint}
          </button>
        )}
      </footer>
    </article>
  );
}

function KitchenItem({ i, lang }: { i: OrderItem; lang: Lang }) {
  const groups = new Map<string, { label: string; values: string[] }>();
  for (const m of i.modifiers ?? []) {
    const key = m.group_id || m.group_name_en || "mods";
    const g = groups.get(key) ?? { label: pick(m.group_name_en, m.group_name_es, lang), values: [] };
    g.values.push(localized(m, lang));
    groups.set(key, g);
  }
  return (
    <li className="px-4 py-3" data-testid="kitchen-item">
      <p className="flex items-start gap-2.5 text-2xl leading-tight font-semibold">
        <span className="inline-grid min-w-11 shrink-0 place-items-center rounded-lg bg-ink px-2 py-0.5 text-snow tabular-nums" data-testid="item-qty">
          {i.quantity}×
        </span>
        <span className="min-w-0 pt-0.5 break-words">{localized(i, lang)}</span>
      </p>
      {i.promotion && <p className="mt-1 ml-[3.4rem] text-sm font-bold text-amber-800">★ {pick(i.promotion.title_en, i.promotion.title_es, lang)}</p>}
      {(groups.size > 0 || (i.extras ?? []).length > 0) && (
        <ul className="mt-1.5 ml-[3.4rem] space-y-0.5 text-lg leading-snug">
          {[...groups.values()].map((g, n) => (
            <li key={n} data-testid="kitchen-choice">
              {g.label && g.label !== "—" && <span className="text-ink-3">{g.label}: </span>}
              <span className="font-semibold text-ink">{g.values.join(", ")}</span>
            </li>
          ))}
          {(i.extras ?? []).map((x, n) => (
            <li key={`x${n}`} className="font-semibold text-ink">
              + {x.quantity * i.quantity}× {localized(x, lang)}
            </li>
          ))}
        </ul>
      )}
      {i.notes && (
        <p className="mt-2 ml-[3.4rem] rounded-lg bg-st-cancel-bg px-2.5 py-1.5 text-base font-bold text-st-cancel" data-testid="item-note">
          ⚠ {i.notes}
        </p>
      )}
    </li>
  );
}

/** iPhone / iPad play sound only after one tap on the page: ask for it plainly, once. */
function SoundBanner({ K, soundUrl }: { K: StaffDict["kitchen"]; soundUrl: string | null }) {
  const { muted, unlocked } = useSoundState();
  if (muted || unlocked) return null;
  return (
    <button
      data-testid="sound-banner"
      onClick={async () => {
        if (await unlockAudio()) await playAlert("new", soundUrl, { force: true });
      }}
      // Floating, not in the page flow: the first tap anywhere unlocks sound and
      // hides this banner, and nothing may move under the finger (a shift there
      // could turn a tap into READY on a different ticket).
      className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto block max-w-3xl rounded-2xl bg-amber-400 px-5 py-4 text-left text-ink shadow-lg ring-1 ring-ink/10"
    >
      <span className="block text-xl font-extrabold">{K.soundBanner}</span>
      <span className="mt-0.5 block text-sm font-medium text-ink/80">{K.soundBannerHint}</span>
    </button>
  );
}
