import { requireStaff } from "@/lib/server/auth";
import { analyticsQuerySchema, employeeSales } from "@/lib/server/analytics";
import { handle } from "@/lib/server/http";

/** Boss only: sales attributed by employee. */
export async function GET(req: Request) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return employeeSales(analyticsQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams)));
  });
}
