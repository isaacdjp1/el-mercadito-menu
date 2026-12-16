import { vapidPublicKey } from "@/lib/server/push";
import { handle } from "@/lib/server/http";

/** The VAPID public key browsers subscribe with (public by design). */
export async function GET() {
  return handle(async () => ({ publicKey: await vapidPublicKey() }));
}
