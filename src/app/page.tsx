import Link from "next/link";
import { Wordmark } from "@/components/ui";
import { isDemoMode } from "@/lib/server/env";
import { db } from "@/lib/server/db";
import { RESTAURANT } from "@/lib/config";
import { redirect } from "next/navigation";
import { setupNeeded } from "@/lib/server/setup";

export default async function Home() {
  // First visit after installation: no Boss account yet → initial setup.
  if ((await setupNeeded()) === true) redirect("/setup");
  const demo = isDemoMode();
  const tables = demo ? await db().select("dining_tables", { archived_at: null, active: true }, { order: [{ col: "number" }], limit: 12 }) : [];
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col px-6 py-8">
      <header className="flex items-center justify-between">
        <Wordmark className="text-xl" />
        <Link href="/login" className="btn-ghost btn-sm">
          Staff sign in
        </Link>
      </header>

      <section className="my-auto py-16">
        <p className="eyebrow text-leaf">Leamington, Ontario · Dine-in</p>
        <h1 className="mt-3 font-display text-6xl leading-[0.95] font-medium tracking-tight sm:text-7xl">
          Scan. Order.
          <br />
          <span className="text-leaf">Stay seated.</span>
        </h1>
        <p className="mt-5 max-w-md text-lg text-ink-3">
          Scan the QR code on your table to see the menu and order in English or Spanish. Pay at the counter when you&apos;re done.
        </p>
        <p className="mt-8 text-sm text-ink-4">
          {RESTAURANT.address} · {RESTAURANT.phone}
        </p>
      </section>

      {demo && (
        <section className="rounded-2xl border border-dashed border-st-new/40 bg-st-new-bg/50 p-5">
          <p className="text-xs font-bold tracking-widest text-st-new uppercase">Demo mode</p>
          <p className="mt-1 text-sm text-ink-2">
            No Supabase credentials are configured, so this instance runs on a local demo database seeded with the real menu. Try a table:
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {tables.map((t) => (
              <Link key={t.id} href={`/menu?table=${t.code}`} className="btn-ghost btn-sm">
                {t.name}
              </Link>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
