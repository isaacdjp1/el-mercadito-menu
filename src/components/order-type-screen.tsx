"use client";
// BAR QR only: "For Here" or "Takeaway", asked once before the menu, in the
// language chosen on the welcome screen. Same look as the welcome screen.
import { useEffect, useRef } from "react";
import type { Dict } from "@/lib/i18n";
import type { OrderType } from "@/lib/order-type";

export function OrderTypeScreen({ t, current, onChoose, onClose }: { t: Dict; current: OrderType | null; onChoose: (v: OrderType) => void; onClose?: () => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const options: { v: OrderType; title: string; sub: string; icon: React.ReactNode }[] = [
    {
      v: "DINE_IN",
      title: t.orderTypeDineIn,
      sub: t.orderTypeDineInSub,
      icon: (
        <path d="M7 2v8a2 2 0 0 0 2 2v10h2V12a2 2 0 0 0 2-2V2h-2v7h-1V2H9v7H8V2H7zm10 0c-1.7 0-3 2.2-3 5v6h2v9h2V2h-1z" />
      ),
    },
    {
      v: "TAKEAWAY",
      title: t.orderTypeTakeaway,
      sub: t.orderTypeTakeawaySub,
      icon: <path d="M7 7V6a5 5 0 0 1 10 0v1h3l-1 15H5L4 7h3zm2 0h6V6a3 3 0 0 0-6 0v1zm-2.9 2 .8 11h10.2l.8-11H6.1z" />,
    },
  ];

  return (
    <div
      className="welcome fixed inset-0 z-[80] flex flex-col items-center overflow-y-auto overscroll-contain bg-ink px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] text-snow"
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-type-q"
      data-testid="order-type"
    >
      <div className="welcome-glow pointer-events-none absolute inset-0" aria-hidden />
      {onClose && (
        <button onClick={onClose} className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 grid size-11 place-items-center rounded-full bg-snow/10 text-lg" aria-label={t.close}>
          ✕
        </button>
      )}
      <div className="relative my-auto flex w-full max-w-md flex-col items-center text-center">
        <p className="text-[0.7rem] font-semibold tracking-[0.25em] text-snow/50 uppercase">El Mercadito · Bar</p>
        <h1 id="order-type-q" className="mt-3 font-display text-3xl font-medium text-balance sm:text-4xl">
          {t.orderTypeQuestion}
        </h1>
        <div className="mt-8 grid w-full auto-rows-fr grid-cols-1 gap-3 min-[380px]:grid-cols-2 [@media(max-height:560px)]:mt-5">
          {options.map((o, i) => (
            <button
              key={o.v}
              ref={i === 0 ? first : undefined}
              onClick={() => onChoose(o.v)}
              aria-pressed={current === o.v}
              data-testid={`order-type-${o.v}`}
              className={`flex min-h-20 min-w-0 items-center gap-4 rounded-3xl px-5 py-4 text-left ring-1 transition focus-visible:ring-4 focus-visible:ring-leaf/60 min-[380px]:flex-col min-[380px]:items-center min-[380px]:py-6 min-[380px]:text-center ${
                current === o.v ? "bg-leaf text-white ring-leaf" : "bg-snow/[0.06] ring-snow/20 hover:bg-snow/10"
              }`}
            >
              <svg viewBox="0 0 24 24" className="size-9 shrink-0" fill="currentColor" aria-hidden>
                {o.icon}
              </svg>
              <span className="min-w-0">
                <span className="block text-lg font-bold break-words">{o.title}</span>
                <span className={`block text-sm break-words ${current === o.v ? "text-white/80" : "text-snow/60"}`}>{o.sub}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
