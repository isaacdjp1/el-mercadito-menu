import { z } from "zod";
import { requireCashier } from "@/lib/server/auth";
import { confirmPayment, confirmPaymentSchema, refundPayment } from "@/lib/server/payments";
import { handle, HttpError } from "@/lib/server/http";

/**
 * POST { action: "confirm", method, tip?, note? } — cashier or admin.
 * POST { action: "refund", reason }               — admin only.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/payments/[orderId]">) {
  return handle(async () => {
    const staff = await requireCashier();
    const { orderId } = await ctx.params;
    const raw = await req.json();
    const { action } = z.object({ action: z.enum(["confirm", "refund"]) }).parse(raw);
    if (action === "confirm") return { order: await confirmPayment(staff, orderId, confirmPaymentSchema.parse(raw)) };
    if (staff.role !== "ADMIN") throw new HttpError(403, "Only an administrator can refund payments");
    const { reason } = z.object({ reason: z.string().trim().min(2).max(200) }).parse(raw);
    return { order: await refundPayment(staff, orderId, reason) };
  });
}
