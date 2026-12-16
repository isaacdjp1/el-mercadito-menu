import { requireStaff } from "@/lib/server/auth";
import { deletePromotion, promotionSchema, updatePromotion } from "@/lib/server/promotions";
import { handle } from "@/lib/server/http";

export async function PATCH(req: Request, ctx: RouteContext<"/api/promotions/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return { promotion: await updatePromotion(staff, (await ctx.params).id, promotionSchema.parse(await req.json())) };
  });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/promotions/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    return deletePromotion(staff, (await ctx.params).id);
  });
}
