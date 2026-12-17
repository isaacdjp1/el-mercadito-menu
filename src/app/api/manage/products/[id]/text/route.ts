import { requireStaff } from "@/lib/server/auth";
import { productTextSchema, updateProductText } from "@/lib/server/catalog";
import { handle } from "@/lib/server/http";

/** Names and descriptions (EN/ES) of a product of your station. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/manage/products/[id]/text">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return { product: await updateProductText(staff, (await ctx.params).id, productTextSchema.parse(await req.json())) };
  });
}
