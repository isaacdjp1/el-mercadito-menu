import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { ticketAction } from "@/lib/server/orders";
import { handle } from "@/lib/server/http";

const schema = z.object({
  action: z.enum(["accept", "start", "ready_all", "complete", "reassign", "ready", "reprint", "reopen"]),
  toEmployeeId: z.string().optional(),
  reason: z.string().max(200).optional(),
});

export async function POST(req: Request, ctx: RouteContext<"/api/tickets/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const body = schema.parse(await req.json());
    await ticketAction(staff, (await ctx.params).id, body.action, { toEmployeeId: body.toEmployeeId, reason: body.reason });
    return { ok: true };
  });
}
