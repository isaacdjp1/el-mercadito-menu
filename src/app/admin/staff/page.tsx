import type { Metadata } from "next";
import { realtimeConfig } from "@/lib/server/env";
import { getStaff } from "@/lib/server/auth";
import { StaffAdmin } from "./staff-admin";

export const metadata: Metadata = { title: "Staff" };

export default async function StaffPage() {
  const me = await getStaff();
  return <StaffAdmin realtime={realtimeConfig()} meId={me!.id} />;
}
