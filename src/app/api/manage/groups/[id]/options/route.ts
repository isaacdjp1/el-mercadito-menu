import { requireStaff } from "@/lib/server/auth";
import { addStationOption, stationOptionSchema } from "@/lib/server/catalog";
import { handle } from "@/lib/server/http";

/** Add an option (e.g. a flavour) to one of your station's option groups. */
export async function POST(req: Request, ctx: RouteContext<"/api/manage/groups/[id]/options">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return { option: await addStationOption(staff, (await ctx.params).id, stationOptionSchema.parse(await req.json())) };
  });
}
