"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Extra, ModifierGroup, ModifierOption, Product, StaffSession, Station } from "@/lib/types";
import type { RealtimeConfig } from "@/lib/server/env";
import { api, useLive } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { formatCents } from "@/lib/config";
import { pick } from "@/lib/localized";
import { LangSwitch } from "@/app/menu/customer-menu";
import { Modal, Spinner, Toggle, Wordmark } from "@/components/ui";
import { PromotionsManager } from "@/components/promotions-manager";

type CatProduct = Product & { group_ids: string[]; editable: boolean };
interface Catalog {
  station: Station;
  canCreate: boolean;
  canEditText?: boolean;
  canEditPrices?: boolean;
  categories: { id: string; name_en: string; name_es: string }[];
  products: CatProduct[];
  groups: (ModifierGroup & { options: ModifierOption[] })[];
  allGroups: { id: string; name_en: string; name_es: string; min_select: number }[];
  extras: Extra[];
}
type Tab = "availability" | "products" | "promotions";

const toDollars = (c: number) => (c / 100).toFixed(2);
const toCents = (s: string) => Math.round(parseFloat(s.replace(/[^0-9.]/g, "") || "0") * 100);

export function StationManager({ staff, home, realtime }: { staff: StaffSession; home: string; realtime: RealtimeConfig }) {
  const { lang, setLang, s } = useStaffLang();
  const M = s.manage;
  const [station, setStation] = useState<Station>(staff.role === "KITCHEN" ? "KITCHEN" : "BARISTA");
  const [cat, setCat] = useState<Catalog | null>(null);
  const [tab, setTab] = useState<Tab>("availability");
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<Partial<CatProduct> | null>(null);
  const [textEdit, setTextEdit] = useState<CatProduct | null>(null);
  const [optEdit, setOptEdit] = useState<{ groupId: string; option?: ModifierOption } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const nm = (x: { name_en: string; name_es: string }) => pick(x.name_en, x.name_es, lang);

  const load = useCallback(async () => {
    try {
      setCat(await api<Catalog>(`/api/manage/catalog?station=${station}`));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [station]);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  useLive(realtime, ["products", "modifier_options", "extras", "product_modifier_groups"], load, { pollMs: 30000 });

  const toggle = async (key: string, url: string, available: boolean) => {
    setBusy(key);
    setError(null);
    try {
      await api(url, { method: "POST", json: { available } });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const title = station === "KITCHEN" ? s.board.kitchenTitle : s.board.baristaTitle;
  const match = (x: { name_en: string; name_es: string }) => !q || `${x.name_en} ${x.name_es}`.toLowerCase().includes(q.toLowerCase());

  return (
    <div className="min-h-dvh bg-paper">
      <header className="flex flex-wrap items-center justify-between gap-3 bg-ink px-5 py-3 text-snow">
        <div className="flex items-center gap-3">
          <Wordmark className="text-lg text-snow" />
          <span className="rounded-full bg-snow/15 px-2.5 py-0.5 text-xs font-semibold">{s.board.manage}</span>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link href={home} className="rounded-full bg-snow/15 px-3 py-1 text-xs font-semibold whitespace-nowrap">
            {M.back}
          </Link>
          <LangSwitch lang={lang} setLang={setLang} dark />
        </div>
      </header>

      <main className="mx-auto grid max-w-5xl gap-5 p-5 sm:p-8">
        <div>
          <h1 className="font-display text-4xl font-medium">{M.title(title)}</h1>
          <p className="mt-1 text-sm text-ink-3">{M.intro}</p>
        </div>
        {staff.role === "ADMIN" && (
          <div className="flex gap-2">
            {(["KITCHEN", "BARISTA"] as const).map((st) => (
              <button key={st} onClick={() => setStation(st)} className={`rounded-full px-3 py-1 text-sm ${station === st ? "bg-ink text-snow" : "bg-white"}`}>
                {st === "KITCHEN" ? s.board.kitchenTitle : s.board.baristaTitle}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2" role="tablist">
          {(
            [
              ["availability", M.tabAvailability],
              ["products", M.tabProducts],
              ["promotions", M.tabPromotions],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`rounded-full px-4 py-2 text-sm font-semibold ${tab === k ? "bg-leaf text-white" : "bg-white text-ink-2"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}

        {tab === "promotions" ? (
          <PromotionsManager staff={staff} realtime={realtime} />
        ) : !cat ? (
          <p className="py-10 text-center">
            <Spinner />
          </p>
        ) : tab === "availability" ? (
          <div className="grid gap-5">
            <input className="input max-w-sm" placeholder={M.search} value={q} onChange={(e) => setQ(e.target.value)} />
            <section className="card p-5">
              <h2 className="mb-3 font-semibold">{M.products}</h2>
              <ul className="divide-y divide-line">
                {cat.products.filter(match).map((p) => (
                  <AvailRow
                    key={p.id}
                    label={nm(p)}
                    sub={formatCents(p.price_cents, lang)}
                    on={p.available}
                    busy={busy === p.id}
                    M={M}
                    onChange={(v) => toggle(p.id, `/api/manage/products/${p.id}/availability`, v)}
                  />
                ))}
                {!cat.products.length && <li className="py-3 text-sm text-ink-3">{M.nothing}</li>}
              </ul>
            </section>
            <section className="card p-5">
              <h2 className="mb-3 font-semibold">{M.options}</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {cat.groups.map((g) => (
                  <div key={g.id} className="min-w-0 rounded-xl border border-line p-3" data-testid="option-group">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold">{nm(g)}</p>
                      {cat.canEditText && (
                        <button className="btn-ghost btn-sm" onClick={() => setOptEdit({ groupId: g.id })} data-testid="option-add">
                          {M.addOption}
                        </button>
                      )}
                    </div>
                    <ul className="mt-1 divide-y divide-line">
                      {g.options.filter(match).map((o) => (
                        <AvailRow
                          key={o.id}
                          label={nm(o)}
                          sub={o.price_delta_cents ? `+${formatCents(o.price_delta_cents, lang)}` : ""}
                          on={o.available}
                          busy={busy === o.id}
                          M={M}
                          onChange={(v) => toggle(o.id, `/api/manage/options/${o.id}`, v)}
                          onEdit={cat.canEditText ? () => setOptEdit({ groupId: g.id, option: o }) : undefined}
                          editLabel={M.edit}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
            {cat.extras.length > 0 && (
              <section className="card p-5">
                <h2 className="mb-3 font-semibold">{M.extras}</h2>
                <ul className="divide-y divide-line">
                  {cat.extras.filter(match).map((x) => (
                    <AvailRow key={x.id} label={nm(x)} sub={formatCents(x.price_cents, lang)} on={x.available} busy={busy === x.id} M={M} onChange={(v) => toggle(x.id, `/api/manage/extras/${x.id}`, v)} />
                  ))}
                </ul>
              </section>
            )}
          </div>
        ) : (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input className="input max-w-sm" placeholder={M.search} value={q} onChange={(e) => setQ(e.target.value)} />
              {cat.canCreate ? (
                <button className="btn-leaf" onClick={() => setEdit({ category_id: cat.categories[0]?.id, available: true, price_cents: 0, group_ids: [] })}>
                  {M.newProduct}
                </button>
              ) : (
                <p className="text-sm text-ink-3">{M.noPermission}</p>
              )}
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {cat.products.filter(match).map((p) => (
                <li key={p.id} className="card flex gap-3 p-4" data-testid="station-product">
                  {p.image_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.image_url} alt="" className="size-16 shrink-0 rounded-lg object-cover" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {nm(p)} <span className="font-normal text-ink-3 tabular-nums">· {formatCents(p.price_cents, lang)}</span>
                    </p>
                    <p className="text-xs text-ink-4">
                      {nm(cat.categories.find((c) => c.id === p.category_id) ?? { name_en: "—", name_es: "—" })}
                      {p.group_ids.length > 0 && ` · ${p.group_ids.map((id) => nm(cat.allGroups.find((g) => g.id === id) ?? { name_en: "", name_es: "" })).join(", ")}`}
                    </p>
                    <p className={`mt-1 text-xs ${p.available ? "text-leaf" : "text-st-cancel"}`}>{p.available ? M.available : M.unavailable}</p>
                    {p.editable ? (
                      <div className="mt-2 flex gap-2">
                        <button className="btn-ghost btn-sm" onClick={() => setEdit(p)}>
                          {M.editProduct}
                        </button>
                        <button
                          className="btn-ghost btn-sm text-st-cancel"
                          onClick={async () => {
                            if (!confirm(M.removeConfirm(nm(p)))) return;
                            try {
                              await api(`/api/manage/products/${p.id}`, { method: "DELETE" });
                              await load();
                            } catch (e) {
                              setError((e as Error).message);
                            }
                          }}
                        >
                          {M.remove}
                        </button>
                      </div>
                    ) : cat.canEditText ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button className="btn-ghost btn-sm" onClick={() => setTextEdit(p)} data-testid="edit-text">
                          {M.editText}
                        </button>
                        <span className="text-xs text-ink-4">{M.lockedPrice}</span>
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-ink-4">{M.locked}</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </main>

      {textEdit && (
        <TextForm
          product={textEdit}
          onClose={() => setTextEdit(null)}
          onSaved={async () => {
            setTextEdit(null);
            await load();
          }}
        />
      )}
      {optEdit && cat && (
        <OptionForm
          groupId={optEdit.groupId}
          option={optEdit.option}
          canEditPrices={!!cat.canEditPrices}
          onClose={() => setOptEdit(null)}
          onSaved={async () => {
            setOptEdit(null);
            await load();
          }}
        />
      )}
      {edit && cat && (
        <ProductForm
          initial={edit}
          catalog={cat}
          isBoss={staff.role === "ADMIN"}
          station={station}
          onClose={() => setEdit(null)}
          onSaved={async () => {
            setEdit(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function AvailRow({
  label,
  sub,
  on,
  busy,
  onChange,
  M,
  onEdit,
  editLabel,
}: {
  label: string;
  sub: string;
  on: boolean;
  busy: boolean;
  onChange: (v: boolean) => void;
  M: { available: string; unavailable: string };
  onEdit?: () => void;
  editLabel?: string;
}) {
  return (
    <li className="flex items-center justify-between gap-3 py-2.5" data-testid="avail-row">
      <span className={`min-w-0 break-words ${on ? "" : "text-ink-4 line-through"}`}>
        {label} {sub && <span className="text-xs text-ink-4 tabular-nums">{sub}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2 text-xs font-semibold">
        {onEdit && (
          <button type="button" className="rounded-full px-2 py-1 text-ink-3 underline" onClick={onEdit} aria-label={`${editLabel}: ${label}`}>
            {editLabel}
          </button>
        )}
        <span className={on ? "text-leaf" : "text-st-cancel"}>{busy ? "…" : on ? M.available : M.unavailable}</span>
        <Toggle checked={on} onChange={onChange} label={label} />
      </span>
    </li>
  );
}

function ProductForm({
  initial,
  catalog,
  isBoss,
  station,
  onClose,
  onSaved,
}: {
  initial: Partial<CatProduct>;
  catalog: Catalog;
  isBoss: boolean;
  station: Station;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { lang, s } = useStaffLang();
  const M = s.manage;
  const [f, setF] = useState(initial);
  const [price, setPrice] = useState(toDollars(initial.price_cents ?? 0));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof CatProduct>(k: K, v: CatProduct[K]) => setF((x) => ({ ...x, [k]: v }));
  const nm = (x: { name_en: string; name_es: string }) => pick(x.name_en, x.name_es, lang);
  const groupIds = f.group_ids ?? [];

  const upload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/manage/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      set("image_url", data.url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      category_id: f.category_id,
      name_en: f.name_en ?? "",
      name_es: f.name_es ?? "",
      description_en: f.description_en || null,
      description_es: f.description_es || null,
      price_cents: toCents(price),
      image_url: f.image_url || null,
      available: !!f.available,
      group_ids: groupIds,
      ...(isBoss ? { station } : {}),
    };
    try {
      await api(f.id ? `/api/manage/products/${f.id}` : "/api/manage/products", { method: f.id ? "PATCH" : "POST", json: body });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={f.id ? M.editProduct : M.newProduct.replace("+ ", "")} wide>
      <form className="grid gap-4 p-6" onSubmit={submit} data-testid="station-product-form">
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className="label">{M.nameEn}</span>
            <input className="input" required maxLength={80} value={f.name_en ?? ""} onChange={(e) => set("name_en", e.target.value)} />
          </label>
          <label>
            <span className="label">{M.nameEs}</span>
            <input className="input" required maxLength={80} value={f.name_es ?? ""} onChange={(e) => set("name_es", e.target.value)} />
          </label>
          <label>
            <span className="label">{M.descEn}</span>
            <textarea className="input resize-none" rows={2} maxLength={400} value={f.description_en ?? ""} onChange={(e) => set("description_en", e.target.value)} />
          </label>
          <label>
            <span className="label">{M.descEs}</span>
            <textarea className="input resize-none" rows={2} maxLength={400} value={f.description_es ?? ""} onChange={(e) => set("description_es", e.target.value)} />
          </label>
          <label>
            <span className="label">{M.price}</span>
            <input
              className="input tabular-nums disabled:opacity-60"
              inputMode="decimal"
              required
              value={price}
              disabled={!!f.id && !catalog.canEditPrices}
              onChange={(e) => setPrice(e.target.value)}
            />
            {!!f.id && !catalog.canEditPrices && <span className="mt-1 block text-xs text-ink-4">{M.priceNeedsBoss}</span>}
          </label>
          <label>
            <span className="label">{M.category}</span>
            <select className="input" value={f.category_id ?? ""} onChange={(e) => set("category_id", e.target.value)}>
              {catalog.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {nm(c)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="-mt-2 text-xs text-ink-4">
          {M.station}: <b>{station === "KITCHEN" ? s.roles.KITCHEN : s.roles.BARISTA}</b> · {M.taxNote}
        </p>

        <div>
          <span className="label">{M.photo}</span>
          <div className="flex items-center gap-3">
            {f.image_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={f.image_url} alt="" className="size-20 rounded-lg object-cover" />
            )}
            <label className="btn-ghost btn-sm cursor-pointer">
              {uploading ? <Spinner /> : M.uploadPhoto}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            </label>
            {f.image_url && (
              <button type="button" className="text-xs text-ink-3 underline" onClick={() => set("image_url", null)}>
                {M.removePhoto}
              </button>
            )}
          </div>
        </div>

        <div>
          <span className="label">{M.groups}</span>
          <div className="flex flex-wrap gap-2">
            {catalog.allGroups.map((g) => {
              const on = groupIds.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => set("group_ids", on ? groupIds.filter((x) => x !== g.id) : [...groupIds, g.id])}
                  className={`rounded-full border px-3 py-1.5 text-sm ${on ? "border-leaf bg-leaf-l font-semibold text-leaf-dp" : "border-line bg-white"}`}
                >
                  {on ? "✓ " : ""}
                  {nm(g)}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex items-center gap-3 text-sm font-medium">
          <Toggle checked={!!f.available} onChange={(v) => set("available", v)} label={M.available} /> {M.available}
        </label>

        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-line pt-5">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {M.cancel}
          </button>
          <button className="btn-primary" disabled={busy || uploading}>
            {busy ? <Spinner /> : M.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Names and descriptions (EN/ES) of any product of the station. Never the price. */
function TextForm({ product, onClose, onSaved }: { product: CatProduct; onClose: () => void; onSaved: () => void }) {
  const { s } = useStaffLang();
  const M = s.manage;
  const [f, setF] = useState({ name_en: product.name_en, name_es: product.name_es, description_en: product.description_en ?? "", description_es: product.description_es ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/api/manage/products/${product.id}/text`, {
        method: "PATCH",
        json: { ...f, description_en: f.description_en || null, description_es: f.description_es || null },
      });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={M.editText} wide>
      <form className="grid gap-4 p-4 sm:p-6" onSubmit={submit} data-testid="text-form">
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className="label">{M.nameEn}</span>
            <input className="input" required maxLength={80} value={f.name_en} onChange={(e) => setF({ ...f, name_en: e.target.value })} />
          </label>
          <label>
            <span className="label">{M.nameEs}</span>
            <input className="input" required maxLength={80} value={f.name_es} onChange={(e) => setF({ ...f, name_es: e.target.value })} />
          </label>
          <label>
            <span className="label">{M.descEn}</span>
            <textarea className="input resize-none" rows={3} maxLength={400} value={f.description_en} onChange={(e) => setF({ ...f, description_en: e.target.value })} />
          </label>
          <label>
            <span className="label">{M.descEs}</span>
            <textarea className="input resize-none" rows={3} maxLength={400} value={f.description_es} onChange={(e) => setF({ ...f, description_es: e.target.value })} />
          </label>
        </div>
        <p className="text-xs text-ink-4">{M.textNote}</p>
        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-line pt-5">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {M.cancel}
          </button>
          <button className="btn-primary" disabled={busy}>
            {busy ? <Spinner /> : M.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Rename or add an option of the station (e.g. a flavour or a milk); price only with permission. */
function OptionForm({
  groupId,
  option,
  canEditPrices,
  onClose,
  onSaved,
}: {
  groupId: string;
  option?: ModifierOption;
  canEditPrices: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { s } = useStaffLang();
  const M = s.manage;
  const [f, setF] = useState({ name_en: option?.name_en ?? "", name_es: option?.name_es ?? "" });
  const [price, setPrice] = useState(toDollars(option?.price_delta_cents ?? 0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const json = { ...f, ...(canEditPrices ? { price_delta_cents: toCents(price) } : {}) };
      await api(option ? `/api/manage/options/${option.id}` : `/api/manage/groups/${groupId}/options`, { method: option ? "PATCH" : "POST", json });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={option ? M.editOption : M.addOption}>
      <form className="grid gap-4 p-4 sm:p-6" onSubmit={submit} data-testid="option-form">
        <label>
          <span className="label">{M.nameEn}</span>
          <input className="input" required maxLength={60} value={f.name_en} onChange={(e) => setF({ ...f, name_en: e.target.value })} />
        </label>
        <label>
          <span className="label">{M.nameEs}</span>
          <input className="input" required maxLength={60} value={f.name_es} onChange={(e) => setF({ ...f, name_es: e.target.value })} />
        </label>
        <label>
          <span className="label">{M.optionPrice}</span>
          <input className="input tabular-nums disabled:opacity-60" inputMode="decimal" value={price} disabled={!canEditPrices} onChange={(e) => setPrice(e.target.value)} />
          {!canEditPrices && <span className="mt-1 block text-xs text-ink-4">{M.priceNeedsBoss}</span>}
        </label>
        {error && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-line pt-5">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {M.cancel}
          </button>
          <button className="btn-primary" disabled={busy}>
            {busy ? <Spinner /> : M.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
