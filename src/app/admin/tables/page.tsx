import type { Metadata } from "next";
import { realtimeConfig } from "@/lib/server/env";
import { TablesAdmin } from "./tables-admin";

export const metadata: Metadata = { title: "Tables & QR" };

export default function TablesPage() {
  return <TablesAdmin realtime={realtimeConfig()} />;
}
