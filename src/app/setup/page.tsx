import type { Metadata } from "next";
import path from "node:path";
import { redirect } from "next/navigation";
import { isDemoMode } from "@/lib/server/env";
import { DEMO_SETUP_CODE_FILE } from "@/lib/server/db/demo";
import { connectionStatus, ensureDemoSetupCode, setupNeeded } from "@/lib/server/setup";
import { SetupWizard } from "./setup-wizard";

export const metadata: Metadata = { title: "Initial setup", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * First-time setup. Open only while the restaurant has no Boss account;
 * afterwards this address just sends people to sign in.
 */
export default async function SetupPage() {
  const needed = await setupNeeded();
  if (needed === false) redirect("/login");
  if (needed === true) await ensureDemoSetupCode().catch(() => null);
  const connection = await connectionStatus().catch(() => null);
  return (
    <SetupWizard
      ready={needed === true}
      connection={connection}
      demoCodeFile={isDemoMode() ? path.relative(process.cwd(), DEMO_SETUP_CODE_FILE) : null}
    />
  );
}
