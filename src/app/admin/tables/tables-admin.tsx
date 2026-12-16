"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import JSZip from "jszip";
import type { RealtimeConfig } from "@/lib/server/env";
import type { DiningTable, Status } from "@/lib/types";
import { api, clock, useLive } from "@/lib/client/hooks";
import { downloadBlob, fileSafe, qrDataUrl, tableCardPng, tableUrl } from "@/lib/client/qr";
import { Modal, StatusPill, Toggle } from "@/components/ui";
import { PageHeader } from "../shell";

type Row = DiningTable & {
  active_orders: { id: string; order_number: number; status: Status; created_at: string }[];
  orders_today: number;
  last_order_at: string | null;
};

export function TablesAdmin({ realtime }: { realtime: RealtimeConfig }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [base, setBase] = useState("");
  const [qrs, setQrs] = useState<Record<string, string>>({});
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [archiving, setArchiving] = useState<Row | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api<{ tables: Row[]; baseUrl: string }>("/api/admin/tables");
    setRows(r.tables);
    setBase(r.baseUrl);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useLive(realtime, ["orders", "dining_tables"], load);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const missing = rows.filter((r) => !qrs[r.code]);
      if (!missing.length || !base) return;
      const next: Record<string, string> = {};
      for (const r of missing) next[r.code] = await qrDataUrl(tableUrl(base, r.code), 300);
      if (!cancelled) setQrs((q) => ({ ...q, ...next }));
    })();
    return () => {
      cancelled = true;
    };
  }, [rows, base, qrs]);

  const add = async () => {
    setBusy(true);
    try {
      await api("/api/admin/tables", { method: "POST", json: { count } });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const patch = async (id: string, body: Partial<DiningTable>) => {
    try {
      await api(`/api/admin/tables/${id}`, { method: "PATCH", json: body });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const downloadAll = async () => {
    setBusy(true);
    const zip = new JSZip();
    for (const r of rows) zip.file(`${String(r.number).padStart(2, "0")}-${fileSafe(r.name)}.png`, await tableCardPng(r.name, tableUrl(base, r.code)));
    zip.file(
      "tables.csv",
      "number,name,active,url\n" + rows.map((r) => `${r.number},"${r.name.replace(/"/g, '""')}",${r.active},${tableUrl(base, r.code)}`).join("\n"),
    );
    downloadBlob(await zip.generateAsync({ type: "blob" }), "el-mercadito-table-qr-codes.zip");
    setBusy(false);
  };

  const withOrders = rows.filter((r) => r.active_orders.length).length;

  return (
    <>
      <PageHeader
        eyebrow={`${rows.length} tables · ${rows.filter((r) => r.active).length} active · ${withOrders} with open orders`}
        title="Tables & QR codes"
        actions={
          <>
            <Link href="/print/tables" target="_blank" className="btn-ghost">
              🖨 Print all
            </Link>
            <button className="btn-ghost" onClick={downloadAll} disabled={busy || !rows.length}>
              ⬇ Download all (ZIP)
            </button>
            <div className="flex items-center gap-1 rounded-full border border-line bg-white p-1">
              <input
                type="number"
                min={1}
                max={50}
                value={count}
                onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                className="w-14 bg-transparent text-center text-sm font-semibold outline-none"
                aria-label="How many tables to add"
              />
              <button className="btn-leaf" onClick={add} disabled={busy}>
                + Add {count === 1 ? "table" : `${count} tables`}
              </button>
            </div>
          </>
        }
      />
      {error && (
        <p className="mb-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel" onClick={() => setError(null)}>
          {error}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {rows.map((r) => (
          <article key={r.id} className={`card flex flex-col overflow-hidden ${!r.active ? "opacity-60" : ""} ${r.active_orders.length ? "ring-2 ring-leaf" : ""}`}>
            <div className="flex items-start justify-between gap-3 p-5 pb-0">
              <div>
                <p className="eyebrow">No. {r.number}</p>
                <h2 className="font-display text-2xl font-medium">{r.name}</h2>
              </div>
              <Toggle checked={r.active} onChange={(v) => patch(r.id, { active: v })} label={`${r.name} active`} />
            </div>
            <div className="flex gap-4 p-5">
              {qrs[r.code] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qrs[r.code]} alt={`QR for ${r.name}`} className="size-28 rounded-lg border border-line" />
              ) : (
                <div className="size-28 animate-pulse rounded-lg bg-paper" />
              )}
              <div className="min-w-0 flex-1 text-sm">
                {r.active_orders.length ? (
                  <ul className="space-y-1">
                    {r.active_orders.map((o) => (
                      <li key={o.id}>
                        <Link href={`/admin/orders/${o.id}`} className="flex items-center justify-between gap-2 hover:underline">
                          <span className="font-semibold">#{o.order_number}</span>
                          <StatusPill status={o.status} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-ink-3">{r.active ? "No open orders" : "Deactivated — QR shows a notice"}</p>
                )}
                <p className="mt-2 text-xs text-ink-4">
                  {r.orders_today} orders today{r.last_order_at && ` · last ${clock(r.last_order_at)}`}
                </p>
                <p className="mt-1 truncate font-mono text-[0.65rem] text-ink-4" title={tableUrl(base, r.code)}>
                  /menu?table={r.code}
                </p>
              </div>
            </div>
            <div className="mt-auto flex flex-wrap gap-2 border-t border-line p-3">
              <button className="btn-ghost btn-sm" onClick={async () => downloadBlob(await tableCardPng(r.name, tableUrl(base, r.code)), `${fileSafe(r.name)}-qr.png`)}>
                ⬇ PNG
              </button>
              <Link href={`/print/tables?ids=${r.id}`} target="_blank" className="btn-ghost btn-sm">
                🖨 Print
              </Link>
              <a href={tableUrl(base, r.code)} target="_blank" className="btn-ghost btn-sm" rel="noreferrer">
                Open ↗
              </a>
              <button className="btn-ghost btn-sm" onClick={() => setEditing(r)}>
                Rename
              </button>
              <button className="btn-danger btn-sm ml-auto" onClick={() => setArchiving(r)}>
                Remove
              </button>
            </div>
          </article>
        ))}
      </div>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Rename ${editing?.name ?? ""}`}>
        {editing && (
          <form
            className="grid gap-4 p-6"
            onSubmit={async (e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get("name") || "").trim();
              if (name) await patch(editing.id, { name });
              setEditing(null);
            }}
          >
            <label>
              <span className="label">Table name</span>
              <input name="name" className="input" defaultValue={editing.name} maxLength={40} autoFocus />
            </label>
            <p className="text-xs text-ink-3">The QR code stays the same — printed codes keep working after a rename.</p>
            <button className="btn-primary">Save</button>
          </form>
        )}
      </Modal>

      <Modal open={!!archiving} onClose={() => setArchiving(null)} title={`Remove ${archiving?.name ?? ""}?`}>
        {archiving && (
          <div className="grid gap-4 p-6">
            <p className="text-sm text-ink-2">
              The table is hidden from this list and its QR code stops taking orders. Its order history is kept and still appears in Orders. Table numbers are
              never reused.
            </p>
            {archiving.active_orders.length > 0 && (
              <p className="rounded-xl bg-st-new-bg p-3 text-sm text-st-new">This table has {archiving.active_orders.length} open order(s). They will continue normally.</p>
            )}
            <div className="flex gap-2">
              <button className="btn-ghost flex-1" onClick={() => setArchiving(null)}>
                Keep it
              </button>
              <button
                className="btn flex-1 bg-st-cancel text-white"
                onClick={async () => {
                  await api(`/api/admin/tables/${archiving.id}`, { method: "DELETE" });
                  setArchiving(null);
                  load();
                }}
              >
                Remove table
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
