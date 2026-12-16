import { requireStaff } from "@/lib/server/auth";
import { estimateSchema, setPrepEstimate } from "@/lib/server/order-flow";
import { handle } from "@/lib/server/http";

/** POST { minutes, expected } — Kitchen (its orders), Barista, Boss. */
export async function POST(req: Request, ctx: RouteContext<"/api/estimate/[orderId]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const order = await setPrepEstimate(staff, (await ctx.params).orderId, estimateSchema.parse(await req.json()));
    return { prep_minutes: order.prep_minutes, prep_started_at: order.prep_started_at };
  });
}
