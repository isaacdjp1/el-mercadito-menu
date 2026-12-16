import { requireStaff } from "@/lib/server/auth";
import { restoreProduct } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function POST(_req: Request, ctx: RouteContext<"/api/admin/products/[id]/restore">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { result: await restoreProduct((await ctx.params).id) };
  });
}
