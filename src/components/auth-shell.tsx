"use client";
import type { ReactNode } from "react";
import { useStaffLang } from "@/lib/client/use-lang";
import { LangSwitch } from "@/app/menu/customer-menu";
import { Wordmark } from "@/components/ui";

/** Two-column frame shared by the private sign-in and account pages. */
export function AuthShell({ children }: { children: ReactNode }) {
  const { lang, setLang, s } = useStaffLang();
  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-ink p-12 text-snow lg:flex">
        <Wordmark className="text-2xl" />
        <div>
          <p className="eyebrow text-leaf-br">{s.login.staff}</p>
          <h1 className="mt-3 font-display text-6xl leading-[0.95] font-medium whitespace-pre-line">{s.login.heroTitle}</h1>
          <p className="mt-4 max-w-sm text-snow/60">{s.login.heroText}</p>
        </div>
        <p className="text-xs text-snow/40">El Mercadito · Leamington, ON</p>
      </section>
      <section className="flex flex-col p-6">
        <div className="flex items-center justify-between">
          <Wordmark className="text-xl lg:invisible" />
          <LangSwitch lang={lang} setLang={setLang} />
        </div>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-sm">{children}</div>
        </div>
      </section>
    </main>
  );
}

export const passwordOk = (p: string) => p.length >= 10 && p.length <= 72 && /[A-Za-z]/.test(p) && /\d/.test(p);
