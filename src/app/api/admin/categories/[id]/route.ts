import { requireStaff } from "@/lib/server/auth";
import { categorySchema, upsertCategory, deleteCategory } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/categories/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { result: await upsertCategory((await ctx.params).id, categorySchema.parse(await req.json())) };
  });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/admin/categories/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    await deleteCategory((await ctx.params).id);
    return { ok: true };
  });
}
