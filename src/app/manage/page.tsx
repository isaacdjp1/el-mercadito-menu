import type { Metadata } from "next";
import { pageGuard } from "@/lib/server/guard";
import { homeFor } from "@/lib/server/auth";
import { realtimeConfig } from "@/lib/server/env";
import { StaffLangProvider } from "@/lib/client/use-lang";
import { StationManager } from "./station-manager";

export const metadata: Metadata = { title: "Menu & availability", robots: { index: false, follow: false } };

/** Kitchen and Barista: availability, station products and promotions (the Boss can open it too). */
export default async function ManagePage() {
  const staff = await pageGuard("/manage", ["KITCHEN", "BARISTA"]);
  return (
    <StaffLangProvider lang={staff.preferred_language}>
      <StationManager staff={staff} home={homeFor(staff.role)} realtime={realtimeConfig()} />
    </StaffLangProvider>
  );
}
