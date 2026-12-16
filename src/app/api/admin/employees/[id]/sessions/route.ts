import { requireStaff } from "@/lib/server/auth";
import { revokeSessions } from "@/lib/server/accounts";
import { handle } from "@/lib/server/http";

/** Boss only: sign this employee out on every device. */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/admin/employees/[id]/sessions">) {
  return handle(async () => {
    const actor = await requireStaff(["ADMIN"]);
    await revokeSessions(actor, (await ctx.params).id);
    return { ok: true };
  });
}
