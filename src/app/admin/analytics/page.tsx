import type { Metadata } from "next";
import { realtimeConfig } from "@/lib/server/env";
import { Analytics } from "./analytics";

export const metadata: Metadata = { title: "Business analytics" };

/** Owner dashboard. ADMIN only (admin layout guard + API check). */
export default function AnalyticsPage() {
  return <Analytics realtime={realtimeConfig()} />;
}
