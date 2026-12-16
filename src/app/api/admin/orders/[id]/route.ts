import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { orderDetail, setOrderOwner } from "@/lib/server/admin";
import { cancelOrder } from "@/lib/server/orders";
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
        z.object({ action: z.literal("cancel"), reason: z.string().max(200).optional() }),
        z.object({ action: z.literal("owner"), employeeId: z.string().min(1).nullable() }),
      ])
      .parse(await req.json());
    const id = (await ctx.params).id;
    if (body.action === "owner") return { order: await setOrderOwner(staff, id, body.employeeId) };
    await cancelOrder(staff, id, body.reason);
    return { ok: true };
  });
}
