import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { handle } from "@/lib/server/http";
import { jobAction } from "@/lib/server/printing";

const schema = z.object({ action: z.enum(["retry", "cancel"]) }).strict();

export async function POST(req: Request, ctx: RouteContext<"/api/admin/print-jobs/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    return jobAction(staff, (await ctx.params).id, schema.parse(await req.json()).action);
  });
}
