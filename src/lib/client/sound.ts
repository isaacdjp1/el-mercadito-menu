"use client";
import { useSyncExternalStore } from "react";

/**
 * New-order sounds in the browser.
 *
 * What actually happens (documented in the README too):
 * - Sounds play while a staff screen is open, including in a background tab
 *   or behind other windows. Nothing can play when the browser/app is fully
 *   closed or the device is asleep: there is no push/background audio.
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
  ctx ??= new AudioContext();
  return ctx;
}

/** Call from a user gesture (tap). Safe to call repeatedly. */
export async function unlockAudio() {
  const c = audioCtx();
  try {
    if (c && c.state !== "running") await c.resume();
  } catch {}
  const ok = c?.state === "running";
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

let current: HTMLAudioElement | null = null;
/** Plays any MP3 URL (e.g. a file chosen for preview) at the employee's volume. */
export async function previewUrl(url: string) {
  await unlockAudio();
  return playUrl(url, getPrefs().volume);
}
async function playUrl(url: string, volume: number) {
  current?.pause();
  const a = new Audio(url);
  a.volume = volume;
  current = a;
  await a.play();
  return true;
}

/**
 * Plays the sound for an event. Returns false when the browser blocked it
 * (not yet unlocked) so the screen can ask for a tap.
 */
export async function playAlert(kind: "new" | "update", customUrl: string | null, opts: { force?: boolean } = {}) {
  const { volume, muted } = getPrefs();
  if (muted && !opts.force) return true;
  if (kind === "update") return updateTone(volume);
  if (customUrl) {
    try {
      return await playUrl(customUrl, volume);
    } catch {
      // custom file missing or blocked: fall back to the default chime
    }
  }
  return chime(volume);
}

/** Device sound state for the UI. */
export function useSoundState() {
  const prefs = useSyncExternalStore(subscribe, getPrefs, () => DEFAULT_PREFS);
  const ready = useSyncExternalStore(subscribe, isUnlocked, () => false);
  return { ...prefs, unlocked: ready };
}
