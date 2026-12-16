import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getStaff, homeFor } from "@/lib/server/auth";
import { isDemoMode } from "@/lib/server/env";
import { DEMO_STAFF } from "@/lib/server/db/seed-rows";
import { setupNeeded } from "@/lib/server/setup";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Staff sign in", robots: { index: false, follow: false } };

/**
 * Demo sign-in shortcuts appear only in demo mode during local development
 * (`next dev`), or when SHOW_DEMO_LOGINS=true is set explicitly. Never in a
 * production build.
 */
function showDemoShortcuts() {
  if (!isDemoMode()) return false;
  if (process.env.NODE_ENV === "development") return process.env.SHOW_DEMO_LOGINS !== "false";
  return process.env.SHOW_DEMO_LOGINS === "true";
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  // Until the two Boss accounts exist there is nobody to sign in: show the initial setup.
  if ((await setupNeeded()) === true) redirect("/setup");
  const staff = await getStaff();
  const sp = await searchParams;
  const next = typeof sp.next === "string" && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : null;
  if (staff) redirect(staff.must_change_password ? "/account/password" : (next ?? homeFor(staff.role)));
  return (
    <LoginForm
      next={next}
      demoAccounts={showDemoShortcuts() ? DEMO_STAFF.map((s) => ({ login: s.username, name: s.full_name, role: s.role, password: s.password })) : null}
    />
  );
}
