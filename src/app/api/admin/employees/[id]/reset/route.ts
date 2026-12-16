import { requireStaff } from "@/lib/server/auth";
import { resetPassword, resetSchema } from "@/lib/server/accounts";
import { handle } from "@/lib/server/http";

/** Boss only: set a temporary password, or create a one-time reset link to share privately. */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/employees/[id]/reset">) {
  return handle(async () => {
    const actor = await requireStaff(["ADMIN"]);
    return resetPassword(actor, (await ctx.params).id, resetSchema.parse(await req.json()), req.url);
  });
}
