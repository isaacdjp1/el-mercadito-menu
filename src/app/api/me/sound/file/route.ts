import { requireStaff } from "@/lib/server/auth";
import { readMySoundFile } from "@/lib/server/my-sound";
import { handle, HttpError } from "@/lib/server/http";

/** Streams the signed-in employee's own MP3 (private storage). Never anyone else's. */
export async function GET() {
  try {
    const staff = await requireStaff();
    const bytes = await readMySoundFile(staff);
    if (!bytes) throw new HttpError(404, "No personal sound", "NO_SOUND");
    return new Response(bytes as BodyInit, {
      headers: {
        "content-type": "audio/mpeg",
        "content-length": String(bytes.length),
        // Personal and private: never in shared caches.
        "cache-control": "private, max-age=300",
        "x-content-type-options": "nosniff",
        "content-disposition": "inline",
      },
    });
  } catch (e) {
    return handle(async () => {
      throw e;
    });
  }
}
