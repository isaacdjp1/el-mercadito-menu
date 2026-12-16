import type { Metadata } from "next";
import { realtimeConfig } from "@/lib/server/env";
import { Overview } from "./overview";

export const metadata: Metadata = { title: "Admin" };

export default function AdminHome() {
  return <Overview realtime={realtimeConfig()} />;
}
