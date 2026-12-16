import { requireStaff } from "@/lib/server/auth";
import { getSound } from "@/lib/server/sound";
import { handle } from "@/lib/server/http";

/** Any signed-in employee: which new-order sound the stations should play. */
export async function GET() {
  return handle(async () => {
    await requireStaff();
    const s = await getSound();
    return { sound: s ? { url: s.url, duration_ms: s.duration_ms, name: s.name } : null };
  });
}
