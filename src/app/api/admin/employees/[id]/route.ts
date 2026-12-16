import { requireStaff } from "@/lib/server/auth";
import { accountDetail, accountPatchSchema, updateAccount } from "@/lib/server/accounts";
import { handle } from "@/lib/server/http";

export async function GET(_req: Request, ctx: RouteContext<"/api/admin/employees/[id]">) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return accountDetail((await ctx.params).id);
  });
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/employees/[id]">) {
  return handle(async () => {
    const actor = await requireStaff(["ADMIN"]);
    return { employee: await updateAccount(actor, (await ctx.params).id, accountPatchSchema.parse(await req.json())) };
  });
}
