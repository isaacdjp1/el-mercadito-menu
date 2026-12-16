import { requireStaff } from "@/lib/server/auth";
import { listArchivedProducts } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function GET() {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return { products: await listArchivedProducts() };
  });
}
