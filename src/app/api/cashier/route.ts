import { requireCashier } from "@/lib/server/auth";
import { cashierQueue } from "@/lib/server/analytics";
import { handle } from "@/lib/server/http";

export async function GET() {
  return handle(async () => {
    await requireCashier();
    return cashierQueue();
  });
}
