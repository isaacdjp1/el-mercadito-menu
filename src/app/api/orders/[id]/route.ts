import type { NextRequest } from "next/server";
import { getCustomerOrder } from "@/lib/server/orders";
import { handle } from "@/lib/server/http";

export async function GET(req: NextRequest, ctx: RouteContext<"/api/orders/[id]">) {
  return handle(async () => {
    const { id } = await ctx.params;
    return getCustomerOrder(id, req.nextUrl.searchParams.get("token") ?? "");
  });
}
