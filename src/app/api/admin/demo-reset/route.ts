import { requireStaff } from "@/lib/server/auth";
import { resetDemo } from "@/lib/server/db/demo";
import { isDemoMode } from "@/lib/server/env";
import { handle, HttpError } from "@/lib/server/http";

export async function POST() {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    if (!isDemoMode()) throw new HttpError(404, "Only available in demo mode");
    resetDemo();
    return { ok: true };
  });
}
