import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getStaff, homeFor } from "@/lib/server/auth";
import { realtimeConfig } from "@/lib/server/env";
import { currentShift } from "@/lib/server/timeclock";
import { Cashier } from "@/components/cashier";
import { CashierHeader } from "./cashier-header";
import { StaffLangProvider } from "@/lib/client/use-lang";

export const metadata: Metadata = { title: "Counter payments" };

/** Counter payments: the Boss and Baristas (role rule; Kitchen never). */
export default async function CashierPage() {
  const staff = await getStaff();
  if (!staff) redirect("/login?next=/cashier");
  if (staff.must_change_password) redirect("/account/password");
  if (!staff.can_take_payments) redirect(homeFor(staff.role));
  return (
    <StaffLangProvider lang={staff.preferred_language}>
      <div className="min-h-dvh bg-paper">
        <CashierHeader staff={staff} home={homeFor(staff.role)} shift={await currentShift(staff.id)} />
        <main className="mx-auto max-w-6xl p-5 sm:p-8">
          <Cashier staff={staff} realtime={realtimeConfig()} />
        </main>
      </div>
    </StaffLangProvider>
  );
}
