import { z } from "zod";
import { requestReset } from "@/lib/server/accounts";
import { handle } from "@/lib/server/http";

const schema = z.object({ identifier: z.string().trim().min(3).max(200) });

/** Always answers the same way, whether or not the account exists. */
export async function POST(req: Request) {
  return handle(async () => {
    await requestReset(schema.parse(await req.json()).identifier);
    return { ok: true };
  });
}
