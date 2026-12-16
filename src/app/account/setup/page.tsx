import type { Metadata } from "next";
import { SetupForm } from "./setup-form";

export const metadata: Metadata = { title: "Set your password", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Opened from a one-time invitation or reset link the Boss shared privately. */
export default async function SetupPage({ searchParams }: PageProps<"/account/setup">) {
  const sp = await searchParams;
  return <SetupForm token={typeof sp.token === "string" ? sp.token : ""} />;
}
