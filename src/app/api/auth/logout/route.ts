import { logout } from "@/lib/server/auth";
import { handle } from "@/lib/server/http";

/**
 * Signing out does NOT clock the employee out: a shared tablet can change hands
 * mid-shift. Clocking out is its own action (/api/time). A forgotten clock-out
 * shows up for the Boss as "needs review" after 16 hours.
 */
export async function POST() {
  return handle(async () => {
    await logout();
    return { ok: true };
  });
}
