import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { setOptionAvailable } from "@/lib/server/catalog";
import { handle } from "@/lib/server/http";

export async function POST(req: Request, ctx: RouteContext<"/api/manage/options/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const { available } = z.object({ available: z.boolean() }).strict().parse(await req.json());
    return { option: await setOptionAvailable(staff, (await ctx.params).id, available) };
  });
}
