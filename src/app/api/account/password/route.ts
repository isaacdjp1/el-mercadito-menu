import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { changeOwnPassword, passwordSchema } from "@/lib/server/accounts";
import { handle } from "@/lib/server/http";

const schema = z.object({ current: z.string().min(1).max(200), next: passwordSchema });

/** Any signed-in employee changes their own password (required after a temporary one). */
export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(undefined, { allowPasswordChange: true });
    const b = schema.parse(await req.json());
    await changeOwnPassword(staff, b.current, b.next);
    return { ok: true };
  });
}
