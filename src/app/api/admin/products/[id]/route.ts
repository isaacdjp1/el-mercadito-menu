import { requireStaff } from "@/lib/server/auth";
import { productSchema, upsertProduct, deleteProduct } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/products/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    return { result: await upsertProduct((await ctx.params).id, productSchema.parse(await req.json()), staff) };
  });
}

/** Archived (restorable) if it was ever ordered, otherwise deleted. */
export async function DELETE(_req: Request, ctx: RouteContext<"/api/admin/products/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return deleteProduct((await ctx.params).id);
  });
}
