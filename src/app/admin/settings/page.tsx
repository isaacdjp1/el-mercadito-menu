import type { Metadata } from "next";
import { getSettings } from "@/lib/server/settings";
import { getSound } from "@/lib/server/sound";
import { SettingsAdmin } from "./settings-admin";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  return <SettingsAdmin initial={await getSettings()} sound={await getSound()} />;
}
