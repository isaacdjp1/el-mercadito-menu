import { requireStaff } from "@/lib/server/auth";
import { deleteExtra, extraSchema, upsertExtra } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/extras/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { result: await upsertExtra((await ctx.params).id, extraSchema.parse(await req.json())) };
  });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/admin/extras/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return deleteExtra((await ctx.params).id);
  });
}
