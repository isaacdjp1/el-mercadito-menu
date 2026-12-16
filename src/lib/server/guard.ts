import "server-only";
import { redirect } from "next/navigation";
import type { Role } from "@/lib/types";
import { getStaff, homeFor } from "./auth";

/** For pages: redirects to sign-in, to the password change, or to the staff member's own dashboard. */
export async function pageGuard(path: string, roles: Role[]) {
  const staff = await getStaff();
  if (!staff) redirect(`/login?next=${encodeURIComponent(path)}`);
  if (staff.must_change_password) redirect("/account/password");
  if (staff.role !== "ADMIN" && !roles.includes(staff.role)) redirect(homeFor(staff.role));
  return staff;
}
