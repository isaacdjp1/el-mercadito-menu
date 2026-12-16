import { requireStaff } from "@/lib/server/auth";
import { removeStationProduct, stationProductSchema, updateStationProduct } from "@/lib/server/catalog";
import { handle } from "@/lib/server/http";

export async function PATCH(req: Request, ctx: RouteContext<"/api/manage/products/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return { product: await updateStationProduct(staff, (await ctx.params).id, stationProductSchema.parse(await req.json())) };
  });
}

export async function DELETE(_req: Request, ctx: RouteContext<"/api/manage/products/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return removeStationProduct(staff, (await ctx.params).id);
  });
}
