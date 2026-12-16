import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { setPromotionActive } from "@/lib/server/promotions";
import { handle } from "@/lib/server/http";

export async function POST(req: Request, ctx: RouteContext<"/api/promotions/[id]/active">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const { active } = z.object({ active: z.boolean() }).strict().parse(await req.json());
    return { promotion: await setPromotionActive(staff, (await ctx.params).id, active) };
  });
}
