import { requireStaff } from "@/lib/server/auth";
import { accountCreateSchema, createAccount, listAccounts } from "@/lib/server/accounts";
import { handle } from "@/lib/server/http";

export async function GET() {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { employees: await listAccounts() };
  });
}

/** Boss only: create a staff account (there is no public registration). */
export async function POST(req: Request) {
  return handle(async () => {
    const actor = await requireStaff(["ADMIN"]);
    return createAccount(actor, accountCreateSchema.parse(await req.json()), req.url);
  });
}
