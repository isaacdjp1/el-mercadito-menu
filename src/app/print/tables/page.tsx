import type { Metadata } from "next";
import { headers } from "next/headers";
import { pageGuard } from "@/lib/server/guard";
import { db } from "@/lib/server/db";
import { publicBaseUrl } from "@/lib/server/env";
import { PrintSheet } from "./print-sheet";

export const metadata: Metadata = { title: "Print table QR codes" };

export default async function PrintTables({ searchParams }: PageProps<"/print/tables">) {
  await pageGuard("/print/tables", ["ADMIN"]);
  const sp = await searchParams;
  const ids = typeof sp.ids === "string" ? sp.ids.split(",") : null;
  const h = await headers();
  const base = publicBaseUrl(`${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`);
  const tables = await db().select("dining_tables", { archived_at: null, ...(ids ? { id: { in: ids } } : {}) }, { order: [{ col: "number" }] });
  return <PrintSheet base={base} tables={tables.map((t) => ({ id: t.id, name: t.name, code: t.code, active: t.active }))} />;
}
