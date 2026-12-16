import "server-only";
import { randomUUID } from "node:crypto";
import { inspectMp3, MAX_SOUND_BYTES } from "@/lib/mp3";
import type { StaffSession } from "@/lib/types";
import { db } from "./db";
import { supabaseAdmin } from "./db/supabase";
import { isDemoMode } from "./env";
import { HttpError } from "./http";
import { audit } from "./audit";

/**
 * The Boss's custom new-order sound. Stored like product images (Supabase
 * Storage, or public/uploads in demo mode) under a random server-chosen name;
 * only validated MP3 bytes are ever written. Setting key: notification_sound.
 */
export interface NotificationSound {
  url: string;
  path: string;
  name: string;
  bytes: number;
  duration_ms: number;
  uploaded_at: string;
  uploaded_by: string;
}

const KEY = "notification_sound";
const BUCKET = "notification-sounds";

export async function getSound(): Promise<NotificationSound | null> {
  const row = (await db().select("app_settings", { key: KEY }))[0];
  const v = row?.value as NotificationSound | null | undefined;
  return v && typeof v === "object" && typeof v.url === "string" ? v : null;
}

async function writeSetting(value: NotificationSound | null, actorId: string) {
  const d = db();
  const now = new Date().toISOString();
  const updated = await d.update("app_settings", { key: KEY }, { value, updated_at: now, updated_by: actorId });
  if (!updated.length) await d.insert("app_settings", { key: KEY, value, updated_at: now, updated_by: actorId });
}

async function deleteStored(path: string) {
  try {
    if (isDemoMode()) {
      if (!/^sounds\/[0-9a-f-]{36}\.mp3$/.test(path)) return; // only files we created
      const fs = await import("node:fs/promises");
      const p = await import("node:path");
      await fs.unlink(p.join(process.cwd(), "public", "uploads", path));
    } else {
      await supabaseAdmin().storage.from(BUCKET).remove([path]);
    }
  } catch {
    // an orphaned file is harmless; the setting no longer points to it
  }
}

const ERR: Record<"EMPTY" | "TOO_LARGE" | "NOT_MP3" | "TOO_LONG", [number, string, string]> = {
  EMPTY: [400, "The file is empty", "SOUND_EMPTY"],
  TOO_LARGE: [400, "The file is larger than 3 MB", "SOUND_TOO_LARGE"],
  NOT_MP3: [400, "Only MP3 audio files are accepted", "SOUND_NOT_MP3"],
  TOO_LONG: [400, "The sound is longer than 5 seconds", "SOUND_TOO_LONG"],
};

/**
 * Shared upload checks (restaurant default and personal sounds): .mp3 name and
 * type, ≤ 3 MB, real MPEG audio frames (not a renamed file), ≤ 5 seconds.
 */
export async function checkMp3Upload(file: File) {
  const name = (file.name || "sound.mp3").slice(0, 120);
  if (!/\.mp3$/i.test(name) || (file.type && !["audio/mpeg", "audio/mp3", "audio/mpeg3", "audio/x-mpeg-3"].includes(file.type)))
    throw new HttpError(...ERR.NOT_MP3);
  if (file.size > MAX_SOUND_BYTES) throw new HttpError(...ERR.TOO_LARGE);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = inspectMp3(bytes);
  if (!check.ok) throw new HttpError(...ERR[check.code]);
  return { bytes, durationSec: check.durationSec, name: name.replace(/[^\p{L}\p{N} ._()-]/gu, "_") };
}

export async function uploadSound(actor: StaffSession, file: File) {
  const { bytes, durationSec, name } = await checkMp3Upload(file);
  const check = { durationSec };

  const path = `sounds/${randomUUID()}.mp3`;
  let url: string;
  if (isDemoMode()) {
    const fs = await import("node:fs/promises");
    const p = await import("node:path");
    const dir = p.join(process.cwd(), "public", "uploads", "sounds");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(p.join(process.cwd(), "public", "uploads", path), bytes);
    url = `/uploads/${path}`;
  } else {
    const sb = supabaseAdmin();
    const { error } = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: "audio/mpeg", cacheControl: "31536000", upsert: false });
    if (error) throw new HttpError(500, error.message);
    url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  }
  const previous = await getSound();
  const sound: NotificationSound = {
    url,
    path,
    name,
    bytes: bytes.length,
    duration_ms: Math.round(check.durationSec * 1000),
    uploaded_at: new Date().toISOString(),
    uploaded_by: actor.id,
  };
  await writeSetting(sound, actor.id);
  if (previous) await deleteStored(previous.path);
  await audit(actor.id, actor.id, previous ? "SOUND_REPLACED" : "SOUND_UPLOADED", { name: sound.name, bytes: sound.bytes, duration_ms: sound.duration_ms });
  return sound;
}

export async function removeSound(actor: StaffSession) {
  const previous = await getSound();
  if (!previous) return null;
  await writeSetting(null, actor.id);
  await deleteStored(previous.path);
  await audit(actor.id, actor.id, "SOUND_REMOVED", { name: previous.name });
  return null;
}
