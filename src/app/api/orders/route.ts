import { placeOrder, placeOrderSchema } from "@/lib/server/orders";
import { handle } from "@/lib/server/http";

export async function POST(req: Request) {
  return handle(async () => placeOrder(placeOrderSchema.parse(await req.json())));
}
