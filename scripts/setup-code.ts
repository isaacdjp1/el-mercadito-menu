/**
 * Issues a new one-time code for the initial setup at /setup.
 * INFRASTRUCTURE ONLY — never part of running the restaurant.
 *
 *   npm run setup:code
 *
 * Works only while the setup is still open (no Boss account exists yet).
 * Stores just the SHA-256 of the code in Supabase; the code is printed here
 * once and never saved anywhere. Any earlier code stops working.
 */
import { createClient } from "@supabase/supabase-js";
import { readSupabaseEnv } from "../src/lib/supabase-env";
import { generateSetupCode, hashSetupCode, SETUP_CODE_TTL_DAYS } from "../src/lib/setup-code";

async function main() {
  const env = readSupabaseEnv();
  if (!env) throw new Error("Supabase is not configured (see .env.example).");
  const sb = createClient(env.url, env.serviceKey, { auth: { persistSession: false } });
  const { data: row, error } = await sb.from("initial_setup").select("completed_at").eq("id", 1).maybeSingle();
  if (error) throw new Error(`initial_setup: ${error.message} (apply migration 20261221000000_initial_setup.sql first)`);
  const { count } = await sb.from("employees").select("id", { count: "exact", head: true }).eq("role", "ADMIN");
  if (row?.completed_at || count) {
    console.log("The initial setup is already complete — no code issued. Bosses manage accounts in the app.");
    return;
  }
  const code = generateSetupCode();
  const expires = new Date(Date.now() + SETUP_CODE_TTL_DAYS * 86400_000).toISOString();
  const { error: upErr } = await sb
    .from("initial_setup")
    .upsert({ id: 1, code_hash: hashSetupCode(code), code_expires_at: expires, failed_attempts: 0, locked_until: null, updated_at: new Date().toISOString() });
  if (upErr) throw new Error(upErr.message);
  console.log(`Setup code (valid ${SETUP_CODE_TTL_DAYS} days, shown once): ${code}`);
  console.log("Open the website's /setup page and enter it there. Don't send it by chat or email.");
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
