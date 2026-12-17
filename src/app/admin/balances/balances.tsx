"use client";
import { useState } from "react";
import type { StaffSession } from "@/lib/types";
import type { RealtimeConfig } from "@/lib/server/env";
import { RecentOrders } from "@/components/recent-orders";
import { useStaffLang } from "@/lib/client/use-lang";
import { businessDate } from "@/lib/business-date";

/** The Boss sees the Barista's table summary, for today or any past business day. */
export function Balances({ staff, realtime }: { staff: StaffSession; realtime: RealtimeConfig }) {
  const { s } = useStaffLang();
  const [date, setDate] = useState(() => businessDate());
  const [toast, setToast] = useState<string | null>(null);
  return (
    <div className="grid gap-2">
      <label className="flex flex-wrap items-center gap-2 px-3 pt-3 text-sm sm:px-5">
        <span className="font-semibold">{s.recent.businessDay}</span>
        <input type="date" className="input w-auto" value={date} max={businessDate()} onChange={(e) => e.target.value && setDate(e.target.value)} data-testid="balances-date" />
      </label>
      <RecentOrders
        key={date}
        staff={staff}
        realtime={realtime}
        date={date}
        toast={(m) => {
          setToast(m);
          setTimeout(() => setToast(null), 4500);
        }}
      />
      {toast && <p className="fixed inset-x-4 bottom-24 z-40 mx-auto max-w-md rounded-xl bg-ink p-3 text-center text-sm text-snow">{toast}</p>}
    </div>
  );
}
