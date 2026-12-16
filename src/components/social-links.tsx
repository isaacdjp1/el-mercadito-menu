import { SOCIAL_LINKS } from "@/lib/config";

/**
 * Instagram and Facebook buttons for the public menu header. They open in a
 * new tab (noopener / noreferrer), so the customer's order stays where it is.
 */
export function SocialLinks({ lang }: { lang: "en" | "es" }) {
  const es = lang === "es";
  const btn =
    "grid size-10 shrink-0 place-items-center rounded-full text-ink-2 ring-1 ring-line transition hover:bg-paper hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-leaf";
  const ig = es ? "El Mercadito en Instagram (se abre en una pestaña nueva)" : "El Mercadito on Instagram (opens in a new tab)";
  const fb = es ? "El Mercadito en Facebook (se abre en una pestaña nueva)" : "El Mercadito on Facebook (opens in a new tab)";
  return (
    <nav className="flex items-center gap-1.5" aria-label={es ? "Redes sociales" : "Social media"}>
      <a href={SOCIAL_LINKS.instagram} target="_blank" rel="noopener noreferrer" aria-label={ig} title="Instagram" className={btn} data-testid="social-instagram">
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden>
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4.1" />
          <circle cx="17.4" cy="6.6" r="1.15" fill="currentColor" stroke="none" />
        </svg>
      </a>
      <a href={SOCIAL_LINKS.facebook} target="_blank" rel="noopener noreferrer" aria-label={fb} title="Facebook" className={btn} data-testid="social-facebook">
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="currentColor" aria-hidden>
          <path d="M13.5 21v-7.6h2.6l.4-3.1h-3v-2c0-.9.3-1.5 1.5-1.5h1.6V4.1c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.3H7.8v3.1h2.6V21h3.1z" />
        </svg>
      </a>
    </nav>
  );
}
