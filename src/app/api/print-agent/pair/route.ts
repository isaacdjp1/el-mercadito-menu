import { handle } from "@/lib/server/http";
import { pairDevice, pairSchema } from "@/lib/server/printing";

/** Kitchen Print Agent: trades a short-lived pairing code for a device token (once). */
export async function POST(req: Request) {
  return handle(async () => {
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
    return pairDevice(pairSchema.parse(await req.json()), ip);
  });
}
