import { z } from "zod";
import { assertSameOriginJson } from "@/app/api/setup/guard";
import { subscribeOrderPush, subscribeSchema, unsubscribeOrderPush } from "@/lib/server/order-flow";
import { handle } from "@/lib/server/http";

/**
 * A customer's browser subscribes to notifications for ITS order only: the
 * order's private token (from the order link) is required.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/orders/[id]/push">) {
  return handle(async () => {
    assertSameOriginJson(req);
    return subscribeOrderPush((await ctx.params).id, subscribeSchema.parse(await req.json()));
  });
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/orders/[id]/push">) {
  return handle(async () => {
    assertSameOriginJson(req);
    const b = z.object({ token: z.string().min(10).max(100), endpoint: z.string().max(2048) }).strict().parse(await req.json());
    return unsubscribeOrderPush((await ctx.params).id, b.token, b.endpoint);
  });
}
