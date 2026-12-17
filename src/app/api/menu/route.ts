import type { NextRequest } from "next/server";
import { isBarTable } from "@/lib/order-type";
import { getMenu, getTableByCode } from "@/lib/server/menu";
import { handle, HttpError } from "@/lib/server/http";

export async function GET(req: NextRequest) {
  return handle(async () => {
    const code = req.nextUrl.searchParams.get("table");
    if (!code) throw new HttpError(400, "Missing table");
    const table = await getTableByCode(code);
    if (!table || table.archived_at) throw new HttpError(404, "Unknown table", "TABLE_NOT_FOUND");
    const menu = await getMenu();
    return { table: { name: table.name, number: table.number, active: table.active, bar: isBarTable(table.name) }, menu };
  });
}
