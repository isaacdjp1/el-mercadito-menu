import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { staffPushStatus, staffSubscribeSchema, subscribeStaffPush, unsubscribeStaffPush } from "@/lib/server/staff-push";
import { handle } from "@/lib/server/http";

/** This device's ticket notifications for the signed-in employee. */
export async function GET(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return staffPushStatus(staff, new URL(req.url).searchParams.get("endpoint"));
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    return subscribeStaffPush(staff, staffSubscribeSchema.parse(await req.json()));
  });
}

export async function DELETE(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const { endpoint } = z.object({ endpoint: z.string().url().max(2048) }).parse(await req.json());
    return unsubscribeStaffPush(staff, endpoint);
  });
}
