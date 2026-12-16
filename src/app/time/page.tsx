import type { Metadata } from "next";
import { pageGuard } from "@/lib/server/guard";
import { homeFor } from "@/lib/server/auth";
import { StaffLangProvider } from "@/lib/client/use-lang";
import { MyHours } from "./my-hours";

export const metadata: Metadata = { title: "My hours", robots: { index: false, follow: false } };

/** Every employee's own clock: clock in/out, current session, totals, history. */
export default async function TimePage() {
  const staff = await pageGuard("/time", ["KITCHEN", "BARISTA"]);
  return (
    <StaffLangProvider lang={staff.preferred_language}>
      <MyHours staff={staff} home={homeFor(staff.role)} />
    </StaffLangProvider>
  );
}
