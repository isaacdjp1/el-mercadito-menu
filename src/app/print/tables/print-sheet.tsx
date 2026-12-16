"use client";
import { useEffect, useState } from "react";
import { qrDataUrl, tableUrl } from "@/lib/client/qr";
import { Wordmark } from "@/components/ui";

export function PrintSheet({ base, tables }: { base: string; tables: { id: string; name: string; code: string; active: boolean }[] }) {
  const [qrs, setQrs] = useState<Record<string, string>>({});
  useEffect(() => {
    (async () => {
      const out: Record<string, string> = {};
      for (const t of tables) out[t.id] = await qrDataUrl(tableUrl(base, t.code), 600);
      setQrs(out);
    })();
  }, [base, tables]);
  const ready = Object.keys(qrs).length === tables.length;

  return (
    <main className="mx-auto max-w-5xl p-6 print:p-0">
      <div className="no-print mb-6 flex items-center justify-between">
        <p className="text-sm text-ink-3">
          {tables.length} QR card{tables.length === 1 ? "" : "s"} · 2 per page (A4 / Letter)
        </p>
        <button className="btn-primary" disabled={!ready} onClick={() => window.print()}>
          🖨 Print
        </button>
      </div>
      <div className="grid grid-cols-2 gap-6 print:gap-0">
        {tables.map((t) => (
          <section key={t.id} className="flex break-inside-avoid flex-col items-center rounded-3xl border border-line bg-snow p-8 text-center print:h-[50vh] print:rounded-none print:border-dashed">
            <Wordmark className="text-2xl" />
            <p className="eyebrow mt-1">Leamington · Dine-in</p>
            <h2 className="mt-4 font-display text-5xl font-medium">{t.name}</h2>
            {qrs[t.id] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qrs[t.id]} alt="" className="mt-5 aspect-square w-3/4 max-w-[300px]" />
            ) : (
              <div className="mt-5 aspect-square w-3/4 max-w-[300px] animate-pulse bg-paper" />
            )}
            <p className="mt-4 font-semibold">Scan to order · Escanea para pedir</p>
            <p className="text-sm text-ink-3">Pay at the counter · Paga en el mostrador</p>
            {!t.active && <p className="no-print mt-2 text-xs font-bold text-st-cancel">Currently deactivated</p>}
          </section>
        ))}
      </div>
    </main>
  );
}
