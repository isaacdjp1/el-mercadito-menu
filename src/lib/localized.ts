import type { Lang } from "./i18n";

/**
 * Display-time translation of a bilingual snapshot (menu items, modifiers and
 * extras saved on an order keep both names). Orders store canonical ids plus
 * both names, so each employee sees the same order in their own language.
 * Falls back to the other language, then to a neutral placeholder, so a
 * missing translation never hides what the customer chose.
 */
export function localized(x: { name_en?: string | null; name_es?: string | null } | null | undefined, lang: Lang): string {
  if (!x) return "—";
  const want = (lang === "es" ? x.name_es : x.name_en)?.trim();
  if (want) return want;
  const other = (lang === "es" ? x.name_en : x.name_es)?.trim();
  return other || "—";
}

/** Same for any field pair, e.g. group_name_en / group_name_es. */
export function pick(en: string | null | undefined, es: string | null | undefined, lang: Lang): string {
  return localized({ name_en: en, name_es: es }, lang);
}
