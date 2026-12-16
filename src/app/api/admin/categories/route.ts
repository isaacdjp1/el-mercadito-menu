import { requireStaff } from "@/lib/server/auth";
import { categorySchema, upsertCategory } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function POST(req: Request) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { result: await upsertCategory(null, categorySchema.parse(await req.json())) };
  });
}
