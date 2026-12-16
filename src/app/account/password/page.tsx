import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getStaff, homeFor } from "@/lib/server/auth";
import { ChangePasswordForm } from "./change-form";
import { StaffLangProvider } from "@/lib/client/use-lang";

export const metadata: Metadata = { title: "Change password", robots: { index: false, follow: false } };

export default async function ChangePasswordPage() {
  const staff = await getStaff();
  if (!staff) redirect("/login?next=/account/password");
  return (
    <StaffLangProvider lang={staff.preferred_language}>
      <ChangePasswordForm forced={staff.must_change_password} home={homeFor(staff.role)} login={staff.username ?? staff.email ?? ""} />
    </StaffLangProvider>
  );
}
