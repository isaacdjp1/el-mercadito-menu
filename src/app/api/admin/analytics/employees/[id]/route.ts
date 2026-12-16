import { requireStaff } from "@/lib/server/auth";
import { analyticsQuerySchema, employeeSalesDetail } from "@/lib/server/analytics";
import { handle, HttpError } from "@/lib/server/http";

export async function GET(req: Request, ctx: RouteContext<"/api/admin/analytics/employees/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    const r = await employeeSalesDetail((await ctx.params).id, analyticsQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams)));
    if (!r) throw new HttpError(404, "Employee not found");
    return r;
  });
}
