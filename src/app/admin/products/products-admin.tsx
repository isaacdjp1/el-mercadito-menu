"use client";
import { useCallback, useEffect, useState } from "react";
import type { Category, MenuData, ModifierGroup, ModifierKind, ModifierOption, Product as ProductRow, Station } from "@/lib/types";
import { formatCents } from "@/lib/config";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { Modal, Spinner, StationBadge, Toggle } from "@/components/ui";
import { PageHeader } from "../shell";

type Product = MenuData["categories"][number]["products"][number];
type Group = ModifierGroup & { options: ModifierOption[]; excluded_option_ids?: string[] };
type Tab = "products" | "categories" | "modifiers" | "archived";

const toDollars = (c: number) => (c / 100).toFixed(2);
const toCents = (s: string) => Math.round(parseFloat(s.replace(/[^0-9.]/g, "") || "0") * 100);

export function ProductsAdmin() {
  const { lang, s } = useStaffLang();
  const [menu, setMenu] = useState<MenuData | null>(null);
  const [archived, setArchived] = useState<ProductRow[]>([]);
  const [flash, setFlash] = useState<string | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [tab, setTab] = useState<Tab>("products");
  const [cat, setCat] = useState<string>("all");
  const [editP, setEditP] = useState<Partial<Product> | null>(null);
  const [editC, setEditC] = useState<Partial<Category> | null>(null);
  const [editG, setEditG] = useState<Partial<Group> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [r, a] = await Promise.all([
      api<{ menu: MenuData; groups: Group[] }>("/api/admin/menu"),
      api<{ products: ProductRow[] }>("/api/admin/products/archived"),
    ]);
    setMenu(r.menu);
    setGroups(r.groups);
    setArchived(a.products);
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

  // Out of stock ↔ available. Never deletes; customers see it greyed out instantly.
  const quickAvail = (p: Product, available: boolean) =>
    run(() => api(`/api/admin/products/${p.id}/availability`, { method: "POST", json: { available } }));
  const quickPrice = (p: Product, cents: number) =>
    run(() => api(`/api/admin/products/${p.id}`, { method: "PATCH", json: productBody({ ...p, price_cents: cents }) }));
  const nm = (x: { name_en: string; name_es: string }) => (lang === "es" ? x.name_es : x.name_en);

  if (!menu) return <p className="text-ink-3">{s.common.loading}</p>;
  const all = menu.categories.flatMap((c) => c.products.map((p) => ({ ...p, cat: c })));
  const shown = cat === "all" ? all : all.filter((p) => p.category_id === cat);

  return (
    <>
      <PageHeader
        eyebrow={s.products.summary(all.length, all.filter((p) => !p.available).length)}
        title={s.products.title}
        actions={
          tab === "products" ? (
            <button className="btn-leaf" onClick={() => setEditP({ category_id: cat !== "all" ? cat : menu.categories[0]?.id, available: true, station: "KITCHEN", price_cents: 0, groups: [] })}>
              {s.products.newProduct}
            </button>
          ) : tab === "categories" ? (
            <button className="btn-leaf" onClick={() => setEditC({ active: true })}>
              {s.products.newCategory}
            </button>
          ) : tab === "modifiers" ? (
            <button className="btn-leaf" onClick={() => setEditG({ kind: "choice", min_select: 0, max_select: 1, options: [] })}>
              {s.products.newGroup}
            </button>
          ) : null
        }
      />

      <div className="no-scrollbar mb-6 flex max-w-full gap-1 overflow-x-auto rounded-full bg-white p-1 ring-1 ring-line sm:w-fit">
        {(["products", "categories", "modifiers", "archived"] as Tab[]).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`flex-1 shrink-0 rounded-full px-3.5 py-2 text-sm font-semibold whitespace-nowrap sm:px-4 ${tab === t ? "bg-ink text-snow" : "text-ink-3"}`}>
            {s.products.tabs[t]}
            {t === "archived" && archived.length > 0 && <span className="ml-1 tabular-nums opacity-60">({archived.length})</span>}
          </button>
        ))}
      </div>
      {flash && (
        <p className="mb-4 flex items-start gap-3 rounded-xl bg-leaf-l p-3 text-sm text-leaf-dp" role="status">
          <span className="flex-1">{flash}</span>
          <button onClick={() => setFlash(null)} aria-label={s.common.close}>
            ✕
          </button>
        </p>
      )}
      {error && <p className="mb-4 rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}

      {tab === "products" && (
        <>
          <div className="no-scrollbar mb-4 flex gap-2 overflow-x-auto">
            {[{ id: "all", name_en: s.products.all, name_es: s.products.all }, ...menu.categories].map((c) => (
              <button key={c.id} onClick={() => setCat(c.id)} className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium ${cat === c.id ? "bg-leaf text-white" : "bg-white text-ink-2 ring-1 ring-line"}`}>
                {nm(c)}
              </button>
            ))}
          </div>
          <div className="card divide-y divide-line">
            {shown.map((p) => (
              <div key={p.id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 p-4 sm:flex-nowrap ${p.available ? "" : "bg-paper"}`}>
                {p.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.image_url} alt="" className="size-14 shrink-0 rounded-xl object-cover" />
                ) : (
                  <div className="grid size-14 shrink-0 place-items-center rounded-xl bg-paper font-display text-xl text-ink-4">{p.name_en.slice(0, 1)}</div>
                )}
                <div className="min-w-0 flex-1 basis-40">
                  <p className={`font-semibold ${p.available ? "" : "text-ink-3"}`}>
                    {nm(p)} {p.name_es !== p.name_en && <span className="font-normal text-ink-4">/ {lang === "es" ? p.name_en : p.name_es}</span>}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-3">
                    <StationBadge station={p.station} />
                    <span>{nm(p.cat)}</span>
                    {p.groups.length > 0 && <span>· {p.groups.map((g) => nm(g)).join(", ")}</span>}
                    {p.popular && <span className="font-semibold text-leaf">· {s.products.popular}</span>}
                  </p>
                </div>
                <PriceCell cents={p.price_cents} title={s.products.editPrice} onSave={(c) => quickPrice(p, c)} />
                <div className="flex w-36 items-center justify-end gap-2 text-xs">
                  <span className={`font-semibold ${p.available ? "text-leaf" : "text-st-cancel"}`}>{p.available ? s.common.available : s.common.outOfStock}</span>
                  <Toggle checked={p.available} onChange={(v) => quickAvail(p, v)} label={`${p.name_en}: ${s.common.available}`} />
                </div>
                <button className="btn-ghost btn-sm" onClick={() => setEditP(p)}>
                  {s.common.edit}
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === "archived" && (
        <div className="card divide-y divide-line">
          {archived.length === 0 && <p className="p-6 text-center text-ink-3">{s.products.noArchived}</p>}
          {archived.map((p) => (
            <div key={p.id} className="flex items-center gap-4 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink-3">{nm(p)}</p>
                <p className="text-xs text-ink-4">
                  {nm(menu.categories.find((c) => c.id === p.category_id) ?? { name_en: "—", name_es: "—" })} · {formatCents(p.price_cents, lang)}
                </p>
              </div>
              <button
                className="btn-ghost btn-sm"
                onClick={async () => {
                  if (await run(() => api(`/api/admin/products/${p.id}/restore`, { method: "POST" }))) setFlash(s.products.restored(nm(p)));
                }}
              >
                {s.common.restore}
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === "categories" && (
        <div className="card divide-y divide-line">
          {menu.categories.map((c) => (
            <div key={c.id} className={`flex items-center gap-4 p-4 ${!c.active ? "opacity-50" : ""}`}>
              <span className="w-8 text-center text-ink-4 tabular-nums">{c.sort + 1}</span>
              <div className="flex-1">
                <p className="font-semibold">
                  {c.name_en} <span className="font-normal text-ink-4">/ {c.name_es}</span>
                </p>
                <p className="text-xs text-ink-3">{c.subtitle_en}</p>
              </div>
              <span className="text-sm text-ink-3">{c.products.length} products</span>
              {!c.active && <span className="text-xs font-bold text-st-cancel">Hidden</span>}
              <button className="btn-ghost btn-sm" onClick={() => setEditC(c)}>
                Edit
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === "modifiers" && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((g) => {
            const used = all.filter((p) => p.groups.some((x) => x.id === g.id));
            return (
              <div key={g.id} className="card p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-semibold">
                      {g.name_en} <span className="font-normal text-ink-4">/ {g.name_es}</span>
                    </p>
                    <p className="text-xs text-ink-3">
                      {g.kind} · {g.min_select > 0 ? "required" : "optional"} · up to {g.max_select}
                    </p>
                  </div>
                  <button className="btn-ghost btn-sm" onClick={() => setEditG(g)}>
                    Edit
                  </button>
                </div>
                <ul className="mt-3 flex flex-wrap gap-1.5">
                  {g.options.map((o) => (
                    <li key={o.id} className={`rounded-full px-2.5 py-1 text-xs ${o.archived_at ? "bg-paper text-ink-4 italic" : o.available ? "bg-paper" : "bg-st-cancel-bg text-st-cancel line-through"}`}>
                      {o.name_en}
                      {o.archived_at && " (archived)"}
                      {o.price_delta_cents > 0 && ` +${formatCents(o.price_delta_cents)}`}
                      {o.is_default && " ★"}
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs text-ink-4">Used by: {used.map((p) => p.name_en).join(", ") || "no products"}</p>
              </div>
            );
          })}
        </div>
      )}

      {editP && (
        <ProductEditor
          p={editP}
          categories={menu.categories}
          groups={groups}
          onClose={() => setEditP(null)}
          onSave={async (body) => {
            const ok = await run(() => (editP.id ? api(`/api/admin/products/${editP.id}`, { method: "PATCH", json: body }) : api("/api/admin/products", { method: "POST", json: body })));
            if (ok) setEditP(null);
          }}
          onArchive={
            editP.id
              ? async () => {
                  let res: { archived: boolean } | null = null;
                  const ok = await run(async () => {
                    res = await api<{ archived: boolean }>(`/api/admin/products/${editP.id}`, { method: "DELETE" });
                  });
                  if (ok) {
                    const label = nm(editP as Product);
                    setEditP(null);
                    setFlash((res as { archived: boolean } | null)?.archived ? s.products.archived(label) : s.products.deleted(label));
                  }
                }
              : undefined
          }
          error={error}
        />
      )}
      {editC && (
        <CategoryEditor
          c={editC}
          onClose={() => setEditC(null)}
          error={error}
          onSave={async (body) => {
            if (await run(() => (editC.id ? api(`/api/admin/categories/${editC.id}`, { method: "PATCH", json: body }) : api("/api/admin/categories", { method: "POST", json: body })))) setEditC(null);
          }}
        />
      )}
      {editG && (
        <GroupEditor
          g={editG}
          onClose={() => setEditG(null)}
          error={error}
          onSave={async (body) => {
            if (await run(() => (editG.id ? api(`/api/admin/groups/${editG.id}`, { method: "PATCH", json: body }) : api("/api/admin/groups", { method: "POST", json: body })))) setEditG(null);
          }}
          onDelete={
            editG.id
              ? async () => {
                  if (await run(() => api(`/api/admin/groups/${editG.id}`, { method: "DELETE" }))) setEditG(null);
                }
              : undefined
          }
        />
      )}
    </>
  );
}

function productBody(p: Partial<Product>) {
  return {
    category_id: p.category_id,
    name_en: p.name_en,
    name_es: p.name_es,
    description_en: p.description_en || null,
    description_es: p.description_es || null,
    price_cents: p.price_cents,
    image_url: p.image_url || null,
    station: p.station,
    available: p.available,
    popular: !!p.popular,
    group_ids: p.groups?.map((g) => g.id),
    group_links: p.groups?.map((g) => ({ group_id: g.id, excluded_option_ids: g.excluded_option_ids ?? [] })),
  };
}

function ProductEditor({
  p,
  categories,
  groups,
  onClose,
  onSave,
  onArchive,
  error,
}: {
  p: Partial<Product>;
  categories: Category[];
  groups: Group[];
  onClose: () => void;
  onSave: (body: ReturnType<typeof productBody>) => void;
  onArchive?: () => void;
  error: string | null;
}) {
  const { s } = useStaffLang();
  const [f, setF] = useState<Partial<Product>>(p);
  const [price, setPrice] = useState(toDollars(p.price_cents ?? 0));
  const [uploading, setUploading] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const set = <K extends keyof Product>(k: K, v: Product[K]) => setF((x) => ({ ...x, [k]: v }));
  const selectedIds = f.groups?.map((g) => g.id) ?? [];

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
    <Modal open onClose={onClose} title={p.id ? `Edit ${p.name_en}` : "New product"} wide>
      <form
        className="grid gap-5 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(productBody({ ...f, price_cents: toCents(price) }));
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
            <textarea className="input" rows={3} value={f.description_en ?? ""} onChange={(e) => set("description_en", e.target.value)} />
          </label>
          <label>
            <span className="label">{s.common.descEs}</span>
            <textarea className="input" rows={3} value={f.description_es ?? ""} onChange={(e) => set("description_es", e.target.value)} />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <label>
            <span className="label">{s.products.category}</span>
            <select className="input" value={f.category_id} onChange={(e) => set("category_id", e.target.value)}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name_en}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="label">{s.common.price}</span>
            <div className="relative">
              <span className="absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-3">$</span>
              <input className="input pl-7 tabular-nums" inputMode="decimal" required value={price} onChange={(e) => setPrice(e.target.value)} onBlur={() => setPrice(toDollars(toCents(price)))} />
            </div>
          </label>
          <div>
            <span className="label">{s.common.station}</span>
            <div className="grid grid-cols-2 gap-2">
              {(["KITCHEN", "BARISTA"] as Station[]).map((st) => (
                <button type="button" key={st} onClick={() => set("station", st)} className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${f.station === st ? "border-ink bg-ink text-snow" : "border-line bg-white"}`}>
                  {st === "KITCHEN" ? `🍳 ${s.common.kitchen}` : `☕ ${s.common.barista}`}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <span className="label">{s.common.photo}</span>
          <div className="flex items-center gap-4">
            {f.image_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={f.image_url} alt="" className="size-20 rounded-xl object-cover" />
            ) : (
              <div className="grid size-20 place-items-center rounded-xl bg-paper text-xs text-ink-4">{s.common.noPhoto}</div>
            )}
            <div className="grid flex-1 gap-2">
              <input className="input" placeholder="https://… or upload" value={f.image_url ?? ""} onChange={(e) => set("image_url", e.target.value)} />
              <div className="flex gap-2">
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
        </div>

        <div>
          <span className="label">{s.products.modifiers}</span>
          <div className="flex flex-wrap gap-2">
            {groups.map((g) => {
              const on = selectedIds.includes(g.id);
              return (
                <button
                  type="button"
                  key={g.id}
                  onClick={() =>
                    setF((x) => ({ ...x, groups: on ? (x.groups ?? []).filter((y) => y.id !== g.id) : [...(x.groups ?? []), { ...g, excluded_option_ids: [] }] }))
                  }
                  className={`rounded-full border px-3 py-1.5 text-sm ${on ? "border-leaf bg-leaf-l font-semibold text-leaf-dp" : "border-line bg-white"}`}
                >
                  {on ? "✓ " : ""}
                  {g.name_en} <span className="text-xs opacity-60">({g.options.filter((o) => !o.archived_at).map((o) => o.name_en).join("/")})</span>
                </button>
              );
            })}
          </div>
          {(f.groups ?? []).length > 0 && (
            <div className="mt-3 grid gap-2 rounded-xl border border-line bg-paper p-3" data-testid="product-option-picker">
              <p className="text-xs text-ink-3">Options offered on this product (untick the ones it doesn&apos;t offer):</p>
              {(f.groups ?? []).map((pg) => {
                const full = groups.find((g) => g.id === pg.id);
                if (!full) return null;
                const excluded = pg.excluded_option_ids ?? [];
                return (
                  <div key={pg.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <span className="font-semibold">{full.name_en}:</span>
                    {full.options.filter((o) => !o.archived_at).map((o) => (
                      <label key={o.id} className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={!excluded.includes(o.id)}
                          onChange={(e) =>
                            setF((x) => ({
                              ...x,
                              groups: (x.groups ?? []).map((y) =>
                                y.id !== pg.id
                                  ? y
                                  : { ...y, excluded_option_ids: e.target.checked ? excluded.filter((id) => id !== o.id) : [...excluded, o.id] },
                              ),
                            }))
                          }
                        />
                        {o.name_en}
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-6">
          <label className="flex items-center gap-3 text-sm font-medium">
            <Toggle checked={!!f.available} onChange={(v) => set("available", v)} /> {s.products.availableToday}
          </label>
          <label className="flex items-center gap-3 text-sm font-medium">
            <Toggle checked={!!f.popular} onChange={(v) => set("popular", v)} /> {s.products.markPopular}
          </label>
        </div>

        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-5">
          {onArchive &&
            (confirmArchive ? (
              <>
                <span className="max-w-sm text-sm text-st-cancel">{s.products.deleteConfirm}</span>
                <button type="button" className="btn-danger btn-sm" onClick={onArchive}>
                  {s.products.yesDelete}
                </button>
              </>
            ) : (
              <button type="button" className="btn-danger" onClick={() => setConfirmArchive(true)}>
                {s.products.deleteProduct}
              </button>
            ))}
          <button type="button" className="btn-ghost ml-auto" onClick={onClose}>
            {s.common.cancel}
          </button>
          <button className="btn-primary">{s.products.saveProduct}</button>
        </div>
      </form>
    </Modal>
  );
}

function CategoryEditor({ c, onClose, onSave, error }: { c: Partial<Category>; onClose: () => void; onSave: (b: object) => void; error: string | null }) {
  const [f, setF] = useState(c);
  return (
    <Modal open onClose={onClose} title={c.id ? `Edit ${c.name_en}` : "New category"}>
      <form
        className="grid gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ name_en: f.name_en, name_es: f.name_es, subtitle_en: f.subtitle_en || null, subtitle_es: f.subtitle_es || null, sort: f.sort, active: f.active });
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className="label">Name (EN)</span>
            <input className="input" required value={f.name_en ?? ""} onChange={(e) => setF({ ...f, name_en: e.target.value })} />
          </label>
          <label>
            <span className="label">Name (ES)</span>
            <input className="input" required value={f.name_es ?? ""} onChange={(e) => setF({ ...f, name_es: e.target.value })} />
          </label>
          <label>
            <span className="label">Subtitle (EN)</span>
            <input className="input" value={f.subtitle_en ?? ""} onChange={(e) => setF({ ...f, subtitle_en: e.target.value })} />
          </label>
          <label>
            <span className="label">Subtitle (ES)</span>
            <input className="input" value={f.subtitle_es ?? ""} onChange={(e) => setF({ ...f, subtitle_es: e.target.value })} />
          </label>
          <label>
            <span className="label">Position</span>
            <input className="input" type="number" min={1} value={(f.sort ?? 0) + 1} onChange={(e) => setF({ ...f, sort: Math.max(0, Number(e.target.value) - 1) })} />
          </label>
          <label className="flex items-end gap-3 pb-2 text-sm font-medium">
            <Toggle checked={f.active ?? true} onChange={(v) => setF({ ...f, active: v })} /> Visible on menu
          </label>
        </div>
        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <button className="btn-primary">Save category</button>
      </form>
    </Modal>
  );
}

function GroupEditor({
  g,
  onClose,
  onSave,
  onDelete,
  error,
}: {
  g: Partial<Group>;
  onClose: () => void;
  onSave: (b: object) => void;
  onDelete?: () => void;
  error: string | null;
}) {
  const [f, setF] = useState(g);
  const [opts, setOpts] = useState(
    (g.options ?? []).map((o) => ({ id: o.id as string | undefined, name_en: o.name_en, name_es: o.name_es, price: toDollars(o.price_delta_cents), is_default: o.is_default, available: o.available, archived: !!o.archived_at })),
  );
  const kinds: ModifierKind[] = ["size", "milk", "temperature", "extra", "choice"];
  return (
    <Modal open onClose={onClose} title={g.id ? `Edit ${g.name_en}` : "New modifier group"} wide>
      <form
        className="grid gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            name_en: f.name_en,
            name_es: f.name_es,
            kind: f.kind,
            min_select: f.min_select,
            max_select: f.max_select,
            none_label_en: (f.min_select ?? 0) === 0 ? f.none_label_en || null : null,
            none_label_es: (f.min_select ?? 0) === 0 ? f.none_label_es || null : null,
            options: opts.map((o) => ({ id: o.id, name_en: o.name_en, name_es: o.name_es, price_delta_cents: toCents(o.price), is_default: o.is_default, available: o.available, archived: o.archived })),
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-5">
          <label className="sm:col-span-2">
            <span className="label">Name (EN)</span>
            <input className="input" required value={f.name_en ?? ""} onChange={(e) => setF({ ...f, name_en: e.target.value })} />
          </label>
          <label className="sm:col-span-2">
            <span className="label">Name (ES)</span>
            <input className="input" required value={f.name_es ?? ""} onChange={(e) => setF({ ...f, name_es: e.target.value })} />
          </label>
          <label>
            <span className="label">Type</span>
            <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ModifierKind })}>
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            <span className="label">Min choices</span>
            <input className="input" type="number" min={0} max={10} value={f.min_select ?? 0} onChange={(e) => setF({ ...f, min_select: Number(e.target.value) })} />
          </label>
          <label>
            <span className="label">Max choices</span>
            <input className="input" type="number" min={1} max={10} value={f.max_select ?? 1} onChange={(e) => setF({ ...f, max_select: Number(e.target.value) })} />
          </label>
          <p className="self-end pb-2 text-xs text-ink-3 sm:col-span-3">
            Type controls where barista tickets show it (Size / Milk / Temp rows). Min ≥ 1 makes it required.
          </p>
          {(f.min_select ?? 0) === 0 && (
            <>
              <label className="sm:col-span-2">
                <span className="label">Ticket text when nothing is chosen (EN)</span>
                <input className="input" placeholder="e.g. No protein" maxLength={60} value={f.none_label_en ?? ""} onChange={(e) => setF({ ...f, none_label_en: e.target.value })} />
              </label>
              <label className="sm:col-span-2">
                <span className="label">… (ES)</span>
                <input className="input" placeholder="p. ej. Sin proteína" maxLength={60} value={f.none_label_es ?? ""} onChange={(e) => setF({ ...f, none_label_es: e.target.value })} />
              </label>
            </>
          )}
        </div>

        <div>
          <span className="label">Options</span>
          <div className="grid gap-2">
            {opts.map((o, i) => (
              <div
                key={i}
                className={`grid grid-cols-2 items-center gap-2 rounded-xl sm:grid-cols-[1fr_1fr_90px_auto_auto_auto] ${o.archived ? "bg-paper p-2 opacity-70" : ""}`}
                data-testid="group-option"
                data-archived={o.archived ? "true" : "false"}
              >
                <input className="input" placeholder="English" required value={o.name_en} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, name_en: e.target.value } : x)))} />
                <input className="input" placeholder="Español" required value={o.name_es} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, name_es: e.target.value } : x)))} />
                <input className="input tabular-nums" placeholder="+0.00" value={o.price} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} />
                <label className="flex items-center gap-1 text-xs" title="Pre-selected">
                  <input type="checkbox" checked={o.is_default} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, is_default: e.target.checked } : x)))} /> default
                </label>
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" checked={o.available} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? { ...x, available: e.target.checked } : x)))} /> in stock
                </label>
                {o.id ? (
                  <button
                    type="button"
                    className={`rounded-lg px-2 py-1 text-xs font-semibold ${o.archived ? "text-leaf" : "text-ink-3 hover:text-st-cancel"}`}
                    onClick={() => setOpts(opts.map((x, j) => (j === i ? { ...x, archived: !x.archived, is_default: x.archived ? x.is_default : false } : x)))}
                    title={o.archived ? "Back on the menu" : "Hidden from the menu; past orders keep it"}
                  >
                    {o.archived ? "↺ Reactivate" : "Archive"}
                  </button>
                ) : (
                  <button type="button" className="px-2 text-ink-4 hover:text-st-cancel" onClick={() => setOpts(opts.filter((_, j) => j !== i))} aria-label="Remove option">
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          <button type="button" className="btn-ghost btn-sm mt-3" onClick={() => setOpts([...opts, { id: undefined, name_en: "", name_es: "", price: "0.00", is_default: false, available: true, archived: false }])}>
            + Add option
          </button>
        </div>

        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <div className="flex items-center gap-2 border-t border-line pt-5">
          {onDelete && (
            <button type="button" className="btn-danger" onClick={onDelete}>
              Delete group
            </button>
          )}
          <button className="btn-primary ml-auto" disabled={!opts.length}>
            Save group
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Price you can edit in place: click, type e.g. 10.99, Enter. */
function PriceCell({ cents, onSave, title }: { cents: number; onSave: (c: number) => Promise<unknown>; title: string }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(toDollars(cents));
  if (!editing)
    return (
      <button
        title={title}
        onClick={() => {
          setV(toDollars(cents));
          setEditing(true);
        }}
        className="min-w-24 rounded-lg px-2 py-1 text-right font-semibold whitespace-nowrap tabular-nums hover:bg-paper hover:ring-1 hover:ring-line"
      >
        {formatCents(cents)}
      </button>
    );
  const commit = async () => {
    const c = toCents(v);
    setEditing(false);
    if (c !== cents && c >= 0) await onSave(c);
  };
  return (
    <div className="relative w-24">
      <span className="absolute top-1/2 left-2 -translate-y-1/2 text-sm text-ink-3">$</span>
      <input
        autoFocus
        aria-label={title}
        inputMode="decimal"
        className="input py-1.5 pr-2 pl-5 text-right tabular-nums"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setEditing(false);
        }}
      />
    </div>
  );
}
