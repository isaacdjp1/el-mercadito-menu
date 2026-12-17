"use client";
// First visit on this browser: logo, a bilingual welcome and the language
// choice. Shown only while no customer language is saved; returning customers
// never see it again. Motion is a short fade and lift, off with reduced motion.
import { useEffect, useRef } from "react";
import type { Lang } from "@/lib/i18n";
import { dict } from "@/lib/i18n";

export function WelcomeScreen({ onChoose }: { onChoose: (l: Lang) => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return (
    <div
      className="welcome fixed inset-0 z-[80] flex flex-col items-center overflow-y-auto overscroll-contain bg-ink px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] text-snow"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-en"
      data-testid="welcome"
    >
      <div className="welcome-glow pointer-events-none absolute inset-0" aria-hidden />
      {/* my-auto centres it while it fits, yet lets a short screen scroll to the very top (justify-center would cut it off). */}
      <div className="relative my-auto flex w-full max-w-md flex-col items-center text-center">
        <div className="welcome-logo flex flex-col items-center">
          <span className="grid size-20 place-items-center rounded-full bg-leaf/15 ring-1 ring-leaf/40 sm:size-24 [@media(max-height:640px)]:size-14">
            <svg viewBox="0 0 24 24" className="size-10 text-leaf sm:size-12 [@media(max-height:640px)]:size-7" fill="currentColor" aria-hidden>
              <path d="M20.5 3.5c-7.6.2-13.4 3.2-15.4 8.6-1 2.7-.6 5.3.6 7.2L3.5 21.5l1.1 1 2.3-2.3c1.9 1.2 4.5 1.5 7.1.6 5.4-2 8.4-7.9 8.6-15.4l.1-1.9-2.2 0zM8.6 17.9l7.2-7.2-1.1-1.1-7.2 7.2c-.6-1.3-.7-2.9-.1-4.6C9 8.3 13.6 5.8 19.5 5.6c-.2 5.9-2.7 10.5-6.6 12-1.6.7-3.2.6-4.3.3z" />
            </svg>
          </span>
          <p className="mt-4 font-display text-4xl font-medium tracking-tight sm:text-5xl [@media(max-height:640px)]:mt-2 [@media(max-height:640px)]:text-3xl">El Mercadito</p>
          <p className="mt-1 text-[0.7rem] font-semibold tracking-[0.25em] text-snow/50 uppercase">Leamington</p>
        </div>
        <div className="welcome-text mt-10 grid gap-5 [@media(max-height:640px)]:mt-6 [@media(max-height:640px)]:gap-3">
          <div lang="en">
            <h1 id="welcome-en" className="font-display text-2xl font-medium sm:text-3xl">{dict.en.welcomeTitle}</h1>
            <p className="mt-1 text-snow/70">{dict.en.welcomeQuestion}</p>
          </div>
          <div className="mx-auto h-px w-16 bg-snow/20" aria-hidden />
          <div lang="es">
            <p className="font-display text-2xl font-medium sm:text-3xl">{dict.es.welcomeTitle}</p>
            <p className="mt-1 text-snow/70">{dict.es.welcomeQuestion}</p>
          </div>
        </div>
        <div className="welcome-buttons mt-10 grid w-full gap-3 min-[380px]:grid-cols-2 [@media(max-height:640px)]:mt-6">
          <button ref={first} lang="en" onClick={() => onChoose("en")} className="min-h-14 rounded-full bg-snow px-6 text-base font-bold tracking-wide text-ink transition hover:bg-linen focus-visible:ring-4 focus-visible:ring-leaf/60" data-testid="welcome-en">
            ENGLISH
          </button>
          <button lang="es" onClick={() => onChoose("es")} className="min-h-14 rounded-full bg-leaf px-6 text-base font-bold tracking-wide text-white transition hover:brightness-110 focus-visible:ring-4 focus-visible:ring-snow/60" data-testid="welcome-es">
            ESPAÑOL
          </button>
        </div>
      </div>
    </div>
  );
}
