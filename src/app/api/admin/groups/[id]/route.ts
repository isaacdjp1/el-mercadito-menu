import { requireStaff } from "@/lib/server/auth";
import { groupSchema, upsertGroup, deleteGroup } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/groups/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    return { result: await upsertGroup((await ctx.params).id, groupSchema.parse(await req.json()), staff) };
  });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/admin/groups/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    await deleteGroup((await ctx.params).id);
    return { ok: true };
  });
}
