/**
 * Seeds a Supabase project with the published El Mercadito menu, extras and
 * starter tables (infrastructure use; optional).
 *
 *   npm run seed:supabase
 *
 * Not needed for a normal launch: the initial setup at /setup loads the
 * menu and tables and creates the two Boss accounts from the website.
 * Reads the Supabase variables (see src/lib/supabase-env.ts) from .env.local.
 * Safe to re-run: menu, extras and tables are only inserted when empty.
 */
import { createClient } from "@supabase/supabase-js";
import { readSupabaseEnv } from "../src/lib/supabase-env";
import { seedRestaurantIfEmpty } from "../src/lib/seed/supabase-seed";

const env = readSupabaseEnv();
if (!env) {
  console.error("Supabase is not configured: set the URL, public key and secret key (see .env.example).");
  process.exit(1);
}
const sb = createClient(env.url, env.serviceKey, { auth: { persistSession: false } });
const tablesArg = Number(process.argv.find((a) => a.startsWith("--tables="))?.split("=")[1] ?? 6);

async function main() {
  const r = await seedRestaurantIfEmpty(sb, { starterTables: tablesArg });
  console.log(r.menu ? `✓ Menu: ${r.categories} categories, ${r.products} products` : "• Menu already present — skipped");
  console.log(r.extras ? "✓ Extras" : "• Extras already present — skipped");
  console.log(r.tables ? `✓ Tables: ${r.tables}` : "• Tables already present — skipped");

  // Boss accounts are never created here: the initial setup at /setup creates
  // exactly two, together, so the restaurant can't start with only one.
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
