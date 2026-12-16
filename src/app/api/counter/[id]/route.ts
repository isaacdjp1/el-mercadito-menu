import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { acceptOrder, cancelOrderWithReason } from "@/lib/server/order-flow";
import { handle } from "@/lib/server/http";

/** POST { action: "accept" } | { action: "cancel", reason } — Barista or Boss only. */
export async function POST(req: Request, ctx: RouteContext<"/api/counter/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["BARISTA"]);
    const id = (await ctx.params).id;
    const body = z
      .discriminatedUnion("action", [
        z.object({ action: z.literal("accept") }),
        z.object({ action: z.literal("cancel"), reason: z.string().max(300) }),
      ])
      .parse(await req.json());
    if (body.action === "accept") return { order: await acceptOrder(staff, id) };
    return { order: await cancelOrderWithReason(staff, id, body.reason) };
  });
}
