import type { NextRequest } from "next/server";
import { requireStaff } from "@/lib/server/auth";
import { listOrders, orderFilterSchema } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function GET(req: NextRequest) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    const raw = Object.fromEntries([...req.nextUrl.searchParams].filter(([, v]) => v));
    return { orders: await listOrders(orderFilterSchema.parse(raw)) };
  });
}
