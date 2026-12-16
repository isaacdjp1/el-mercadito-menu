import { requireStaff } from "@/lib/server/auth";
import { createStationProduct, stationProductSchema } from "@/lib/server/catalog";
import { handle } from "@/lib/server/http";

export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return { product: await createStationProduct(staff, stationProductSchema.parse(await req.json())) };
  });
}
