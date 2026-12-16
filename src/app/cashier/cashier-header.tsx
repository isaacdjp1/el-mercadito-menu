"use client";
import Link from "next/link";
import type { Shift, StaffSession } from "@/lib/types";
import { ClockControl } from "@/components/clock-control";
import { useStaffLang } from "@/lib/client/use-lang";
import { LangSwitch } from "@/app/menu/customer-menu";
import { Wordmark } from "@/components/ui";

export function CashierHeader({ staff, home, shift }: { staff: StaffSession; home: string; shift: Shift | null }) {
  const { lang, setLang, s } = useStaffLang();
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 bg-ink px-5 py-3 text-snow">
      <div className="flex items-center gap-3">
        <Wordmark className="text-lg text-snow" />
        <span className="rounded-full bg-snow/15 px-2.5 py-0.5 text-xs font-semibold">$ {s.nav.cashier}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ClockControl initial={shift} />
        <span className="hidden text-snow/60 sm:inline">{s.board.signedInAs}</span>
        <b>{staff.full_name}</b>
        {home !== "/cashier" && (
          <Link href={home} className="rounded-full bg-snow/15 px-3 py-1 text-xs font-semibold">
            ← {staff.role === "ADMIN" ? s.board.admin : s.roles[staff.role]}
          </Link>
        )}
        <Link href="/account/password" className="rounded-full px-3 py-1 text-xs font-semibold text-snow/80 underline">
          {s.account.changeTitle}
        </Link>
        <button
          className="rounded-full bg-snow/10 px-3 py-1 text-xs font-semibold"
          onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST" });
            window.location.assign("/login");
          }}
        >
          {s.board.signOut}
        </button>
        <LangSwitch lang={lang} setLang={setLang} dark />
      </div>
    </header>
  );
}
