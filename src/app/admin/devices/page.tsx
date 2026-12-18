import type { Metadata } from "next";
import { DevicesAdmin } from "./devices-admin";

export const metadata: Metadata = { title: "Devices & Printers" };

export default function DevicesPage() {
  return <DevicesAdmin />;
}
