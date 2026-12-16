import { requireStaff } from "@/lib/server/auth";
import { unlockAccount } from "@/lib/server/accounts";
import { handle } from "@/lib/server/http";

export async function POST(_req: Request, ctx: RouteContext<"/api/admin/employees/[id]/unlock">) {
  return handle(async () => {
    const actor = await requireStaff(["ADMIN"]);
    await unlockAccount(actor, (await ctx.params).id);
    return { ok: true };
  });
}
