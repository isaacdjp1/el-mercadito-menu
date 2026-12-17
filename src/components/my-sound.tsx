"use client";
import { useEffect, useRef, useState } from "react";
import type { MySoundView } from "@/lib/server/my-sound";
import { api } from "@/lib/client/hooks";
import { playAlert, previewUrl, setPrefs, unlockAudio, useSoundState } from "@/lib/client/sound";
import { useStaffLang } from "@/lib/client/use-lang";
import { Modal } from "./ui";
import { StaffPushToggle } from "./staff-push-toggle";

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_SECONDS = 5;

/** Reads the duration in the browser for a fast, clear rejection. The server re-checks everything. */
function browserDuration(url: string) {
  return new Promise<number | null>((resolve) => {
    const a = new Audio();
    a.preload = "metadata";
    a.onloadedmetadata = () => resolve(Number.isFinite(a.duration) ? a.duration : null);
    a.onerror = () => resolve(null);
    a.src = url;
  });
}

/**
 * "My notification sound": the signed-in employee's own MP3, volume and mute.
 * Saved to their account (works on any device they sign in to); never affects
 * anyone else. Personal sound → restaurant default → built-in chime.
 */
export function MySoundPanel({
  view,
  effectiveUrl,
  onClose,
  onSaved,
}: {
  view: MySoundView | null;
  effectiveUrl: string | null;
  onClose: () => void;
  onSaved: (v: MySoundView) => void;
}) {
  const { s } = useStaffLang();
  const M = s.mySound;
  const N = s.notify;
  const S = s.sound;
  const { volume, muted, lastAlert } = useSoundState();
  const [chosen, setChosen] = useState<{ file: File; url: string; seconds: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (chosen) URL.revokeObjectURL(chosen.url);
  }, [chosen]);

  const errText = (code?: string) =>
    code === "SOUND_TOO_LARGE" ? S.errSize : code === "SOUND_TOO_LONG" ? S.errDuration : code === "SOUND_NOT_MP3" ? S.errType : code === "SOUND_EMPTY" ? S.errRead : null;

  /** Volume / mute: applied at once on this screen, saved to the account shortly after. */
  const savePrefs = (patch: { volume_pct?: number; muted?: boolean }) => {
    setPrefs({ ...(patch.volume_pct !== undefined ? { volume: patch.volume_pct / 100 } : {}), ...(patch.muted !== undefined ? { muted: patch.muted } : {}) });
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        onSaved(await api<MySoundView>("/api/me/sound", { method: "PATCH", json: patch }));
      } catch (e) {
        setMsg({ ok: false, text: (e as Error).message });
      }
    }, patch.volume_pct !== undefined ? 400 : 0);
  };

  const pick = async (file: File | undefined) => {
    setMsg(null);
    if (chosen) URL.revokeObjectURL(chosen.url);
    setChosen(null);
    if (!file) return;
    if (!/\.mp3$/i.test(file.name) || (file.type && !/^audio\/(mpeg|mp3|mpeg3|x-mpeg-3)$/.test(file.type))) return setMsg({ ok: false, text: S.errType });
    if (file.size > MAX_BYTES) return setMsg({ ok: false, text: S.errSize });
    const url = URL.createObjectURL(file);
    const seconds = await browserDuration(url);
    if (seconds !== null && seconds > MAX_SECONDS + 0.03) {
      URL.revokeObjectURL(url);
      return setMsg({ ok: false, text: S.errDuration });
    }
    setChosen({ file, url, seconds });
  };

  const upload = async () => {
    if (!chosen) return;
    setBusy(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", chosen.file);
      const res = await fetch("/api/me/sound", { method: "POST", body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(j.error ?? S.errRead), { code: j.code });
      onSaved(j as MySoundView);
      setChosen(null);
      if (input.current) input.current.value = "";
      setMsg({ ok: true, text: M.saved });
    } catch (e) {
      setMsg({ ok: false, text: errText((e as Error & { code?: string }).code) ?? (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    setBusy(true);
    setMsg(null);
    try {
      onSaved(await api<MySoundView>("/api/me/sound", { method: "DELETE" }));
      setMsg({ ok: true, text: M.restored });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const currentLabel = view?.sound ? `${M.yours}: ${view.sound.name}` : view?.restaurant ? `${M.restaurant}: ${view.restaurant.name}` : M.chime;
  const pct = Math.round(volume * 100);

  return (
    <Modal open onClose={onClose} title={`🔔 ${M.title}`}>
      <div className="grid gap-4 p-4 text-ink sm:p-6" data-testid="my-sound-panel">
        <div className="rounded-2xl bg-paper p-4">
          <p className="text-xs font-semibold tracking-wide text-ink-4 uppercase">{M.current}</p>
          <p className="mt-0.5 font-semibold break-words" data-testid="my-sound-current" data-source={view?.sound ? "personal" : view?.restaurant ? "restaurant" : "chime"}>
            {currentLabel}
          </p>
          {view?.sound && <p className="text-xs text-ink-3">{S.seconds((view.sound.duration_ms / 1000).toFixed(1))} · {Math.max(1, Math.round(view.sound.bytes / 1024))} KB</p>}
          <div className="mt-3 grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
            <button data-testid="sound-test" className="btn-ghost min-h-11 justify-center text-sm" onClick={() => unlockAudio().then(() => playAlert("new", effectiveUrl, { force: true }))}>
              ▶ {N.test}
            </button>
            <button
              data-testid="sound-mute"
              aria-pressed={muted}
              className={`btn-ghost min-h-11 justify-center text-sm ${muted ? "bg-amber-100 text-amber-900" : ""}`}
              onClick={() => savePrefs({ muted: !muted })}
            >
              {muted ? `🔔 ${N.unmute}` : `🔕 ${N.mute}`}
            </button>
          </div>
        </div>

        {lastAlert && (
          <p className="rounded-xl bg-paper px-3.5 py-2.5 text-xs text-ink-3" data-testid="last-alert" data-source={lastAlert.source} data-fallback={lastAlert.fallback ?? ""}>
            <span className="font-semibold text-ink-2">{M.lastAlert}:</span>{" "}
            {{ custom: M.lastCustom, default: M.lastDefault, muted: M.lastMuted, blocked: M.lastBlocked }[lastAlert.source]}
            {lastAlert.fallback === "unavailable" && <span className="mt-0.5 block text-amber-800">{M.lastUnavailable}</span>}
          </p>
        )}

        <label className="block">
          <span className="flex items-center justify-between text-sm font-semibold">
            <span>{N.volume}</span>
            <span className="tabular-nums text-ink-3">{pct}%</span>
          </span>
          <input
            data-testid="sound-volume"
            type="range"
            min={0}
            max={100}
            step={5}
            value={pct}
            onChange={(e) => savePrefs({ volume_pct: Number(e.target.value) })}
            className="mt-2 h-8 w-full accent-[var(--color-leaf)]"
          />
        </label>

        <div className="rounded-2xl border border-line p-4">
          <input
            ref={input}
            type="file"
            accept="audio/mpeg,.mp3"
            className="sr-only"
            id="my-sound-file"
            data-testid="my-sound-file"
            onChange={(e) => pick(e.target.files?.[0])}
          />
          {!chosen ? (
            <label htmlFor="my-sound-file" className="btn-primary min-h-11 w-full cursor-pointer justify-center text-center" data-testid="my-sound-choose">
              ⬆ {view?.sound ? M.replace : M.choose}
            </label>
          ) : (
            <div className="grid gap-3" data-testid="my-sound-chosen">
              <div className="min-w-0">
                <p className="text-xs font-semibold tracking-wide text-ink-4 uppercase">{M.chosen}</p>
                <p className="font-semibold break-all">{chosen.file.name}</p>
                <p className="text-xs text-ink-3">
                  {chosen.seconds !== null ? `${S.seconds(chosen.seconds.toFixed(1))} · ` : ""}
                  {Math.max(1, Math.round(chosen.file.size / 1024))} KB
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
                <button className="btn-ghost min-h-11 justify-center text-sm" onClick={() => previewUrl(chosen.url).catch(() => setMsg({ ok: false, text: S.errRead }))} data-testid="my-sound-preview">
                  {M.preview}
                </button>
                <button className="btn-primary min-h-11 justify-center text-sm" disabled={busy} onClick={upload} data-testid="my-sound-save">
                  {busy ? M.saving : M.save}
                </button>
              </div>
              <button
                className="text-sm font-semibold text-ink-3 underline"
                onClick={() => {
                  URL.revokeObjectURL(chosen.url);
                  setChosen(null);
                  if (input.current) input.current.value = "";
                }}
              >
                {M.cancel}
              </button>
            </div>
          )}
          <p className="mt-3 text-xs text-ink-3">{M.limits}</p>
          <p className="mt-1.5 text-xs text-ink-3" data-testid="sound-background-note">{M.background}</p>
        </div>

        {view?.sound && (
          <button className="btn-ghost min-h-11 justify-center text-sm text-st-cancel" disabled={busy} onClick={restore} data-testid="my-sound-restore">
            ↺ {M.restore}
          </button>
        )}

        {msg && (
          <p role={msg.ok ? "status" : "alert"} data-testid={msg.ok ? "my-sound-ok" : "my-sound-error"} className={`rounded-xl p-3 text-sm ${msg.ok ? "bg-leaf-l text-leaf-dp" : "bg-st-cancel-bg text-st-cancel"}`}>
            {msg.text}
          </p>
        )}

        <StaffPushToggle />

        <div className="grid gap-1 text-xs text-ink-3">
          <p>{N.deviceOnly}</p>
          <p className="text-ink-4">{N.closedNote}</p>
        </div>
        <button className="btn-ghost min-h-11 justify-center sm:hidden" onClick={onClose}>
          {M.close}
        </button>
      </div>
    </Modal>
  );
}
