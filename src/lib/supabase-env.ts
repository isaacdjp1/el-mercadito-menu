/**
 * Reads the Supabase connection from the server environment.
 *
 * Accepts the names written by the official Supabase ↔ Vercel integration
 * (which fills them automatically when the project is connected in the
 * Vercel dashboard) as well as the names used in .env.example, so the owner
 * never has to copy keys by hand:
 *
 *   URL           NEXT_PUBLIC_SUPABASE_URL | SUPABASE_URL
 *   public key    NEXT_PUBLIC_SUPABASE_ANON_KEY | NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | SUPABASE_ANON_KEY | SUPABASE_PUBLISHABLE_KEY
 *   secret key    SUPABASE_SERVICE_ROLE_KEY | SUPABASE_SECRET_KEY   (server only, never sent to a browser)
 *
 * No "server-only" import: the request proxy uses it too. Never import it
 * from a client component.
 */
export interface SupabaseEnv {
  url: string;
  anonKey: string;
  serviceKey: string;
}

const first = (...names: string[]) => {
  for (const n of names) {
    const v = process.env[n]?.trim();
    if (v) return v;
  }
  return undefined;
};

export function readSupabaseEnv(): SupabaseEnv | null {
  const url = first("NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL");
  const anonKey = first("NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = first("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY");
  if (url && anonKey && serviceKey) return { url, anonKey, serviceKey };
  return null;
}

/** Which of the three values are present: names only, never values. */
export function supabaseEnvPresence() {
  return {
    url: !!first("NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL"),
    publicKey: !!first("NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY"),
    secretKey: !!first("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEY"),
  };
}
