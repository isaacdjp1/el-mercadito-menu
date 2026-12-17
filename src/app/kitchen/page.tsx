import type { Metadata } from "next";
import { pageGuard } from "@/lib/server/guard";
import { currentShift } from "@/lib/server/timeclock";
import { realtimeConfig } from "@/lib/server/env";
import { StationBoard } from "@/components/station-board";
import { StaffLangProvider } from "@/lib/client/use-lang";

export const metadata: Metadata = { title: "Kitchen", manifest: "/api/manifest/kitchen", appleWebApp: { capable: true, title: "Kitchen" } };

export default async function KitchenPage() {
  const staff = await pageGuard("/kitchen", ["KITCHEN"]);
  return (
    <StaffLangProvider lang={staff.preferred_language}>
      <StationBoard station="KITCHEN" staff={staff} realtime={realtimeConfig()} initialShift={await currentShift(staff.id)} />
    </StaffLangProvider>
  );
}
