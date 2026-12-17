import { requireCashier } from "@/lib/server/auth";
import { settleOrders, settleSchema } from "@/lib/server/payments";
import { handle } from "@/lib/server/http";

/**
 * POST { requestId, orderIds[], method, receivedCents?, note? } — pays the
 * selected orders together (each keeps its own payment). Cashier or Boss.
 */
export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireCashier();
    return settleOrders(staff, settleSchema.parse(await req.json()));
  });
}
