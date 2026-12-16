import type { Metadata } from "next";
import { getStaff } from "@/lib/server/auth";
import { realtimeConfig } from "@/lib/server/env";
import { Cashier } from "@/components/cashier";

export const metadata: Metadata = { title: "Counter payments" };

export default async function AdminCashierPage() {
  const staff = (await getStaff())!; // the admin layout already guards this route
  return <Cashier staff={staff} realtime={realtimeConfig()} />;
}
