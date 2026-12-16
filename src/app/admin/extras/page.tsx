import type { Metadata } from "next";
import { ExtrasAdmin } from "./extras-admin";

export const metadata: Metadata = { title: "Extras & add-ons" };

export default function ExtrasPage() {
  return <ExtrasAdmin />;
}
