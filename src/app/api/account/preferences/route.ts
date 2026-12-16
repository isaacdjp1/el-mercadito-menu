import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { setOwnLanguage } from "@/lib/server/accounts";
import { handle } from "@/lib/server/http";

const schema = z.object({ language: z.enum(["en", "es"]) }).strict();

/** The signed-in employee's own preferences (interface language). */
export async function POST(req: Request) {
  return handle(async () => {
    const s = await requireStaff(undefined, { allowPasswordChange: true });
    return setOwnLanguage(s, schema.parse(await req.json()).language);
  });
}
