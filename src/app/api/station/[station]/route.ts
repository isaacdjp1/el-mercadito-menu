import { requireStaff } from "@/lib/server/auth";
import { getStationBoard } from "@/lib/server/orders";
import { handle, HttpError } from "@/lib/server/http";

export async function GET(_req: Request, ctx: RouteContext<"/api/station/[station]">) {
  return handle(async () => {
    const station = (await ctx.params).station.toUpperCase();
    if (station !== "KITCHEN" && station !== "BARISTA") throw new HttpError(404, "Unknown station");
    await requireStaff([station]);
    return getStationBoard(station);
  });
}
