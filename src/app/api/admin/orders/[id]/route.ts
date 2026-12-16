import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { orderDetail, setOrderOwner } from "@/lib/server/admin";
import { cancelOrder } from "@/lib/server/orders";
import { closeRefundReview } from "@/lib/server/order-flow";
import { handle } from "@/lib/server/http";

export async function GET(_req: Request, ctx: RouteContext<"/api/admin/orders/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return orderDetail((await ctx.params).id);
  });
}

export async function POST(req: Request, ctx: RouteContext<"/api/admin/orders/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    const body = z
      .discriminatedUnion("action", [
        z.object({ action: z.literal("cancel"), reason: z.string().trim().min(3).max(300) }),
        z.object({ action: z.literal("owner"), employeeId: z.string().min(1).nullable() }),
        z.object({ action: z.literal("close_review"), note: z.string().trim().min(3).max(300) }),
      ])
      .parse(await req.json());
    const id = (await ctx.params).id;
    if (body.action === "owner") return { order: await setOrderOwner(staff, id, body.employeeId) };
    if (body.action === "close_review") return { order: await closeRefundReview(staff, id, body.note) };
    await cancelOrder(staff, id, body.reason);
    return { ok: true };
  });
}
