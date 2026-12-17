import type { Metadata } from "next";
import { getStaff } from "@/lib/server/auth";
import { realtimeConfig } from "@/lib/server/env";
import { Balances } from "./balances";

export const metadata: Metadata = { title: "Table balances" };

export default async function BalancesPage() {
  const staff = (await getStaff())!; // the admin layout already guards this route
  return <Balances staff={staff} realtime={realtimeConfig()} />;
}
