import { requireStaff } from "@/lib/server/auth";
import { counterBoard } from "@/lib/server/order-flow";
import { handle } from "@/lib/server/http";

/** Barista counter / Boss: every open order with its own payment and status. Kitchen: 403. */
export async function GET() {
  return handle(async () => {
    await requireStaff(["BARISTA"]);
    return counterBoard();
  });
}
