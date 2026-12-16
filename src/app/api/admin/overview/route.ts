import { requireStaff } from "@/lib/server/auth";
import { overview } from "@/lib/server/admin";
import { handle } from "@/lib/server/http";

export async function GET() {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return overview();
  });
}
