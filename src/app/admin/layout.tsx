import { pageGuard } from "@/lib/server/guard";
import { isDemoMode } from "@/lib/server/env";
import { currentShift } from "@/lib/server/timeclock";
import { AdminShell } from "./shell";
import { StaffLangProvider } from "@/lib/client/use-lang";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const staff = await pageGuard("/admin", ["ADMIN"]);
  return (
    <StaffLangProvider lang={staff.preferred_language}>
      <AdminShell staff={staff} demo={isDemoMode()} shift={await currentShift(staff.id)}>
        {children}
      </AdminShell>
    </StaffLangProvider>
  );
}
