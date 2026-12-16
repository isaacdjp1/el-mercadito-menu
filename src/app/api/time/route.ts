import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { clockIn, clockOut, mySummary } from "@/lib/server/timeclock";
import { handle } from "@/lib/server/http";

const schema = z.object({ action: z.enum(["in", "out"]), station: z.enum(["KITCHEN", "BARISTA"]).nullable().optional() }).strict();

/** The signed-in employee's own clock: current session, today / week / month, history. */
export async function GET() {
  return handle(async () => mySummary((await requireStaff()).id));
}

/** Clock in / out — always for the signed-in employee, at the server's time. */
export async function POST(req: Request) {
  return handle(async () => {
    const s = await requireStaff();
    const body = schema.parse(await req.json());
    if (body.action === "in") await clockIn(s, body.station ?? null);
    else await clockOut(s);
    return mySummary(s.id);
  });
}
