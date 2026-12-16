import type { Metadata } from "next";
import { realtimeConfig } from "@/lib/server/env";
import { getStaff } from "@/lib/server/auth";
import { OrderDetail } from "./order-detail";

export const metadata: Metadata = { title: "Order" };

export default async function OrderPage({ params }: PageProps<"/admin/orders/[id]">) {
  const staff = (await getStaff())!; // guarded by the admin layout
  return <OrderDetail id={(await params).id} realtime={realtimeConfig()} staff={staff} />;
}
