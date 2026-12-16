import type { Metadata } from "next";
import { OrderStatusView } from "./order-status";

export const metadata: Metadata = { title: "Your order" };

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
