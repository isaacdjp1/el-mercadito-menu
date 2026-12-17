import { requireStaff } from "@/lib/server/auth";
import { productSchema, upsertProduct } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    return { result: await upsertProduct(null, productSchema.parse(await req.json()), staff) };
  });
}
