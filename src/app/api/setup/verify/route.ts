import { z } from "zod";
import { handle } from "@/lib/server/http";
import { verifySetupCode } from "@/lib/server/setup";
import { assertSameOriginJson } from "../guard";

const schema = z.object({ code: z.string().min(1).max(40) });

/** Checks the one-time setup code before the Boss forms are filled in. */
export async function POST(req: Request) {
  return handle(async () => {
    assertSameOriginJson(req);
    return verifySetupCode(schema.parse(await req.json()).code);
  });
}
