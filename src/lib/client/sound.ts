"use client";
import { useSyncExternalStore } from "react";

/**
 * New-order sounds in the browser.
 *
 * What actually happens (documented in the README too):
 * - Sounds (the employee's MP3 included) play while a staff screen is open,
 *   including in a background tab or behind other windows on a computer.
 *   When the app is closed, in the background on a phone, or the phone is
 *   locked, only a push notification can arrive, and the browser / operating
 *   system plays ITS OWN notification sound: the Web Push standard has no way
 *   to choose a custom sound (Chrome, Safari and iOS all ignore one).
 * - Browsers block audio until the person interacts with the page once. Any
 *   tap on the screen unlocks it; until then the board shows a clear
 *   "Turn on order sounds" button.
 * - Volume, mute and the personal MP3 belong to the signed-in employee and are
 *   saved on the server (/api/me/sound), so they follow them to every device.
 *   localStorage only caches them per employee for an instant start.
 */

let PREFS_KEY = "em_sound_prefs";
/** Cache volume / mute under the signed-in employee (two people on one tablet never share them). */
export function setSoundOwner(staffId: string) {
  const key = `em_sound_prefs:${staffId}`;
  if (key === PREFS_KEY) return;
  PREFS_KEY = key;
  prefsRaw = null;
  prefsCache = null;
  notify();
}
export interface SoundPrefs {
  volume: number; // 0..1
  muted: boolean;
}
const DEFAULT_PREFS: SoundPrefs = { volume: 0.8, muted: false };

let prefsCache: SoundPrefs | null = null;
let prefsRaw: string | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};


export function getPrefs(): SoundPrefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  const raw = localStorage.getItem(PREFS_KEY);
  if (raw === prefsRaw && prefsCache) return prefsCache;
  prefsRaw = raw;
  try {
    const v = JSON.parse(raw ?? "null");
    prefsCache = {
      volume: typeof v?.volume === "number" ? Math.min(1, Math.max(0, v.volume)) : DEFAULT_PREFS.volume,
      muted: !!v?.muted,
    };
  } catch {
    prefsCache = DEFAULT_PREFS;
  }
  return prefsCache;
}
export function setPrefs(p: Partial<SoundPrefs>) {
  localStorage.setItem(PREFS_KEY, JSON.stringify({ ...getPrefs(), ...p }));
  notify();
}

let ctx: AudioContext | null = null;
let unlocked = false;
const isUnlocked = () => unlocked;

function audioCtx() {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    // iOS 17+: let alerts play even with the ring/silent switch on, like a media app.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) {
      try {
        session.type = "playback";
      } catch {}
    }
    ctx = new AudioContext();
  }
  return ctx;
}

/** Call from a user gesture (tap). Safe to call repeatedly. */
export async function unlockAudio() {
  const c = audioCtx();
  try {
    if (c && c.state !== "running") await c.resume();
  } catch {}
  const ok = c?.state === "running";
  if (ok && c && !unlocked) {
    // Older iOS also needs one sound started inside the tap: a silent sample.
    try {
      const src = c.createBufferSource();
      src.buffer = c.createBuffer(1, 1, 22050);
      src.connect(c.destination);
      src.start();
    } catch {}
  }
  if (ok !== unlocked) {
    unlocked = ok;
    notify();
  }
  return ok;
}

/** Two-note chime: the default new-order sound. */
function chime(volume: number) {
  const c = audioCtx();
  if (!c || c.state !== "running") return false;
  const t0 = c.currentTime;
  const peak = Math.max(0.0002, 0.45 * volume);
  [880, 1318.5].forEach((f, i) => {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = "sine";
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + i * 0.18);
    g.gain.exponentialRampToValueAtTime(peak, t0 + i * 0.18 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.18 + 0.5);
    o.connect(g).connect(c.destination);
    o.start(t0 + i * 0.18);
    o.stop(t0 + i * 0.18 + 0.55);
  });
  return true;
}

/** One soft low tone: an existing order changed (never the new-order sound). */
function updateTone(volume: number) {
  const c = audioCtx();
  if (!c || c.state !== "running") return false;
  const t0 = c.currentTime;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "triangle";
  o.frequency.value = 523.25;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.22 * volume), t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
  o.connect(g).connect(c.destination);
  o.start(t0);
  o.stop(t0 + 0.4);
  return true;
}

/**
 * Custom MP3s are decoded once and played through the Web Audio context that
 * the employee's first tap unlocked. A plain `new Audio(url).play()` is NOT
 * enough: iPhone/iPad Safari (and installed Home Screen apps) only let a media
 * element start inside a tap, so when an order arrived later the play was
 * refused and the board fell back to the default chime, although the "Test"
 * button (a tap) played the custom file fine. Web Audio, once unlocked, can
 * play at any time, and its gain node also makes the volume work on iOS, where
 * an audio element's volume is fixed.
 */
const buffers = new Map<string, Promise<AudioBuffer>>();
/** Fetches and decodes an MP3 (cached per URL). Rejects if it is missing or not audio. */
export function loadSound(url: string) {
  let p = buffers.get(url);
  if (!p) {
    p = (async () => {
      const c = audioCtx();
      if (!c) throw new Error("No audio");
      const res = await fetch(url, { credentials: "same-origin" });
      if (!res.ok) throw new Error(`Sound file unavailable (${res.status})`);
      return await c.decodeAudioData(await res.arrayBuffer());
    })();
    buffers.set(url, p);
    p.catch(() => buffers.delete(url)); // try again next time (e.g. after a network blip)
  }
  return p;
}

let current: { stop: () => void } | null = null;
function playBuffer(buffer: AudioBuffer, volume: number) {
  const c = audioCtx();
  if (!c || c.state !== "running") return false;
  current?.stop();
  const src = c.createBufferSource();
  const g = c.createGain();
  src.buffer = buffer;
  g.gain.value = volume;
  src.connect(g).connect(c.destination);
  src.start();
  current = { stop: () => { try { src.stop(); } catch {} } };
  return true;
}

/** What the last alert actually played, for the sound panel and tests. */
export interface AlertPlayback {
  kind: "new" | "update";
  source: "custom" | "default" | "muted" | "blocked";
  url: string | null;
  /** Volume it played at (0..1). */
  volume?: number;
  /** Why the default chime played although a custom sound was set. */
  fallback?: "unavailable" | "blocked";
  at: number;
}
let last: AlertPlayback | null = null;
export const lastPlayback = () => last;
function record(p: Omit<AlertPlayback, "at">) {
  last = { ...p, at: Date.now() };
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<AlertPlayback>("em-alert-sound", { detail: last }));
  notify();
}

/** Plays any MP3 URL (e.g. a file chosen for preview) at the employee's volume. */
export async function previewUrl(url: string) {
  await unlockAudio();
  const buffer = await loadSound(url);
  if (!playBuffer(buffer, getPrefs().volume)) throw new Error("Audio is blocked");
  return true;
}

/**
 * Plays the sound for an event. Returns false when the browser blocked it
 * (not yet unlocked) so the screen can ask for a tap.
 */
export async function playAlert(kind: "new" | "update", customUrl: string | null, opts: { force?: boolean } = {}) {
  const { volume, muted } = getPrefs();
  if (muted && !opts.force) {
    record({ kind, source: "muted", url: null });
    return true;
  }
  const c = audioCtx();
  // iOS suspends audio while the screen is off; try to resume (works once unlocked).
  if (c && c.state !== "running" && unlocked) await c.resume().catch(() => {});
  if (kind === "update") {
    const ok = updateTone(volume);
    record({ kind, source: ok ? "default" : "blocked", url: null });
    return ok;
  }
  let fallback: AlertPlayback["fallback"];
  if (customUrl) {
    try {
      const buffer = await loadSound(customUrl);
      if (playBuffer(buffer, volume)) {
        record({ kind, source: "custom", url: customUrl, volume });
        return true;
      }
      fallback = "blocked";
    } catch {
      fallback = "unavailable"; // missing, deleted or not decodable: the default chime instead
    }
  }
  const ok = chime(volume);
  record({ kind, source: ok ? "default" : "blocked", url: null, volume, fallback });
  return ok;
}

/** Device sound state for the UI. */
export function useSoundState() {
  const prefs = useSyncExternalStore(subscribe, getPrefs, () => DEFAULT_PREFS);
  const ready = useSyncExternalStore(subscribe, isUnlocked, () => false);
  const lastAlert = useSyncExternalStore(subscribe, lastPlayback, () => null);
  return { ...prefs, unlocked: ready, lastAlert };
}
