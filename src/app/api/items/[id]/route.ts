import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { itemAction } from "@/lib/server/orders";
import { handle } from "@/lib/server/http";

const schema = z.object({ action: z.enum(["start", "ready", "complete"]) });

export async function POST(req: Request, ctx: RouteContext<"/api/items/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    await itemAction(staff, (await ctx.params).id, schema.parse(await req.json()).action);
    return { ok: true };
  });
}
