import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { clockIn, clockOut, currentShift } from "@/lib/server/timeclock";
import { handle } from "@/lib/server/http";

// Older clients: "start/end shift" is the same clock in / clock out as /api/time.
const schema = z.object({
  action: z.enum(["start", "end"]),
  station: z.enum(["KITCHEN", "BARISTA"]).nullable().optional(),
});

export async function GET() {
  return handle(async () => ({ shift: await currentShift((await requireStaff()).id) }));
}

export async function POST(req: Request) {
  return handle(async () => {
    const s = await requireStaff();
    const body = schema.parse(await req.json());
    if (body.action === "start") return { shift: await clockIn(s, body.station ?? null) };
    await clockOut(s);
    return { shift: null };
  });
}
