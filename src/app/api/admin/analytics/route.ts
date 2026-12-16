import { requireStaff } from "@/lib/server/auth";
import { analytics, analyticsQuerySchema } from "@/lib/server/analytics";
import { handle } from "@/lib/server/http";

/** Financial reports: ADMIN only. */
export async function GET(req: Request) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    const sp = new URL(req.url).searchParams;
    return analytics(analyticsQuerySchema.parse(Object.fromEntries(sp)));
  });
}
