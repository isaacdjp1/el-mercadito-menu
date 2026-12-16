import type { Metadata } from "next";
import { OrderStatusView } from "./order-status";

export async function generateMetadata({ params, searchParams }: PageProps<"/order/[id]">): Promise<Metadata> {
  const { id } = await params;
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const table = typeof sp.table === "string" ? sp.table : "";
  // Its own manifest, so "Add to Home Screen" / "Install" reopens this order.
  const q = new URLSearchParams({ token, ...(table ? { table } : {}) });
  return {
    title: "Your order",
    referrer: "no-referrer",
    ...(token ? { manifest: `/api/orders/${encodeURIComponent(id)}/manifest?${q}` } : {}),
  };
}

export default async function OrderPage({ params, searchParams }: PageProps<"/order/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  return (
    <OrderStatusView
      id={id}
      token={typeof sp.token === "string" ? sp.token : ""}
      tableCode={typeof sp.table === "string" ? sp.table : ""}
    />
  );
}
