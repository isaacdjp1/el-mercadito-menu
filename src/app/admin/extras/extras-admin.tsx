"use client";
import { useCallback, useEffect, useState } from "react";
import type { Extra, MenuData, Station } from "@/lib/types";
import { formatCents } from "@/lib/config";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Modal, Spinner, StationBadge, Toggle } from "@/components/ui";
import { PageHeader } from "../shell";

type Row = Extra & { product_ids: string[]; category_ids: string[] };
const toDollars = (c: number) => (c / 100).toFixed(2);
const toCents = (s: string) => Math.round(parseFloat(s.replace(/[^0-9.]/g, "") || "0") * 100);

export function ExtrasAdmin() {
  const { lang, s } = useStaffLang();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [menu, setMenu] = useState<MenuData | null>(null);
  const [edit, setEdit] = useState<Partial<Row> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [x, m] = await Promise.all([
      api<{ extras: Row[] }>("/api/admin/extras"),
      api<{ menu: MenuData }>("/api/admin/menu"),
    ]);
    setRows(x.extras);
    setMenu(m.menu);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  const name = (x: { name_en: string; name_es: string }) => (lang === "es" ? x.name_es : x.name_en);
  const body = (r: Partial<Row>) => ({
    name_en: r.name_en,
    name_es: r.name_es,
    description_en: r.description_en || null,
    description_es: r.description_es || null,
    quantity_included: r.quantity_included ?? 1,
    unit_en: r.unit_en || null,
    unit_es: r.unit_es || null,
    price_cents: r.price_cents ?? 0,
    image_url: r.image_url || null,
    station: r.station ?? "KITCHEN",
    available: r.available ?? true,
    sold_standalone: r.sold_standalone ?? true,
    product_ids: r.product_ids ?? [],
    category_ids: r.category_ids ?? [],
  });

  if (!rows || !menu) return <p className="text-ink-3">{s.common.loading}</p>;
  const products = menu.categories.flatMap((c) => c.products);

  return (
    <>
      <PageHeader
        eyebrow={`${rows.length} · ${rows.filter((r) => !r.available).length} ${s.common.outOfStock.toLowerCase()}`}
        title={s.extras.title}
        actions={
          <button
            className="btn-leaf"
            onClick={() => setEdit({ available: true, sold_standalone: true, station: "KITCHEN", quantity_included: 1, price_cents: 0, product_ids: [], category_ids: [] })}
          >
            {s.extras.add}
          </button>
        }
      />
      <p className="-mt-4 mb-6 max-w-2xl text-sm text-ink-3">{s.extras.intro}</p>
      {flash && (
        <p className="mb-4 rounded-xl bg-leaf-l p-3 text-sm text-leaf-dp" role="status">
          {flash}
        </p>
      )}
      {error && <p className="mb-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}

      {rows.length === 0 ? (
        <p className="card p-8 text-center text-ink-3">{s.extras.none}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => (
            <article key={r.id} className={`card flex flex-col p-5 ${r.available ? "" : "bg-paper"}`}>
              <div className="flex items-start gap-4">
                {r.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={r.image_url} alt="" className={`size-16 shrink-0 rounded-xl object-cover ${r.available ? "" : "grayscale"}`} />
                ) : (
                  <div className="grid size-16 shrink-0 place-items-center rounded-xl bg-linen font-display text-2xl text-ink-4">{r.name_en.slice(0, 1)}</div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-display text-xl font-medium">{name(r)}</p>
                  <p className="text-sm text-ink-3">{s.extras.orderOf(r.quantity_included, (lang === "es" ? r.unit_es : r.unit_en) || "")}</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{formatCents(r.price_cents, lang)}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
                <StationBadge station={r.station} />
                <span className="rounded-full bg-paper px-2 py-0.5 font-semibold">{r.sold_standalone ? s.extras.standalone : s.extras.attachOnly}</span>
                {!r.available && <span className="rounded-full bg-ink-3 px-2 py-0.5 font-bold tracking-wider text-snow uppercase">{s.common.outOfStock}</span>}
              </div>
              <p className="mt-3 text-xs text-ink-3">
                <span className="font-semibold">{s.extras.appliesTo}:</span>{" "}
                {[
                  ...r.category_ids.map((id) => menu.categories.find((c) => c.id === id)).filter(Boolean).map((c) => `${name(c!)} (${s.extras.categories.toLowerCase()})`),
                  ...r.product_ids.map((id) => products.find((p) => p.id === id)).filter(Boolean).map((p) => name(p!)),
                ].join(", ") || s.common.none}
              </p>
              <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Toggle
                    checked={r.available}
                    label={`${r.name_en} ${s.common.available}`}
                    onChange={(v) => run(() => api(`/api/admin/extras/${r.id}`, { method: "PATCH", json: body({ ...r, available: v }) }))}
                  />
                  {r.available ? s.common.available : s.common.outOfStock}
                </label>
                <button className="btn-ghost btn-sm" onClick={() => setEdit(r)}>
                  {s.common.edit}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {edit && (
        <ExtraEditor
          x={edit}
          menu={menu}
          error={error}
          onClose={() => setEdit(null)}
          onSave={async (b) => {
            const ok = await run(() =>
              edit.id ? api(`/api/admin/extras/${edit.id}`, { method: "PATCH", json: b }) : api("/api/admin/extras", { method: "POST", json: b }),
            );
            if (ok) setEdit(null);
          }}
          toBody={body}
          onDelete={
            edit.id
              ? async () => {
                  setFlash(null);
                  let res: { archived: boolean } | null = null;
                  const ok = await run(async () => {
                    res = await api<{ archived: boolean }>(`/api/admin/extras/${edit.id}`, { method: "DELETE" });
                  });
                  if (ok) {
                    setEdit(null);
                    setFlash((res as { archived: boolean } | null)?.archived ? s.extras.archived : s.extras.deleted);
                  }
                }
              : undefined
          }
        />
      )}
    </>
  );
}

function ExtraEditor({
  x,
  menu,
  error,
  onClose,
  onSave,
  onDelete,
  toBody,
}: {
  x: Partial<Row>;
  menu: MenuData;
  error: string | null;
  onClose: () => void;
  onSave: (b: object) => void;
  onDelete?: () => void;
  toBody: (r: Partial<Row>) => object;
}) {
  const { lang, s } = useStaffLang();
  const [f, setF] = useState<Partial<Row>>(x);
  const [price, setPrice] = useState(toDollars(x.price_cents ?? 0));
  const [uploading, setUploading] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const set = <K extends keyof Row>(k: K, v: Row[K]) => setF((y) => ({ ...y, [k]: v }));
  const toggleIn = (k: "product_ids" | "category_ids", id: string) =>
    setF((y) => ({ ...y, [k]: (y[k] ?? []).includes(id) ? (y[k] ?? []).filter((z) => z !== id) : [...(y[k] ?? []), id] }));
  const name = (o: { name_en: string; name_es: string }) => (lang === "es" ? o.name_es : o.name_en);

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await api<{ url: string }>("/api/admin/upload", { method: "POST", body: fd });
      set("image_url", r.url);
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={x.id ? `${s.common.edit} ${x.name_en}` : s.extras.add.replace("+ ", "")} wide>
      <form
        className="grid gap-5 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(toBody({ ...f, price_cents: toCents(price) }));
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="label">{s.common.nameEn}</span>
            <input className="input" required value={f.name_en ?? ""} onChange={(e) => set("name_en", e.target.value)} />
          </label>
          <label>
            <span className="label">{s.common.nameEs}</span>
            <input className="input" required value={f.name_es ?? ""} onChange={(e) => set("name_es", e.target.value)} />
          </label>
          <label>
            <span className="label">{s.common.descEn}</span>
            <textarea className="input" rows={2} value={f.description_en ?? ""} onChange={(e) => set("description_en", e.target.value)} />
          </label>
          <label>
            <span className="label">{s.common.descEs}</span>
            <textarea className="input" rows={2} value={f.description_es ?? ""} onChange={(e) => set("description_es", e.target.value)} />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-4">
          <label>
            <span className="label">{s.extras.quantityIncluded}</span>
            <input className="input tabular-nums" type="number" min={1} max={100} required value={f.quantity_included ?? 1} onChange={(e) => set("quantity_included", Number(e.target.value))} />
          </label>
          <label>
            <span className="label">{s.extras.unitEn}</span>
            <input className="input" value={f.unit_en ?? ""} onChange={(e) => set("unit_en", e.target.value)} />
          </label>
          <label>
            <span className="label">{s.extras.unitEs}</span>
            <input className="input" value={f.unit_es ?? ""} onChange={(e) => set("unit_es", e.target.value)} />
          </label>
          <label>
            <span className="label">{s.common.price}</span>
            <div className="relative">
              <span className="absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-3">$</span>
              <input
                className="input pl-7 tabular-nums"
                inputMode="decimal"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                onBlur={() => setPrice(toDollars(toCents(price)))}
              />
            </div>
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <span className="label">{s.common.station}</span>
            <div className="grid grid-cols-2 gap-2">
              {(["KITCHEN", "BARISTA"] as Station[]).map((st) => (
                <button
                  type="button"
                  key={st}
                  onClick={() => set("station", st)}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${f.station === st ? "border-ink bg-ink text-snow" : "border-line bg-white"}`}
                >
                  {st === "KITCHEN" ? `🍳 ${s.common.kitchen}` : `☕ ${s.common.barista}`}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="label">{s.common.photo}</span>
            <div className="flex items-center gap-3">
              {f.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={f.image_url} alt="" className="size-14 rounded-xl object-cover" />
              ) : (
                <div className="grid size-14 place-items-center rounded-xl bg-paper text-[0.65rem] text-ink-4">{s.common.noPhoto}</div>
              )}
              <label className="btn-ghost btn-sm cursor-pointer">
                {uploading ? <Spinner /> : s.common.uploadPhoto}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
              </label>
              {f.image_url && (
                <button type="button" className="btn-ghost btn-sm" onClick={() => set("image_url", null)}>
                  {s.common.removePhoto}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid gap-3">
          <label className="flex items-center gap-3 text-sm font-medium">
            <Toggle checked={f.available ?? true} onChange={(v) => set("available", v)} /> {s.common.available}
          </label>
          <label className="flex items-center gap-3 text-sm font-medium">
            <Toggle checked={f.sold_standalone ?? true} onChange={(v) => set("sold_standalone", v)} /> {s.extras.soldStandalone}
          </label>
        </div>

        <div>
          <span className="label">{s.extras.appliesTo}</span>
          <p className="mb-2 text-xs text-ink-3">{s.extras.appliesHelp}</p>
          <p className="mb-1.5 text-xs font-semibold text-ink-3">{s.extras.categories}</p>
          <div className="flex flex-wrap gap-2">
            {menu.categories.map((c) => {
              const on = f.category_ids?.includes(c.id);
              return (
                <button
                  type="button"
                  key={c.id}
                  aria-pressed={on}
                  onClick={() => toggleIn("category_ids", c.id)}
                  className={`rounded-full border px-3 py-1.5 text-sm ${on ? "border-leaf bg-leaf-l font-semibold text-leaf-dp" : "border-line bg-white"}`}
                >
                  {on ? "✓ " : ""}
                  {name(c)}
                </button>
              );
            })}
          </div>
          <p className="mt-3 mb-1.5 text-xs font-semibold text-ink-3">{s.extras.products}</p>
          <div className="max-h-56 space-y-3 overflow-y-auto rounded-xl border border-line p-3">
            {menu.categories.map((c) => (
              <div key={c.id}>
                <p className="mb-1 text-[0.65rem] font-bold tracking-widest text-ink-4 uppercase">{name(c)}</p>
                <div className="flex flex-wrap gap-1.5">
                  {c.products.map((p) => {
                    const on = f.product_ids?.includes(p.id);
                    const viaCat = f.category_ids?.includes(c.id);
                    return (
                      <button
                        type="button"
                        key={p.id}
                        disabled={viaCat}
                        aria-pressed={on || viaCat}
                        onClick={() => toggleIn("product_ids", p.id)}
                        className={`rounded-full border px-2.5 py-1 text-xs disabled:opacity-50 ${
                          on || viaCat ? "border-leaf bg-leaf-l font-semibold text-leaf-dp" : "border-line bg-white"
                        }`}
                      >
                        {on || viaCat ? "✓ " : ""}
                        {name(p)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-5">
          {onDelete &&
            (confirmDel ? (
              <>
                <span className="max-w-sm text-sm text-st-cancel">{s.extras.deleteConfirm}</span>
                <button type="button" className="btn-danger btn-sm" onClick={onDelete}>
                  {s.products.yesDelete}
                </button>
              </>
            ) : (
              <button type="button" className="btn-danger" onClick={() => setConfirmDel(true)}>
                {s.common.delete}
              </button>
            ))}
          <button type="button" className="btn-ghost ml-auto" onClick={onClose}>
            {s.common.cancel}
          </button>
          <button className="btn-primary">{s.common.save}</button>
        </div>
      </form>
    </Modal>
  );
}
