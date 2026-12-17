"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeConfig } from "@/lib/server/env";
import type { Station, TicketView } from "@/lib/types";
import { diffTickets, type NotifyEvent, type SeenMap } from "@/lib/notify-diff";
import { api, useLive } from "@/lib/client/hooks";
import { getPrefs, loadSound as decodeSound, playAlert, setPrefs, setSoundOwner, unlockAudio, useSoundState } from "@/lib/client/sound";
import type { MySoundView } from "@/lib/server/my-sound";
import { MySoundPanel } from "./my-sound";
import { useStaffLang } from "@/lib/client/use-lang";

export interface AlertToast extends NotifyEvent {
  key: string;
}

const seenKey = (station: Station, staffId: string) => `em_seen:${station}:${staffId}`;
function readSeen(key: string): SeenMap | null {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    return v && typeof v === "object" ? (v as SeenMap) : null;
  } catch {
    return null;
  }
}

/**
 * New-order and order-update alerts for a station board. Feed it every
 * refresh of the board (realtime event, SSE or polling, it doesn't matter):
 * each ticket rings at most once per device, ever.
 */
export function useOrderAlerts(station: Station, staffId: string, realtime: RealtimeConfig) {
  const [toasts, setToasts] = useState<AlertToast[]>([]);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [blocked, setBlocked] = useState(false);
  const [soundUrl, setSoundUrl] = useState<string | null>(null);
  const soundUrlRef = useRef<string | null>(null);
  const previousIds = useRef<string[] | null>(null);
  const own = useRef(new Map<string, number>());
  const titleBase = useRef<string | null>(null);

  const [mySound, setMySound] = useState<MySoundView | null>(null);
  /** Personal sound → restaurant default → built-in chime; volume/mute from the account. */
  const applyMySound = useCallback((v: MySoundView) => {
    setMySound(v);
    soundUrlRef.current = v.sound?.url ?? v.restaurant?.url ?? null;
    setSoundUrl(soundUrlRef.current);
    // Decode it now, so the first order plays it at once (and a broken file is known early).
    if (soundUrlRef.current) decodeSound(soundUrlRef.current).catch(() => {});
    const local = getPrefs();
    const volume = v.volume_pct / 100;
    if (local.volume !== volume || local.muted !== v.muted) setPrefs({ volume, muted: v.muted });
  }, []);
  const loadSound = useCallback(async () => {
    try {
      applyMySound(await api<MySoundView>("/api/me/sound"));
    } catch {}
  }, [applyMySound]);
  useEffect(() => {
    setSoundOwner(staffId);
    // Loads from the server; state is only set once the response arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSound();
  }, [loadSound, staffId]);
  // The Boss replacing the restaurant default reaches open screens without a reload;
  // the employee's own changes on another device arrive when this screen comes back into view.
  useLive(realtime, ["app_settings"], loadSound, { pollMs: 300_000 });
  useEffect(() => {
    const onVis = () => !document.hidden && loadSound();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [loadSound]);

  // Any tap anywhere on the board unlocks audio for the session.
  useEffect(() => {
    const onTap = () => {
      unlockAudio().then((ok) => ok && setBlocked(false));
    };
    window.addEventListener("pointerdown", onTap);
    window.addEventListener("keydown", onTap);
    return () => {
      window.removeEventListener("pointerdown", onTap);
      window.removeEventListener("keydown", onTap);
    };
  }, []);

  // Restore the tab title once the employee looks at the screen again.
  useEffect(() => {
    const onVis = () => {
      if (!document.hidden && titleBase.current) {
        document.title = titleBase.current;
        titleBase.current = null;
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const markOwn = useCallback((ticketId: string) => {
    own.current.set(ticketId, Date.now());
  }, []);

  const process = useCallback(
    (tickets: TicketView[]) => {
      const key = seenKey(station, staffId);
      const now = Date.now();
      for (const [id, at] of own.current) if (now - at > 10_000) own.current.delete(id);
      // Re-read right before diffing: another tab on this device may already have announced a ticket.
      const { events, seen } = diffTickets({
        seen: readSeen(key),
        tickets,
        previousIds: previousIds.current,
        me: staffId,
        ownActions: new Set(own.current.keys()),
        now,
      });
      try {
        localStorage.setItem(key, JSON.stringify(seen));
      } catch {}
      previousIds.current = tickets.map((t) => t.id);
      if (!events.length) return;

      const newOnes = events.filter((e) => e.kind === "new");
      // One sound per refresh, however many orders arrived together.
      playAlert(newOnes.length ? "new" : "update", soundUrlRef.current).then((played) => setBlocked(!played));
      setToasts((list) => [...list, ...events.map((e) => ({ ...e, key: `${e.ticketId}:${e.kind}:${e.reason ?? ""}:${now}` }))].slice(-4));
      if (newOnes.length) {
        const ids = newOnes.map((e) => e.ticketId);
        setFresh((f) => new Set([...f, ...ids]));
        setTimeout(() => setFresh((f) => new Set([...f].filter((x) => !ids.includes(x)))), 12_000);
      }
      if (document.hidden) {
        titleBase.current ??= document.title;
        document.title = `(${newOnes.length || events.length}) ● ${titleBase.current}`;
      }
    },
    [station, staffId],
  );

  const dismiss = useCallback((key: string) => setToasts((l) => l.filter((t) => t.key !== key)), []);
  useEffect(() => {
    if (!toasts.length) return;
    const id = setTimeout(() => setToasts((l) => l.slice(1)), 9000);
    return () => clearTimeout(id);
  }, [toasts]);

  return { process, markOwn, toasts, dismiss, fresh, blocked, soundUrl, mySound, applyMySound };
}

/**
 * Header control: one tap turns sounds on (browsers require it); afterwards it
 * opens "My notification sound". `compact` = icon-sized for phones.
 */
export function SoundControl({
  soundUrl,
  blocked,
  mySound,
  onSaved,
  compact,
}: {
  soundUrl: string | null;
  blocked: boolean;
  mySound: MySoundView | null;
  onSaved: (v: MySoundView) => void;
  compact?: boolean;
}) {
  const { s } = useStaffLang();
  const N = s.notify;
  const { muted, unlocked } = useSoundState();
  const [open, setOpen] = useState(false);
  const needsTap = !muted && (!unlocked || blocked);

  return (
    <>
      {needsTap ? (
        <button
          data-testid="sound-enable"
          onClick={async () => {
            if (await unlockAudio()) await playAlert("new", soundUrl, { force: true });
          }}
          className={`min-h-10 animate-pulse rounded-full bg-amber-400 py-2 text-sm font-semibold whitespace-nowrap text-ink ${compact ? "min-w-10 px-3" : "px-3.5"}`}
          title={N.enableHint}
          aria-label={N.enable.replace(/^🔔\s*/, "")}
        >
          {compact ? (
            <>
              🔔<span className="hidden min-[400px]:inline"> {N.enableShort.replace(/^🔔\s*/, "")}</span>
            </>
          ) : (
            N.enable
          )}
        </button>
      ) : (
        <button
          data-testid="sound-menu"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-label={s.mySound.title}
          title={s.mySound.title}
          className={`min-h-10 min-w-10 rounded-full py-2 text-sm font-semibold whitespace-nowrap ${compact ? "px-3" : "px-3.5"} ${muted ? "bg-snow/10 text-snow/70" : "bg-leaf text-white"}`}
        >
          {muted ? "🔕" : "🔔"}
          {!compact && <span className="ml-1">{muted ? N.muted : N.on}</span>}
        </button>
      )}
      {open && <MySoundPanel view={mySound} effectiveUrl={soundUrl} onClose={() => setOpen(false)} onSaved={onSaved} />}
    </>
  );
}

/** Visible alerts: new orders stand out; updates are quieter. */
export function AlertToasts({ toasts, dismiss }: { toasts: AlertToast[]; dismiss: (k: string) => void }) {
  const { s } = useStaffLang();
  const N = s.notify;
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 grid w-[min(92vw,22rem)] gap-2" aria-live="assertive">
      {toasts.map((t) => (
        <div
          key={t.key}
          data-testid={t.kind === "new" ? "toast-new" : "toast-update"}
          className={`animate-sheet pointer-events-auto flex items-start gap-3 rounded-2xl px-4 py-3 shadow-2xl ${
            t.kind === "new" ? "bg-st-new text-white ring-4 ring-st-new/25" : "bg-white text-ink ring-1 ring-line"
          }`}
        >
          <span className="text-2xl leading-none">{t.kind === "new" ? "🔔" : "✎"}</span>
          <div className="min-w-0 flex-1">
            <p className={`text-xs font-semibold tracking-wide uppercase ${t.kind === "new" ? "text-white/80" : "text-ink-4"}`}>
              {t.kind === "new" ? N.newTitle : N.updatedTitle}
            </p>
            <p className="text-lg font-semibold">
              {t.kind === "new" ? N.newTicket(t.orderNumber) : N.updatedTicket(t.orderNumber)}
              {t.reason && <span className="block text-sm font-normal text-ink-3">{N.reasons[t.reason]}</span>}
            </p>
          </div>
          <button onClick={() => dismiss(t.key)} className={`text-sm ${t.kind === "new" ? "text-white/80" : "text-ink-4"}`} aria-label={N.dismiss}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
