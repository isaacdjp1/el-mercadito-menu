import { handle } from "@/lib/server/http";
import { agentReport, deviceFromRequest, reportSchema } from "@/lib/server/printing";

/** Kitchen Print Agent: "printed" or "failed" for one claimed job (idempotent). */
export async function POST(req: Request, ctx: RouteContext<"/api/print-agent/jobs/[id]">) {
  return handle(async () => {
    const device = await deviceFromRequest(req);
    return agentReport(device, (await ctx.params).id, reportSchema.parse(await req.json()));
  });
}
