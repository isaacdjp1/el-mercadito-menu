import type { Metadata } from "next";
import { accountDetail, listAccounts } from "@/lib/server/accounts";
import { getStaff } from "@/lib/server/auth";
import { AccountDetail } from "./account-detail";

export const metadata: Metadata = { title: "Employee account" };

export default async function EmployeePage({ params }: PageProps<"/admin/staff/[id]">) {
  const id = (await params).id;
  const [detail, rows, me] = await Promise.all([accountDetail(id), listAccounts(), getStaff()]);
  const row = rows.find((r) => r.id === id)!;
  return <AccountDetail detail={detail} row={row} meId={me!.id} />;
}
