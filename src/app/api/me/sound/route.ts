import { requireStaff } from "@/lib/server/auth";
import { getMySound, prefsSchema, removeMySound, setMySoundPrefs, uploadMySound } from "@/lib/server/my-sound";
import { handle, HttpError } from "@/lib/server/http";
import { MAX_SOUND_BYTES } from "@/lib/mp3";

/**
 * The signed-in employee's own notification sound, volume and mute.
 * There is deliberately no employee id anywhere: nobody can read or change
 * another employee's settings (not even the Boss, who sets the restaurant default).
 */

function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  let ok = false;
  try {
    ok = !!host && new URL(origin).host === host;
  } catch {}
  if (!ok) throw new HttpError(403, "Cross-site request refused", "BAD_ORIGIN");
}

export async function GET() {
  return handle(async () => getMySound(await requireStaff()));
}

/** Upload or replace: MP3 only, ≤ 3 MB, ≤ 5 s (checked from the file's own audio frames). */
export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff();
    sameOrigin(req);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_SOUND_BYTES + 64 * 1024)
      throw new HttpError(400, "The file is larger than 3 MB", "SOUND_TOO_LARGE");
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No file", "SOUND_EMPTY");
    return uploadMySound(staff, file);
  });
}

/** Volume (0–100) and mute. */
export async function PATCH(req: Request) {
  return handle(async () => {
    const staff = await requireStaff();
    sameOrigin(req);
    return setMySoundPrefs(staff, prefsSchema.parse(await req.json()));
  });
}

/** Restore the default sound. */
export async function DELETE(req: Request) {
  return handle(async () => {
    const staff = await requireStaff();
    sameOrigin(req);
    return removeMySound(staff);
  });
}
