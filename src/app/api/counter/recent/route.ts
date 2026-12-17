import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { recentBoard } from "@/lib/server/order-flow";
import { handle } from "@/lib/server/http";

/** Recent orders grouped by the screen per table, with each order's own payments. Barista and Boss. */
export async function GET(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["BARISTA"]);
    const raw = new URL(req.url).searchParams.get("date") ?? undefined;
    // Barista: today's business day. The Boss may look back at another day.
    const date = staff.role === "ADMIN" && raw ? z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(raw) : undefined;
    return recentBoard({ date });
  });
}
