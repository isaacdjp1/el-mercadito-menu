import { requireStaff } from "@/lib/server/auth";
import { stationCatalog, stationFor } from "@/lib/server/catalog";
import { handle } from "@/lib/server/http";

/** The station's products, option groups and extras, with what this person may change. */
export async function GET(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return stationCatalog(staff, stationFor(staff, new URL(req.url).searchParams.get("station")));
  });
}
