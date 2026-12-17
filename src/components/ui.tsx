"use client";
import { ORDER_TYPE_LABEL, orderTypeBilingual, type OrderType } from "@/lib/order-type";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Status } from "@/lib/types";
import { moneyParts } from "@/lib/config";

const STATUS_STYLE: Record<Status, string> = {
  NEW: "bg-st-new-bg text-st-new ring-st-new/25",
  ACCEPTED: "bg-st-acc-bg text-st-acc ring-st-acc/25",
  PREPARING: "bg-st-prep-bg text-st-prep ring-st-prep/25",
  READY: "bg-st-ready-bg text-st-ready ring-st-ready/30",
  COMPLETED: "bg-st-done-bg text-st-done ring-st-done/20",
  CANCELLED: "bg-st-cancel-bg text-st-cancel ring-st-cancel/25",
};
const STATUS_DOT: Record<Status, string> = {
  NEW: "bg-st-new",
  ACCEPTED: "bg-st-acc",
  PREPARING: "bg-st-prep",
  READY: "bg-st-ready",
  COMPLETED: "bg-st-done",
  CANCELLED: "bg-st-cancel",
};
export const STATUS_BORDER: Record<Status, string> = {
  NEW: "border-t-st-new",
  ACCEPTED: "border-t-st-acc",
  PREPARING: "border-t-st-prep",
  READY: "border-t-st-ready",
  COMPLETED: "border-t-st-done",
  CANCELLED: "border-t-st-cancel",
};

/** BAR QR orders: "Takeaway / Para Llevar" (stands out) or "For Here / Para Aquí". `lang` = one language only (customers). */
export function OrderTypeBadge({ type, lang, big }: { type: OrderType | null | undefined; lang?: "en" | "es"; big?: boolean }) {
  if (!type) return null;
  const label = lang ? ORDER_TYPE_LABEL[lang][type] : orderTypeBilingual(type);
  return (
    <span
      data-testid="order-type-badge"
      data-type={type}
      className={`inline-flex max-w-full items-center gap-1 rounded-full font-bold ring-1 ring-inset ${
        type === "TAKEAWAY" ? "bg-amber-100 text-amber-900 ring-amber-300" : "bg-leaf-l text-leaf-dp ring-leaf/40"
      } ${big ? "px-3 py-1 text-sm" : "px-2 py-0.5 text-[0.7rem]"}`}
    >
      <span aria-hidden>{type === "TAKEAWAY" ? "🛍" : "🍽"}</span>
      <span className="min-w-0 break-words">{label}</span>
    </span>
  );
}

export function StatusPill({ status, label, big }: { status: Status; label?: string; big?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-semibold tracking-wide uppercase ring-1 ring-inset ${STATUS_STYLE[status]} ${
        big ? "px-3 py-1 text-xs" : "px-2 py-0.5 text-[0.65rem]"
      }`}
    >
      <span className={`size-1.5 rounded-full ${STATUS_DOT[status]} ${status === "NEW" || status === "PREPARING" ? "animate-pulse" : ""}`} />
      {label ?? status}
    </span>
  );
}

export function StationBadge({ station }: { station: "KITCHEN" | "BARISTA" }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.65rem] font-bold tracking-wider uppercase ${
        station === "KITCHEN" ? "bg-amber-100 text-amber-800" : "bg-stone-800 text-stone-50"
      }`}
    >
      {station === "KITCHEN" ? "🍳 Kitchen" : "☕ Barista"}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  // Rendered into <body>: a parent's colours, transforms or overflow can never restyle or clip it.
  return createPortal(
    // Never wider than the screen (12 px margins), centred, scrolls inside, clear of notches / home bar.
    <div
      className="animate-fade fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-ink/40 px-3 pt-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur-[2px] sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        className={`animate-sheet max-h-full w-full max-w-[calc(100vw-24px)] overflow-x-hidden overflow-y-auto overscroll-contain rounded-3xl bg-snow text-ink shadow-2xl sm:max-h-[92vh] ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"}`}
        onClick={(e) => e.stopPropagation()}
      >
        {title !== undefined && (
          <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-snow/95 px-5 py-4 backdrop-blur sm:px-6">
            <h2 className="min-w-0 font-display text-xl font-medium break-words">{title}</h2>
            <button onClick={onClose} className="grid size-10 shrink-0 place-items-center rounded-full hover:bg-paper" aria-label="Close">
              ✕
            </button>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${checked ? "bg-leaf" : "bg-crema"}`}
    >
      <span className={`inline-block size-5 rounded-full bg-white shadow transition ${checked ? "translate-x-5.5" : "translate-x-0.5"}`} />
    </button>
  );
}

export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-display font-medium tracking-tight ${className}`}>
      <svg viewBox="0 0 24 24" className="size-[1.1em] text-leaf" fill="currentColor" aria-hidden>
        <path d="M20.5 3.5c-7.6.2-13.4 3.2-15.4 8.6-1 2.7-.6 5.3.6 7.2L3.5 21.5l1.1 1 2.3-2.3c1.9 1.2 4.5 1.5 7.1.6 5.4-2 8.4-7.9 8.6-15.4l.1-1.9-2.2 0zM8.6 17.9l7.2-7.2-1.1-1.1-7.2 7.2c-.6-1.3-.7-2.9-.1-4.6C9 8.3 13.6 5.8 19.5 5.6c-.2 5.9-2.7 10.5-6.6 12-1.6.7-3.2.6-4.3.3z" />
      </svg>
      El Mercadito
    </span>
  );
}

export function Spinner() {
  return <span className="inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent" />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-line px-6 py-10 text-center text-sm text-ink-3">{children}</div>;
}

/**
 * A large money figure (dashboard tiles): the amount never breaks, and "CAD"
 * is set smaller after it, dropping to the next line only when a tile is too
 * narrow for both.
 */
export function Money({ cents, lang = "en" }: { cents: number; lang?: "en" | "es" }) {
  const { amount, currency } = moneyParts(cents, lang);
  return (
    <span className="tabular-nums" data-testid="money">
      <span className="whitespace-nowrap">{amount}</span> <span className="text-[0.55em] font-semibold tracking-wide opacity-70">{currency}</span>
    </span>
  );
}
