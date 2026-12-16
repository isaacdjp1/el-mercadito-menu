"use client";
import { useEffect, useRef, useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import type { RealtimeConfig } from "@/lib/server/env";

const isStaffPage = (path: string) => /^\/(admin|kitchen|barista|cashier|manage|time)(\/|$)/.test(path);

export async function api<T = unknown>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.json !== undefined ? { "Content-Type": "application/json", ...init?.headers } : init?.headers,
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && typeof window !== "undefined" && isStaffPage(window.location.pathname)) {
    // Session ended elsewhere (sign out everywhere, deactivation, reset, role change):
    // go back to sign-in instead of leaving a broken screen polling in the background.
    if (res.status === 401 && !url.startsWith("/api/auth/") && !url.startsWith("/api/account/")) {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
      return new Promise<T>(() => {});
    }
    if (res.status === 403 && data.code === "PASSWORD_CHANGE_REQUIRED") {
      window.location.assign("/account/password");
      return new Promise<T>(() => {});
    }
  }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & { code?: string; status?: number };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

/**
 * Calls `onChange` whenever relevant tables change.
 * Supabase mode → Supabase Realtime (postgres_changes, filtered by RLS).
 * Demo mode → Server-Sent Events from /api/events.
 * A slow safety poll runs in both modes in case a socket silently drops.
 */
export function useLive(
  config: RealtimeConfig,
  tables: string[],
  onChange: () => void,
  opts: { pollMs?: number } = {},
) {
  const cb = useRef(onChange);
  useEffect(() => {
    cb.current = onChange;
  });
  const [connected, setConnected] = useState(false);
  const key = tables.join(",");

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => cb.current(), 120);
    };
    const poll = setInterval(() => cb.current(), opts.pollMs ?? 20000);
    let cleanup = () => {};

    if (config.mode === "supabase") {
      const sb = createBrowserClient(config.url, config.anonKey);
      const ch = sb.channel(`live-${key}-${Math.random().toString(36).slice(2)}`);
      for (const t of key.split(",")) ch.on("postgres_changes", { event: "*", schema: "public", table: t }, fire);
      ch.subscribe((status) => setConnected(status === "SUBSCRIBED"));
      cleanup = () => {
        sb.removeChannel(ch);
      };
    } else {
      const watched = new Set(key.split(","));
      let es: EventSource | null = null;
      let retry: ReturnType<typeof setTimeout> | null = null;
      const open = () => {
        es = new EventSource("/api/events");
        es.onopen = () => setConnected(true);
        es.onmessage = (ev) => {
          try {
            const d = JSON.parse(ev.data);
            if (d.table && (d.table === "*" || watched.has(d.table))) fire();
          } catch {}
        };
        es.onerror = () => {
          setConnected(false);
          es?.close();
          retry = setTimeout(open, 3000);
        };
      };
      open();
      cleanup = () => {
        es?.close();
        if (retry) clearTimeout(retry);
      };
    }
    return () => {
      cleanup();
      clearInterval(poll);
      if (timer) clearTimeout(timer);
    };
  }, [config, key, opts.pollMs]);

  return connected;
}

/** Re-renders every `ms` so elapsed timers stay current. */
export function useNow(ms = 15000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

// New-order sounds live in ./sound.ts.

export function elapsed(fromIso: string, now = Date.now()) {
  const s = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 1000));
  const m = Math.floor(s / 60);
  if (m < 1) return `${s}s`;
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function clock(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: "America/Toronto" });
}
