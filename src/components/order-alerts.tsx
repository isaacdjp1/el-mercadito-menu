"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeConfig } from "@/lib/server/env";
import type { Station, TicketView } from "@/lib/types";
import { diffTickets, type NotifyEvent, type SeenMap } from "@/lib/notify-diff";
import { api, useLive } from "@/lib/client/hooks";
import { playAlert, setPrefs, unlockAudio, useSoundState } from "@/lib/client/sound";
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

  const loadSound = useCallback(async () => {
    try {
      const r = await api<{ sound: { url: string } | null }>("/api/sound");
      soundUrlRef.current = r.sound?.url ?? null;
      setSoundUrl(soundUrlRef.current);
    } catch {}
  }, []);
  useEffect(() => {
    loadSound();
  }, [loadSound]);
  // The Boss replacing the sound reaches open screens without a reload.
  useLive(realtime, ["app_settings"], loadSound, { pollMs: 300_000 });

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

  return { process, markOwn, toasts, dismiss, fresh, blocked, soundUrl };
}

/** Header control: turn on sounds, per-device volume / mute, test. */
export function SoundControl({ soundUrl, blocked }: { soundUrl: string | null; blocked: boolean }) {
  const { s } = useStaffLang();
  const N = s.notify;
  const { volume, muted, unlocked } = useSoundState();
  const [open, setOpen] = useState(false);
  const needsTap = !muted && (!unlocked || blocked);

  if (needsTap)
    return (
      <button
        data-testid="sound-enable"
        onClick={async () => {
          if (await unlockAudio()) await playAlert("new", soundUrl, { force: true });
        }}
        className="animate-pulse rounded-full bg-amber-400 px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-ink"
        title={N.enableHint}
      >
        {N.enable}
      </button>
    );

  return (
    <div className="relative">
      <button
        data-testid="sound-menu"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={`rounded-full px-3.5 py-2 text-sm font-semibold whitespace-nowrap ${muted ? "bg-snow/10 text-snow/70" : "bg-leaf text-white"}`}
      >
        {muted ? `🔕 ${N.muted}` : `🔔 ${N.on}`}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-72 rounded-2xl bg-white p-4 text-ink shadow-2xl ring-1 ring-line">
          <p className="text-sm font-semibold">{N.settings}</p>
          <label className="mt-3 block text-xs font-semibold text-ink-3">
            {N.volume} · {Math.round(volume * 100)}%
            <input
              data-testid="sound-volume"
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(volume * 100)}
              onChange={(e) => setPrefs({ volume: Number(e.target.value) / 100 })}
              className="mt-1 w-full accent-[var(--color-leaf)]"
            />
          </label>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button data-testid="sound-test" className="btn-ghost justify-center text-sm" onClick={() => unlockAudio().then(() => playAlert("new", soundUrl, { force: true }))}>
              ▶ {N.test}
            </button>
            <button data-testid="sound-mute" className="btn-ghost justify-center text-sm" onClick={() => setPrefs({ muted: !muted })}>
              {muted ? N.unmute : N.mute}
            </button>
          </div>
          <p className="mt-3 text-xs text-ink-3">{N.deviceOnly}</p>
          <p className="mt-1 text-xs text-ink-4">{N.closedNote}</p>
        </div>
      )}
    </div>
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
