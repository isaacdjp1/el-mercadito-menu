import type { Metadata } from "next";
import { EmployeeSalesDetail } from "./employee-detail";

export const metadata: Metadata = { title: "Employee sales" };

/** Boss only (admin layout guard + API check). */
export default async function EmployeeSalesPage({ params, searchParams }: PageProps<"/admin/analytics/employees/[id]">) {
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  return <EmployeeSalesDetail id={(await params).id} initial={{ from: str("from"), to: str("to"), g: str("granularity") }} />;
}
