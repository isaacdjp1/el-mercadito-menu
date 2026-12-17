import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { setOptionAvailable, stationOptionSchema, updateStationOption } from "@/lib/server/catalog";
import { handle } from "@/lib/server/http";

export async function POST(req: Request, ctx: RouteContext<"/api/manage/options/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const { available } = z.object({ available: z.boolean() }).strict().parse(await req.json());
    return { option: await setOptionAvailable(staff, (await ctx.params).id, available) };
  });
}

/** Rename an option (EN/ES); its price only with the Boss's permission. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/manage/options/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return { option: await updateStationOption(staff, (await ctx.params).id, stationOptionSchema.parse(await req.json())) };
  });
}
