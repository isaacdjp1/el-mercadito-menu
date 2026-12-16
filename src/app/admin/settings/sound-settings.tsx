"use client";
import { useRef, useState } from "react";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { playAlert, unlockAudio } from "@/lib/client/sound";

interface Sound {
  url: string;
  name: string;
  bytes: number;
  duration_ms: number;
  uploaded_at: string;
}
const MAX_BYTES = 3 * 1024 * 1024;

/** Reads the duration in the browser for a fast, clear rejection. The server re-checks everything. */
function browserDuration(file: File) {
  return new Promise<number | null>((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (v: number | null) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    a.preload = "metadata";
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : null);
    a.onerror = () => done(null);
    a.src = url;
  });
}

export function SoundSettings({ initial }: { initial: Sound | null }) {
  const { s } = useStaffLang();
  const S = s.sound;
  const [sound, setSound] = useState<Sound | null>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const errText = (code?: string) =>
    code === "SOUND_TOO_LARGE" ? S.errSize : code === "SOUND_TOO_LONG" ? S.errDuration : code === "SOUND_NOT_MP3" ? S.errType : null;

  const upload = async (file: File) => {
    setMsg(null);
    if (!/\.mp3$/i.test(file.name) || (file.type && !/^audio\/(mpeg|mp3|mpeg3|x-mpeg-3)$/.test(file.type))) return setMsg({ ok: false, text: S.errType });
    if (file.size > MAX_BYTES) return setMsg({ ok: false, text: S.errSize });
    const dur = await browserDuration(file);
    if (dur !== null && dur > 5.03) return setMsg({ ok: false, text: S.errDuration });
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/admin/sound", { method: "POST", body: fd });
      const j = await res.json();
      if (!res.ok) throw Object.assign(new Error(j.error ?? S.errRead), { code: j.code });
      setSound(j.sound);
      setMsg({ ok: true, text: S.uploaded });
    } catch (e) {
      setMsg({ ok: false, text: errText((e as Error & { code?: string }).code) ?? (e as Error).message });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api("/api/admin/sound", { method: "DELETE" });
      setSound(null);
      setMsg({ ok: true, text: S.removed });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card p-6" data-testid="sound-settings">
      <h2 className="font-display text-2xl font-medium">{S.title}</h2>
      <p className="mt-1 text-sm text-ink-3">{S.help}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-paper p-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold tracking-wide text-ink-4 uppercase">{S.current}</p>
          <p className="truncate font-semibold" data-testid="sound-current">
            {sound ? `${S.custom}: ${sound.name}` : S.defaultSound}
          </p>
          {sound && (
            <p className="text-xs text-ink-3">
              {S.seconds((sound.duration_ms / 1000).toFixed(1))} · {(sound.bytes / 1024).toFixed(0)} KB
            </p>
          )}
        </div>
        <button type="button" className="btn-ghost" onClick={() => unlockAudio().then(() => playAlert("new", sound?.url ?? null, { force: true }))}>
          {S.preview}
        </button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <label className={`btn-leaf cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
          {busy ? S.uploading : sound ? S.replace : S.upload}
          <input
            ref={input}
            data-testid="sound-file"
            type="file"
            accept=".mp3,audio/mpeg"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f);
            }}
          />
        </label>
        {sound && (
          <button type="button" className="btn-ghost" disabled={busy} onClick={remove}>
            {S.remove}
          </button>
        )}
      </div>
      {msg && (
        <p role="status" className={`mt-3 rounded-xl p-3 text-sm ${msg.ok ? "bg-leaf-l text-leaf" : "bg-st-cancel-bg text-st-cancel"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
