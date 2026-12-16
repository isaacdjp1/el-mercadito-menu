"use client";
import Link from "next/link";
import type { Shift, StaffSession, Station } from "@/lib/types";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { LangSwitch } from "@/app/menu/customer-menu";
import { ClockControl } from "./clock-control";
import { Modal } from "./ui";

/**
 * Phone / small-tablet employee menu for the station screens: everything that
 * sits in the header on wide screens (clock in/out, my sound, hours, menu,
 * counter, language, sign out), in one sheet that always fits the screen.
 */
export function StaffMenu({
  staff,
  station,
  initialShift,
  onClose,
  onSound,
}: {
  staff: StaffSession;
  station: Station;
  initialShift: Shift | null;
  onClose: () => void;
  onSound: () => void;
}) {
  const { lang, setLang, s } = useStaffLang();
  const B = s.board;
  const M = s.mySound;
  const row = "flex min-h-12 w-full items-center gap-3 rounded-2xl bg-paper px-4 py-3 text-left font-semibold";
  return (
    <Modal open onClose={onClose} title={M.account}>
      <div className="grid gap-3 p-4 sm:p-6" data-testid="staff-menu">
        <p className="text-sm text-ink-3">
          {M.signedInAs} <span className="font-semibold break-words text-ink">{staff.full_name}</span>
        </p>
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-paper p-3">
          <ClockControl initial={initialShift} station={station} dark={false} />
        </div>
        <button className={row} onClick={onSound} data-testid="menu-sound">
          <span aria-hidden>🔔</span> {M.title}
        </button>
        <Link className={row} href="/time">
          <span aria-hidden>⏱</span> {s.nav.time}
        </Link>
        {staff.role === "ADMIN" ? (
          <Link className={row} href="/admin">
            <span aria-hidden>🏠</span> {B.admin}
          </Link>
        ) : (
          <Link className={row} href="/manage">
            <span aria-hidden>🗂</span> {B.manage.replace(/^🗂\s*/, "")}
          </Link>
        )}
        {staff.role !== "ADMIN" && staff.can_take_payments && (
          <Link className={row} href="/cashier">
            <span aria-hidden>$</span> {B.cashier}
          </Link>
        )}
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-paper px-4 py-3">
          <span className="font-semibold">Language / Idioma</span>
          <LangSwitch lang={lang} setLang={setLang} />
        </div>
        <button
          className="btn-ghost min-h-12 justify-center"
          onClick={async () => {
            await api("/api/auth/logout", { method: "POST" });
            window.location.href = "/login";
          }}
        >
          {B.signOut}
        </button>
      </div>
    </Modal>
  );
}
