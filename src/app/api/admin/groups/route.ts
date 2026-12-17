import { requireStaff } from "@/lib/server/auth";
import { groupSchema, upsertGroup } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    return { result: await upsertGroup(null, groupSchema.parse(await req.json()), staff) };
  });
}
