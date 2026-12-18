"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { Shift, StaffSession } from "@/lib/types";
import { ClockControl } from "@/components/clock-control";
import { api } from "@/lib/client/hooks";
import { Wordmark } from "@/components/ui";
import { useStaffLang } from "@/lib/client/use-lang";
import { LangSwitch } from "@/app/menu/customer-menu";
import type { StaffDict } from "@/lib/i18n-staff";

const NAV: { href: string; key: keyof StaffDict["nav"]; icon: string }[] = [
  { href: "/admin", key: "overview", icon: "◎" },
  { href: "/admin/analytics", key: "analytics", icon: "↗" },
  { href: "/admin/cashier", key: "cashier", icon: "$" },
  { href: "/admin/time", key: "attendance", icon: "⏱" },
  { href: "/admin/orders", key: "orders", icon: "☰" },
  { href: "/admin/balances", key: "balances", icon: "Σ" },
  { href: "/admin/tables", key: "tables", icon: "▦" },
  { href: "/admin/devices", key: "devices", icon: "⎙" },
  { href: "/admin/products", key: "products", icon: "◈" },
  { href: "/admin/extras", key: "extras", icon: "+" },
  { href: "/admin/promotions", key: "promotions", icon: "★" },
  { href: "/admin/staff", key: "staff", icon: "☺" },
  { href: "/admin/settings", key: "settings", icon: "⚙" },
];

export function AdminShell({ staff, demo, shift, children }: { staff: StaffSession; demo: boolean; shift: Shift | null; children: ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const { lang, setLang, s } = useStaffLang();
  const active = (href: string) => (href === "/admin" ? path === "/admin" : path.startsWith(href));

  const nav = (
    <nav className="flex h-full flex-col gap-1 overflow-y-auto p-4">
      <Link href="/admin" className="mb-6 px-3 pt-2">
        <Wordmark className="text-xl text-snow" />
        <span className="mt-1 block text-[0.65rem] font-semibold tracking-[0.2em] text-snow/40 uppercase">Admin</span>
      </Link>
      {NAV.map((n) => (
        <Link
          key={n.href}
          href={n.href}
          onClick={() => setOpen(false)}
          className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
            active(n.href) ? "bg-snow text-ink" : "text-snow/70 hover:bg-snow/10 hover:text-snow"
          }`}
        >
          <span className="w-4 text-center opacity-70">{n.icon}</span>
          {s.nav[n.key]}
        </Link>
      ))}
      <p className="mt-6 px-3 text-[0.65rem] font-semibold tracking-[0.2em] text-snow/40 uppercase">{s.nav.stations}</p>
      <Link href="/kitchen" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-snow/70 hover:bg-snow/10">
        <span className="w-4 text-center">🍳</span> {s.nav.kitchenBoard} ↗
      </Link>
      <Link href="/barista" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-snow/70 hover:bg-snow/10">
        <span className="w-4 text-center">☕</span> {s.nav.baristaBoard} ↗
      </Link>

      <div className="mt-auto rounded-2xl bg-snow/5 p-3">
        {demo && (
          <p className="mb-2 rounded-lg bg-amber-400/15 px-2 py-1 text-[0.65rem] font-bold tracking-widest text-amber-300 uppercase">{s.nav.demo}</p>
        )}
        <p className="text-sm font-semibold text-snow">{staff.full_name}</p>
        <p className="truncate text-xs text-snow/50">{staff.username ? `@${staff.username}` : staff.email}</p>
        <div className="mt-3">
          <ClockControl initial={shift} />
        </div>
        <button
          className="mt-3 text-xs font-semibold text-snow/70 underline"
          onClick={async () => {
            await api("/api/auth/logout", { method: "POST" });
            window.location.href = "/login";
          }}
        >
          {s.nav.signOut}
        </button>
        <div className="mt-3">
          <LangSwitch lang={lang} setLang={setLang} dark />
        </div>
      </div>
    </nav>
  );

  return (
    <div className="min-h-dvh bg-paper lg:grid lg:grid-cols-[250px_1fr]">
      <aside className="sticky top-0 hidden h-dvh bg-ink lg:block">{nav}</aside>
      <div className="flex items-center justify-between bg-ink px-4 py-3 lg:hidden">
        <Wordmark className="text-lg text-snow" />
        <button onClick={() => setOpen(true)} className="rounded-lg px-3 py-1.5 text-snow ring-1 ring-snow/20">
          {s.nav.menu}
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 bg-ink/50 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-72 bg-ink" onClick={(e) => e.stopPropagation()}>
            {nav}
          </aside>
        </div>
      )}
      <main className="min-w-0 p-5 sm:p-8">{children}</main>
    </div>
  );
}

export function PageHeader({ title, eyebrow, actions }: { title: string; eyebrow?: string; actions?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="mt-1 font-display text-4xl font-medium tracking-tight">{title}</h1>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
