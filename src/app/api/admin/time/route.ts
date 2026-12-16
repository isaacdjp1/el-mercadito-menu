import { requireStaff } from "@/lib/server/auth";
import { addShift, addShiftSchema, attendance, attendanceQuerySchema } from "@/lib/server/timeclock";
import { handle } from "@/lib/server/http";

/** Boss only: who is clocked in, hours per day / week / month, shift history. */
export async function GET(req: Request) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return attendance(attendanceQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams)));
  });
}

/** Boss only: add a missing time entry, with a reason (audited). */
export async function POST(req: Request) {
  return handle(async () => {
    const actor = await requireStaff(["ADMIN"]);
    return { shift: await addShift(actor, addShiftSchema.parse(await req.json())) };
  });
}
