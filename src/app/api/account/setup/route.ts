import { z } from "zod";
import { passwordSchema, redeemToken, tokenInfo } from "@/lib/server/accounts";
import { handle } from "@/lib/server/http";

/** One-time invitation / reset links created by the Boss. */
export async function GET(req: Request) {
  return handle(async () => tokenInfo(new URL(req.url).searchParams.get("token") ?? ""));
}

const schema = z.object({ token: z.string().min(10).max(200), password: passwordSchema });

export async function POST(req: Request) {
  return handle(async () => {
    const b = schema.parse(await req.json());
    return redeemToken(b.token, b.password);
  });
}
