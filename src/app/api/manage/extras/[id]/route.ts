import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { setExtraAvailable } from "@/lib/server/catalog";
import { handle } from "@/lib/server/http";

export async function POST(req: Request, ctx: RouteContext<"/api/manage/extras/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const { available } = z.object({ available: z.boolean() }).strict().parse(await req.json());
    return { extra: await setExtraAvailable(staff, (await ctx.params).id, available) };
  });
}
