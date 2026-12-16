"use client";
import type { StaffSession } from "@/lib/types";
import type { RealtimeConfig } from "@/lib/server/env";
import { useStaffLang } from "@/lib/client/use-lang";
import { PromotionsManager } from "@/components/promotions-manager";
import { PageHeader } from "../shell";

export function PromotionsAdmin({ staff, realtime }: { staff: StaffSession; realtime: RealtimeConfig }) {
  const { s } = useStaffLang();
  return (
    <>
      <PageHeader title={s.promos.title} />
      <PromotionsManager staff={staff} realtime={realtime} />
    </>
  );
}
