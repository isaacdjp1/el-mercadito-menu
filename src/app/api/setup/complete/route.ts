import { handle } from "@/lib/server/http";
import { completeSchema, completeSetup } from "@/lib/server/setup";
import { assertSameOriginJson } from "../guard";

/** Creates both primary Boss accounts together, then closes the setup for good. */
export async function POST(req: Request) {
  return handle(async () => {
    assertSameOriginJson(req);
    return completeSetup(completeSchema.parse(await req.json()));
  });
}
