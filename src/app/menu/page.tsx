import type { Metadata } from "next";
import { getMenu, getTableByCode } from "@/lib/server/menu";
import { realtimeConfig } from "@/lib/server/env";
import { CustomerMenu } from "./customer-menu";
import { TableProblem } from "./table-problem";
import { isBarTable } from "@/lib/order-type";

export const metadata: Metadata = { title: "Menu" };

export default async function MenuPage({ searchParams }: PageProps<"/menu">) {
  const sp = await searchParams;
  const code = typeof sp.table === "string" ? sp.table : "";
  const table = code ? await getTableByCode(code) : null;
  if (!table || table.archived_at) return <TableProblem kind="unknown" />;
  if (!table.active) return <TableProblem kind="inactive" tableName={table.name} />;
  const menu = await getMenu();
  return (
    <CustomerMenu
      tableCode={code}
      tableName={table.name}
      tableNumber={table.number}
      bar={isBarTable(table.name)}
      menu={menu}
      realtime={realtimeConfig()}
    />
  );
}
