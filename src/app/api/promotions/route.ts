import { requireStaff } from "@/lib/server/auth";
import { createPromotion, listPromotionsFor, promotionSchema } from "@/lib/server/promotions";
import { getSettings } from "@/lib/server/settings";
import { handle } from "@/lib/server/http";

/** Promotions this staff member can see (each marked editable or not). */
export async function GET() {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const [promotions, settings] = await Promise.all([listPromotionsFor(staff), getSettings()]);
    return { promotions, popup: settings.promo_popup, canManage: staff.role === "ADMIN" || staff.can_manage_promotions };
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return { promotion: await createPromotion(staff, promotionSchema.parse(await req.json())) };
  });
}
