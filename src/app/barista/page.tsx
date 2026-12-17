import type { Metadata } from "next";
import { pageGuard } from "@/lib/server/guard";
import { currentShift } from "@/lib/server/timeclock";
import { realtimeConfig } from "@/lib/server/env";
import { StationBoard } from "@/components/station-board";
import { StaffLangProvider } from "@/lib/client/use-lang";

export const metadata: Metadata = { title: "Barista", manifest: "/api/manifest/barista", appleWebApp: { capable: true, title: "Barista" } };

export default async function BaristaPage() {
  const staff = await pageGuard("/barista", ["BARISTA"]);
  return (
    <StaffLangProvider lang={staff.preferred_language}>
      <StationBoard station="BARISTA" staff={staff} realtime={realtimeConfig()} initialShift={await currentShift(staff.id)} />
    </StaffLangProvider>
  );
}
