"use client";
import { createContext, createElement, useCallback, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { dict, type Lang } from "@/lib/i18n";
import { staffDict } from "@/lib/i18n-staff";

const KEY = "em_lang";
/** Staff screens keep their own key, so a customer's choice never changes an employee's language. */
const STAFF_KEY = "em_staff_lang";
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const notify = () => listeners.forEach((f) => f());
const valid = (v: unknown): v is Lang => v === "en" || v === "es";

function read(): Lang {
  if (typeof window === "undefined") return "en";
  const saved = localStorage.getItem(KEY);
  if (valid(saved)) return saved;
  return navigator.language?.toLowerCase().startsWith("es") ? "es" : "en";
}

/** Customer language (EN/ES), remembered on the device. */
export function useLang() {
  const lang = useSyncExternalStore(subscribe, read, () => "en" as Lang);
  const setLang = useCallback((l: Lang) => {
    localStorage.setItem(KEY, l);
    document.documentElement.lang = l;
    notify();
  }, []);
  return { lang, setLang, t: dict[lang] };
}

/** Whether this browser has chosen a customer language yet (drives the first-visit welcome). */
export function useLangChosen() {
  return useSyncExternalStore(
    subscribe,
    () => valid(localStorage.getItem(KEY)),
    () => true, // server render: no welcome, so returning customers never see a flash
  );
}

/** The signed-in employee's saved language (null on sign-in pages). */
const StaffLangContext = createContext<Lang | null>(null);

/**
 * Wraps every signed-in staff screen. The employee's account preference wins
 * when a page loads, so the same person sees their language on any device,
 * and the first render already uses it (no flash of the other language).
 */
export function StaffLangProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  useEffect(() => {
    if (localStorage.getItem(STAFF_KEY) !== lang) {
      localStorage.setItem(STAFF_KEY, lang);
      notify();
    }
    document.documentElement.lang = lang;
  }, [lang]);
  return createElement(StaffLangContext.Provider, { value: lang }, children);
}

/** Staff dictionary in the employee's language; switching saves it to their account. */
export function useStaffLang() {
  const account = useContext(StaffLangContext);
  const lang = useSyncExternalStore(
    subscribe,
    () => {
      const saved = localStorage.getItem(STAFF_KEY);
      return valid(saved) ? saved : (account ?? read());
    },
    () => account ?? "en",
  );
  const setLang = useCallback(
    (l: Lang) => {
      localStorage.setItem(STAFF_KEY, l);
      document.documentElement.lang = l;
      notify();
      // Signed in: remember it on the account (best effort; the screen already switched).
      if (account)
        fetch("/api/account/preferences", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ language: l }) }).catch(() => {});
    },
    [account],
  );
  return { lang, setLang, s: staffDict[lang] };
}
