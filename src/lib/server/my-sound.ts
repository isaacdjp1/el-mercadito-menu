import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { EmployeeSoundSettings, StaffSession } from "@/lib/types";
import { db } from "./db";
import { supabaseAdmin } from "./db/supabase";
import { isDemoMode } from "./env";
import { HttpError } from "./http";
import { audit } from "./audit";
import { checkMp3Upload, getSound } from "./sound";

/**
 * Personal notification sound: each employee (Barista, Kitchen or Boss) has
 * their own MP3, volume and mute, kept on the server so it follows them to
 * any device and survives sign-out. Every function works on the SIGNED-IN
 * employee only; there is no way to address another employee's settings.
 *
 * Files are private: Supabase bucket `staff-sounds` (not public), or
 * `.data/staff-sounds` in demo mode (outside `public/`). They are served only
 * through GET /api/me/sound/file to their owner.
 *
 * Which sound plays: personal sound → restaurant default (Boss) → built-in chime.
 */

const BUCKET = "staff-sounds";
const DEFAULTS = { volume_pct: 80, muted: false };

export interface MySoundView {
  sound: { name: string; bytes: number; duration_ms: number; url: string; updated_at: string } | null;
  volume_pct: number;
  muted: boolean;
  restaurant: { name: string; url: string } | null;
}

async function row(staffId: string) {
  return ((await db().select("employee_sound_settings", { employee_id: staffId }))[0] ?? null) as EmployeeSoundSettings | null;
}

/** Update the employee's row, creating it on first use. */
async function save(staffId: string, patch: Partial<EmployeeSoundSettings>) {
  const d = db();
  const now = new Date().toISOString();
  const updated = await d.update("employee_sound_settings", { employee_id: staffId }, { ...patch, updated_at: now });
  if (updated.length) return updated[0] as EmployeeSoundSettings;
  try {
    await d.insert("employee_sound_settings", {
      employee_id: staffId,
      sound_path: null,
      sound_name: null,
      sound_bytes: null,
      sound_duration_ms: null,
      ...DEFAULTS,
      ...patch,
      updated_at: now,
    });
  } catch {
    // created at the same moment by another request (primary key): update it
    await d.update("employee_sound_settings", { employee_id: staffId }, { ...patch, updated_at: now });
  }
  return (await row(staffId))!;
}

const fileUrl = (r: EmployeeSoundSettings) => `/api/me/sound/file?v=${encodeURIComponent(r.sound_path!.split("/").pop()!.replace(/\.mp3$/, ""))}`;

export async function getMySound(staff: StaffSession): Promise<MySoundView> {
  const [r, restaurant] = await Promise.all([row(staff.id), getSound()]);
  return {
    sound:
      r?.sound_path && r.sound_name
        ? { name: r.sound_name, bytes: r.sound_bytes ?? 0, duration_ms: r.sound_duration_ms ?? 0, url: fileUrl(r), updated_at: r.updated_at }
        : null,
    volume_pct: r?.volume_pct ?? DEFAULTS.volume_pct,
    muted: r?.muted ?? DEFAULTS.muted,
    restaurant: restaurant ? { name: restaurant.name, url: restaurant.url } : null,
  };
}

// ───────────────────────────── Files (private) ──────────────────────────────

const demoDir = async () => (await import("node:path")).join(process.cwd(), ".data", "staff-sounds");
const validPath = (staffId: string, path: string) => new RegExp(`^staff/${staffId}/[0-9a-f-]{36}\\.mp3$`).test(path);

async function store(path: string, bytes: Uint8Array) {
  if (isDemoMode()) {
    const fs = await import("node:fs/promises");
    const p = await import("node:path");
    const full = p.join(await demoDir(), path.replace(/^staff\//, ""));
    await fs.mkdir(p.dirname(full), { recursive: true });
    await fs.writeFile(full, bytes, { mode: 0o600 });
    return;
  }
  const { error } = await supabaseAdmin().storage.from(BUCKET).upload(path, bytes, { contentType: "audio/mpeg", upsert: false });
  if (error) throw new HttpError(500, error.message);
}

async function drop(staffId: string, path: string | null | undefined) {
  if (!path || !validPath(staffId, path)) return; // only files we created for this employee
  try {
    if (isDemoMode()) {
      const fs = await import("node:fs/promises");
      const p = await import("node:path");
      await fs.unlink(p.join(await demoDir(), path.replace(/^staff\//, "")));
    } else {
      await supabaseAdmin().storage.from(BUCKET).remove([path]);
    }
  } catch {
    // an orphaned private file is harmless; nothing points to it any more
  }
}

/** The signed-in employee's own MP3, or null. */
export async function readMySoundFile(staff: StaffSession) {
  const r = await row(staff.id);
  if (!r?.sound_path || !validPath(staff.id, r.sound_path)) return null;
  try {
    if (isDemoMode()) {
      const fs = await import("node:fs/promises");
      const p = await import("node:path");
      return new Uint8Array(await fs.readFile(p.join(await demoDir(), r.sound_path.replace(/^staff\//, ""))));
    }
    const { data, error } = await supabaseAdmin().storage.from(BUCKET).download(r.sound_path);
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  } catch {
    return null;
  }
}

// ───────────────────────────── Changes ──────────────────────────────────────

export async function uploadMySound(staff: StaffSession, file: File) {
  const { bytes, durationSec, name } = await checkMp3Upload(file);
  const previous = await row(staff.id);
  const path = `staff/${staff.id}/${randomUUID()}.mp3`;
  await store(path, bytes);
  await save(staff.id, { sound_path: path, sound_name: name, sound_bytes: bytes.length, sound_duration_ms: Math.max(1, Math.round(durationSec * 1000)) });
  if (previous?.sound_path) await drop(staff.id, previous.sound_path);
  await audit(staff.id, staff.id, previous?.sound_path ? "MY_SOUND_REPLACED" : "MY_SOUND_UPLOADED", { name, bytes: bytes.length, duration_ms: Math.round(durationSec * 1000) });
  return getMySound(staff);
}

/** Back to the restaurant default (or the built-in chime). */
export async function removeMySound(staff: StaffSession) {
  const previous = await row(staff.id);
  if (previous?.sound_path) {
    await save(staff.id, { sound_path: null, sound_name: null, sound_bytes: null, sound_duration_ms: null });
    await drop(staff.id, previous.sound_path);
    await audit(staff.id, staff.id, "MY_SOUND_REMOVED", { name: previous.sound_name });
  }
  return getMySound(staff);
}

export const prefsSchema = z
  .object({ volume_pct: z.number().int().min(0).max(100).optional(), muted: z.boolean().optional() })
  .strict()
  .refine((v) => v.volume_pct !== undefined || v.muted !== undefined, "Nothing to change");

export async function setMySoundPrefs(staff: StaffSession, body: z.infer<typeof prefsSchema>) {
  await save(staff.id, body);
  return getMySound(staff);
}
