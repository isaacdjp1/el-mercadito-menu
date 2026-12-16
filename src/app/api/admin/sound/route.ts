import { requireStaff } from "@/lib/server/auth";
import { getSound, removeSound, uploadSound } from "@/lib/server/sound";
import { handle, HttpError } from "@/lib/server/http";
import { MAX_SOUND_BYTES } from "@/lib/mp3";

export async function GET() {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { sound: await getSound() };
  });
}

/** Boss only: upload or replace the new-order sound (MP3, ≤ 3 MB, ≤ 5 s; checked server-side). */
export async function POST(req: Request) {
  return handle(async () => {
    const actor = await requireStaff(["ADMIN"]);
    // Reject oversized bodies before buffering them (multipart adds a little overhead).
    if (Number(req.headers.get("content-length") ?? 0) > MAX_SOUND_BYTES + 64 * 1024)
      throw new HttpError(400, "The file is larger than 3 MB", "SOUND_TOO_LARGE");
    const file = (await req.formData()).get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No file", "SOUND_EMPTY");
    return { sound: await uploadSound(actor, file) };
  });
}

/** Boss only: remove the custom sound; stations go back to the default chime. */
export async function DELETE() {
  return handle(async () => {
    const actor = await requireStaff(["ADMIN"]);
    return { sound: await removeSound(actor) };
  });
}
