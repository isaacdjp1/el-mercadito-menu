import { requireStaff } from "@/lib/server/auth";
import { extraSchema, listExtras, upsertExtra } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function GET() {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { extras: await listExtras() };
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { result: await upsertExtra(null, extraSchema.parse(await req.json())) };
  });
}
