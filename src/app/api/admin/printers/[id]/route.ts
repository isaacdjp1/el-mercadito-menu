import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { handle } from "@/lib/server/http";
import { printerAction, updatePrinter, updatePrinterSchema } from "@/lib/server/printing";

export async function PATCH(req: Request, ctx: RouteContext<"/api/admin/printers/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    return updatePrinter(staff, (await ctx.params).id, updatePrinterSchema.parse(await req.json()));
  });
}

const actionSchema = z.object({ action: z.enum(["pairing_code", "revoke", "test"]) }).strict();

export async function POST(req: Request, ctx: RouteContext<"/api/admin/printers/[id]">) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    return printerAction(staff, (await ctx.params).id, actionSchema.parse(await req.json()).action);
  });
}
