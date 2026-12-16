import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { addTables, listTables } from "@/lib/server/admin";
import { publicBaseUrl } from "@/lib/server/env";
import { handle } from "@/lib/server/http";

export async function GET(req: Request) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { tables: await listTables(), baseUrl: publicBaseUrl(req.url) };
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    const { count } = z.object({ count: z.number().int().min(1).max(50).default(1) }).parse(await req.json());
    return { tables: await addTables(count) };
  });
}
