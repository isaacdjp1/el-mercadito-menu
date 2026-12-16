import type { Metadata } from "next";
import { pageGuard } from "@/lib/server/guard";
import { realtimeConfig } from "@/lib/server/env";
import { PromotionsAdmin } from "./promotions-admin";

export const metadata: Metadata = { title: "Promotions & Specials" };

/** Boss only (admin layout + API). */
export default async function PromotionsPage() {
  const staff = await pageGuard("/admin/promotions", ["ADMIN"]);
  return <PromotionsAdmin staff={staff} realtime={realtimeConfig()} />;
}
