import type { Metadata } from "next";
import { realtimeConfig } from "@/lib/server/env";
import { db } from "@/lib/server/db";
import { OrdersAdmin } from "./orders-admin";

export const metadata: Metadata = { title: "Orders" };

export default async function OrdersPage({ searchParams }: PageProps<"/admin/orders">) {
  const sp = await searchParams;
  const [tables, employees] = await Promise.all([
    db().select("dining_tables", {}, { order: [{ col: "number" }] }),
    db().select("employees", {}, { order: [{ col: "full_name" }] }),
  ]);
  const init = Object.fromEntries(Object.entries(sp).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  return (
    <OrdersAdmin
      realtime={realtimeConfig()}
      tables={tables.map((t) => ({ id: t.id, name: t.archived_at ? `${t.name} (removed)` : t.name }))}
      employees={employees.map((e) => ({ id: e.id, name: e.full_name, role: e.role }))}
      initial={init}
    />
  );
}
