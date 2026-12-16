import { requireStaff } from "@/lib/server/auth";
import { archiveTable, tablePatchSchema, updateTable } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/tables/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { table: await updateTable((await ctx.params).id, tablePatchSchema.parse(await req.json())) };
  });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/admin/tables/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    await archiveTable((await ctx.params).id);
    return { ok: true };
  });
}
