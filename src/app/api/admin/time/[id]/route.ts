import { requireStaff } from "@/lib/server/auth";
import { correctionSchema, correctShift } from "@/lib/server/timeclock";
import { handle } from "@/lib/server/http";

/** Boss only: correct a time entry. Requires a reason; originals kept; audited. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/time/[id]">) {
  return handle(async () => {
    const actor = await requireStaff(["ADMIN"]);
    return { shift: await correctShift(actor, (await ctx.params).id, correctionSchema.parse(await req.json())) };
  });
}
