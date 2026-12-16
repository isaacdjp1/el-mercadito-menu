import "server-only";
import { readSupabaseEnv } from "@/lib/supabase-env";

/**
 * The app runs against Supabase when all three Supabase variables are set,
 * and otherwise in DEMO mode: an in-process database seeded with the real
 * menu and demo staff, persisted to .data/demo-db.json.
 */
export function supabaseEnv() {
  return readSupabaseEnv();
}

export const isDemoMode = () => supabaseEnv() === null;

/** Public realtime config handed to client components (no secrets). */
export function realtimeConfig(): RealtimeConfig {
  const env = supabaseEnv();
  return env ? { mode: "supabase", url: env.url, anonKey: env.anonKey } : { mode: "demo" };
}

export type RealtimeConfig =
  | { mode: "demo" }
  | { mode: "supabase"; url: string; anonKey: string };

export function publicBaseUrl(requestUrl?: string) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  if (requestUrl) return new URL(requestUrl).origin;
  return "http://localhost:3000";
}
