import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { setProductAvailability } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function POST(req: Request, ctx: RouteContext<"/api/admin/products/[id]/availability">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    const { available } = z.object({ available: z.boolean() }).parse(await req.json());
    return { result: await setProductAvailability((await ctx.params).id, available) };
  });
}
