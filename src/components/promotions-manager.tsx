"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PromoPopupSettings, PromotionView, PromoPricing, StaffSession, Station } from "@/lib/types";
import type { RealtimeConfig } from "@/lib/server/env";
import { api, useLive, useNow } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { formatCents } from "@/lib/config";
import { fromLocalInput, toLocalInput, tzDateTime } from "@/lib/client/format-time";
import { promoBundlePrice } from "@/lib/promo";
import { pick } from "@/lib/localized";
import { Modal, Spinner, Toggle } from "@/components/ui";

type Promo = PromotionView & { editable: boolean };
type PickProduct = {
  id: string;
  name_en: string;
  name_es: string;
  price_cents: number;
  station: Station;
  available: boolean;
  groups: { id: string; name_en: string; name_es: string; min_select: number }[];
};

const toDollars = (c: number) => (c / 100).toFixed(2);
const toCents = (s: string) => Math.round(parseFloat(s.replace(/[^0-9.]/g, "") || "0") * 100);

/**
 * Promotions & Specials. The Boss sees and edits everything (and the popup
 * settings); station staff see promotions involving their station and edit
 * them only with the Boss's permission. The server enforces the same rules.
 */
export function PromotionsManager({ staff, realtime }: { staff: StaffSession; realtime: RealtimeConfig }) {
  const { lang, s } = useStaffLang();
  const P = s.promos;
  const [promos, setPromos] = useState<Promo[] | null>(null);
  const [popup, setPopup] = useState<PromoPopupSettings | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [products, setProducts] = useState<PickProduct[]>([]);
  const [edit, setEdit] = useState<Partial<Promo> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const isBoss = staff.role === "ADMIN";

  const load = useCallback(async () => {
    try {
      const [r, p] = await Promise.all([
        api<{ promotions: Promo[]; popup: PromoPopupSettings; canManage: boolean }>("/api/promotions"),
        api<{ products: PickProduct[] }>("/api/promotions/products"),
      ]);
      setPromos(r.promotions);
      setPopup(r.popup);
      setCanManage(r.canManage);
      setProducts(p.products);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);
  useLive(realtime, ["promotions", "promotion_products", "products"], load, { pollMs: 60000 });

  const productName = (id: string) => {
    const p = products.find((x) => x.id === id);
    return p ? pick(p.name_en, p.name_es, lang) : "—";
  };
  const now = useNow(30000);
  const status = (p: Promo) => {
    if (!p.active) return { label: P.stOff, cls: "bg-paper text-ink-3" };
    if (p.ends_at && Date.parse(p.ends_at) <= now) return { label: P.stEnded, cls: "bg-paper text-ink-3" };
    if (p.starts_at && Date.parse(p.starts_at) > now) return { label: P.stScheduled, cls: "bg-st-prep-bg text-st-prep" };
    if (!p.orderable && p.products.length) return { label: P.stUnavailable, cls: "bg-st-cancel-bg text-st-cancel" };
    return { label: P.stLive, cls: "bg-leaf-l text-leaf-dp" };
  };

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

  const savePopup = async (next: PromoPopupSettings) => {
    setPopup(next);
    if (await run(() => api("/api/admin/settings", { method: "PATCH", json: { promo_popup: next } }))) {
      setMsg(P.saved);
      setTimeout(() => setMsg(null), 2000);
    }
  };

  if (!promos) return <p className="py-10 text-center text-ink-3">{error ?? <Spinner />}</p>;

  return (
    <div className="grid grid-cols-1 gap-5" data-testid="promotions-manager">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-sm text-ink-3">{canManage ? P.intro : P.readOnlyIntro}</p>
        {canManage && (
          <button
            className="btn-leaf"
            onClick={() =>
              setEdit({
                active: false,
                auto_popup: true,
                pricing: "PRICE",
                pricing_value: 0,
                priority: 0,
                products: [],
                station: isBoss ? null : staff.role === "KITCHEN" ? "KITCHEN" : "BARISTA",
              })
            }
          >
            {P.newPromo}
          </button>
        )}
      </div>
      {!canManage && staff.role !== "ADMIN" && <p className="text-xs text-ink-4">{P.noPermission}</p>}
      {error && !edit && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{error}</p>}

      {isBoss && popup && (
        <section className="card grid min-w-0 grid-cols-1 gap-3 p-4 sm:p-5" data-testid="popup-settings">
          <h3 className="font-semibold">{P.popupTitle}</h3>
          <div className="flex flex-wrap gap-2" role="radiogroup">
            {(
              [
                ["every_visit", P.popupEvery],
                ["once_per_session", P.popupOnce],
                ["off", P.popupOff],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={popup.mode === m}
                onClick={() => savePopup({ ...popup, mode: m })}
                className={`rounded-full border px-3.5 py-1.5 text-sm ${popup.mode === m ? "border-leaf bg-leaf-l font-semibold text-leaf-dp" : "border-line bg-white"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-3 text-sm">
            <Toggle checked={popup.sequence} onChange={(v) => savePopup({ ...popup, sequence: v })} label={P.popupSequence} />
            {P.popupSequence}
          </label>
          {msg && <p className="text-xs text-leaf">{msg}</p>}
        </section>
      )}

      {promos.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line py-12 text-center text-ink-3">{P.none}</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {promos.map((p) => {
            const st = status(p);
            return (
              <li key={p.id} className="card flex min-w-0 gap-3 p-3.5 sm:gap-4 sm:p-4" data-testid="promo-row">
                <div className="grid h-36 w-[81px] shrink-0 place-items-center overflow-hidden rounded-lg bg-ink">
                  {p.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.image_url} alt="" className="h-full w-full object-contain" />
                  ) : (
                    <span className="text-2xl">★</span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[0.7rem] font-bold ${st.cls}`}>{st.label}</span>
                    {p.auto_popup && <span className="text-[0.7rem] font-semibold text-ink-4">▣ popup</span>}
                    {!p.editable && <span className="text-[0.7rem] text-ink-4">{P.viewOnly}</span>}
                  </div>
                  <p className="mt-1 font-semibold">{pick(p.title_en, p.title_es, lang)}</p>
                  <p className="truncate text-xs text-ink-4">{p.internal_name}</p>
                  <p className="mt-1 text-sm text-ink-3">{p.products.map((x) => productName(x.product_id)).join(" + ") || "—"}</p>
                  <p className="mt-1 text-sm">
                    {p.pricing !== "NONE" && p.regular_cents !== p.price_cents && (
                      <span className="mr-2 text-ink-4 line-through tabular-nums">{formatCents(p.regular_cents, lang)}</span>
                    )}
                    <b className="tabular-nums">{formatCents(p.price_cents, lang)}</b>
                  </p>
                  {(p.starts_at || p.ends_at) && (
                    <p className="mt-0.5 text-xs text-ink-4">
                      {p.starts_at ? tzDateTime(p.starts_at, lang) : "…"} → {p.ends_at ? tzDateTime(p.ends_at, lang) : "…"}
                    </p>
                  )}
                  {p.editable && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button className="btn-ghost btn-sm" onClick={() => setEdit(p)}>
                        {P.editPromo}
                      </button>
                      <button
                        className="btn-ghost btn-sm"
                        onClick={() => run(() => api(`/api/promotions/${p.id}/active`, { method: "POST", json: { active: !p.active } }))}
                      >
                        {p.active ? P.unpublish : P.publish}
                      </button>
                      {isBoss && (
                        <button
                          className="btn-ghost btn-sm text-st-cancel"
                          onClick={() => confirm(P.deleteConfirm(p.internal_name)) && run(() => api(`/api/promotions/${p.id}`, { method: "DELETE" }))}
                        >
                          {P.delete}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {edit && (
        <PromotionEditor
          initial={edit}
          products={products}
          isBoss={isBoss}
          error={error}
          onClose={() => {
            setEdit(null);
            setError(null);
          }}
          onSave={async (body) => {
            const ok = await run(() =>
              edit.id ? api(`/api/promotions/${edit.id}`, { method: "PATCH", json: body }) : api("/api/promotions", { method: "POST", json: body }),
            );
            if (ok) setEdit(null);
          }}
        />
      )}
    </div>
  );
}

function PromotionEditor({
  initial,
  products,
  isBoss,
  error,
  onClose,
  onSave,
}: {
  initial: Partial<Promo>;
  products: PickProduct[];
  isBoss: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (body: object) => void;
}) {
  const { lang, s } = useStaffLang();
  const P = s.promos;
  const [f, setF] = useState(initial);
  const [items, setItems] = useState(initial.products ?? []);
  const [value, setValue] = useState(
    initial.pricing === "PERCENT" ? String(initial.pricing_value ?? 0) : toDollars(initial.pricing_value ?? 0),
  );
  const [starts, setStarts] = useState(initial.starts_at ? toLocalInput(initial.starts_at) : "");
  const [ends, setEnds] = useState(initial.ends_at ? toLocalInput(initial.ends_at) : "");
  const [uploading, setUploading] = useState<"image_url" | "image_wide_url" | null>(null);
  const [imgNote, setImgNote] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const set = <K extends keyof Promo>(k: K, v: Promo[K]) => setF((x) => ({ ...x, [k]: v }));
  const pricing = (f.pricing ?? "PRICE") as PromoPricing;
  const pricingValue = pricing === "PERCENT" ? Math.round(Number(value) || 0) : pricing === "NONE" ? 0 : toCents(value);
  const regular = useMemo(() => items.reduce((sum, x) => sum + (products.find((p) => p.id === x.product_id)?.price_cents ?? 0), 0), [items, products]);
  const pays = promoBundlePrice(pricing, pricingValue, regular);
  const nm = (x: { name_en: string; name_es: string }) => pick(x.name_en, x.name_es, lang);

  const upload = async (key: "image_url" | "image_wide_url", file: File) => {
    setUploading(key);
    setLocalError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/promotions/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      set(key, data.url);
      if (key === "image_url") setImgNote(data.nineBySixteen ? null : P.notNineSixteen(data.width, data.height));
    } catch (e) {
      setLocalError((e as Error).message);
    } finally {
      setUploading(null);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      internal_name: f.internal_name ?? "",
      title_en: f.title_en ?? "",
      title_es: f.title_es ?? "",
      description_en: f.description_en || null,
      description_es: f.description_es || null,
      image_url: f.image_url || null,
      image_wide_url: f.image_wide_url || null,
      pricing,
      pricing_value: pricingValue,
      starts_at: starts ? fromLocalInput(starts) : null,
      ends_at: ends ? fromLocalInput(ends) : null,
      active: !!f.active,
      auto_popup: !!f.auto_popup,
      priority: Number(f.priority ?? 0) || 0,
      cta_en: f.cta_en || null,
      cta_es: f.cta_es || null,
      ...(isBoss ? { station: f.station ?? null } : {}),
      products: items.map((x) => ({ product_id: x.product_id, excluded_group_ids: x.excluded_group_ids ?? [] })),
    });
  };

  const imageField = (key: "image_url" | "image_wide_url", label: string, tall: boolean) => (
    <div>
      <span className="label">{label}</span>
      <div className="flex items-end gap-3">
        <div className={`grid place-items-center overflow-hidden rounded-lg border border-line bg-ink ${tall ? "h-40 w-[90px]" : "h-[72px] w-32"}`}>
          {f[key] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={f[key] as string} alt="" className="h-full w-full object-contain" />
          ) : (
            <span className="text-xs text-snow/50">9:16</span>
          )}
        </div>
        <div className="grid gap-2">
          <label className="btn-ghost btn-sm cursor-pointer">
            {uploading === key ? <Spinner /> : f[key] ? P.replace : P.upload}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              data-testid={`upload-${key}`}
              onChange={(e) => e.target.files?.[0] && upload(key, e.target.files[0])}
            />
          </label>
          {f[key] && (
            <button type="button" className="text-xs text-ink-3 underline" onClick={() => set(key, null)}>
              {P.removeImage}
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <Modal open onClose={onClose} title={initial.id ? P.editPromo : P.newPromo.replace("+ ", "")} wide>
      <form className="grid gap-4 p-6" onSubmit={submit} data-testid="promo-editor">
        <label>
          <span className="label">{P.internalName}</span>
          <input className="input" required maxLength={80} value={f.internal_name ?? ""} onChange={(e) => set("internal_name", e.target.value)} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className="label">{P.titleEn}</span>
            <input className="input" required maxLength={80} value={f.title_en ?? ""} onChange={(e) => set("title_en", e.target.value)} />
          </label>
          <label>
            <span className="label">{P.titleEs}</span>
            <input className="input" required maxLength={80} value={f.title_es ?? ""} onChange={(e) => set("title_es", e.target.value)} />
          </label>
          <label>
            <span className="label">{P.descEn}</span>
            <textarea className="input resize-none" rows={2} maxLength={400} value={f.description_en ?? ""} onChange={(e) => set("description_en", e.target.value)} />
          </label>
          <label>
            <span className="label">{P.descEs}</span>
            <textarea className="input resize-none" rows={2} maxLength={400} value={f.description_es ?? ""} onChange={(e) => set("description_es", e.target.value)} />
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {imageField("image_url", P.flyer, true)}
          {imageField("image_wide_url", P.flyerWide, false)}
        </div>
        <p className="-mt-2 text-xs text-ink-3">{P.flyerHint}</p>
        {imgNote && <p className="-mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{imgNote}</p>}

        <div>
          <span className="label">{P.products}</span>
          <div className="grid gap-2">
            {items.map((x, i) => {
              const p = products.find((pp) => pp.id === x.product_id);
              return (
                <div key={i} className="rounded-xl border border-line bg-white p-3">
                  <div className="flex items-center gap-2">
                    <span className="flex-1 font-semibold">
                      {p ? nm(p) : "—"} <span className="text-sm font-normal text-ink-4 tabular-nums">{p ? formatCents(p.price_cents, lang) : ""}</span>
                    </span>
                    <button type="button" className="px-2 text-ink-4 hover:text-st-cancel" aria-label="Remove" onClick={() => setItems(items.filter((_, j) => j !== i))}>
                      ✕
                    </button>
                  </div>
                  {p && p.groups.some((g) => g.min_select === 0) && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-ink-3">
                      <span>{P.excluded}</span>
                      {p.groups
                        .filter((g) => g.min_select === 0)
                        .map((g) => {
                          const ex = x.excluded_group_ids ?? [];
                          return (
                            <label key={g.id} className="flex items-center gap-1">
                              <input
                                type="checkbox"
                                checked={ex.includes(g.id)}
                                onChange={(e) =>
                                  setItems(items.map((y, j) => (j !== i ? y : { ...y, excluded_group_ids: e.target.checked ? [...ex, g.id] : ex.filter((id) => id !== g.id) })))
                                }
                              />
                              {nm(g)}
                            </label>
                          );
                        })}
                    </div>
                  )}
                </div>
              );
            })}
            {items.length < 8 && (
              <select
                className="input"
                value=""
                data-testid="promo-add-product"
                onChange={(e) => e.target.value && setItems([...items, { product_id: e.target.value, excluded_group_ids: [] }])}
              >
                <option value="">{P.pickProduct}</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {nm(p)} · {formatCents(p.price_cents, lang)}
                    {p.available ? "" : " ⚠"}
                  </option>
                ))}
              </select>
            )}
          </div>
          <p className="mt-1 text-xs text-ink-4">{P.surchargeNote}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
          <div>
            <span className="label">{P.pricing}</span>
            <div className="flex flex-wrap gap-2" role="radiogroup">
              {(["PRICE", "PERCENT", "AMOUNT", "NONE"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={pricing === k}
                  onClick={() => {
                    set("pricing", k);
                    setValue(k === "PERCENT" ? "10" : k === "NONE" ? "0" : toDollars(k === "PRICE" ? regular : 0));
                  }}
                  className={`rounded-full border px-3 py-1.5 text-sm ${pricing === k ? "border-leaf bg-leaf-l font-semibold text-leaf-dp" : "border-line bg-white"}`}
                >
                  {P[`pricing${k}`]}
                </button>
              ))}
            </div>
          </div>
          {pricing !== "NONE" && (
            <label>
              <span className="label">{P.value}</span>
              <input className="input tabular-nums" inputMode="decimal" data-testid="promo-value" value={value} onChange={(e) => setValue(e.target.value)} />
            </label>
          )}
        </div>
        <p className="rounded-xl bg-paper px-4 py-3 text-sm">
          {P.regular}: <span className="tabular-nums">{formatCents(regular, lang)}</span> · {P.promoPrice}:{" "}
          <b className="tabular-nums" data-testid="promo-pays">
            {formatCents(pays, lang)}
          </b>
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className="label">{P.starts}</span>
            <input className="input" type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} />
          </label>
          <label>
            <span className="label">{P.ends}</span>
            <input className="input" type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} />
          </label>
          <p className="-mt-2 text-xs text-ink-4 sm:col-span-2">{P.noDate} · America/Toronto</p>
          <label>
            <span className="label">{P.ctaEn}</span>
            <input className="input" maxLength={24} placeholder="ORDER NOW" value={f.cta_en ?? ""} onChange={(e) => set("cta_en", e.target.value)} />
          </label>
          <label>
            <span className="label">{P.ctaEs}</span>
            <input className="input" maxLength={24} placeholder="PEDIR AHORA" value={f.cta_es ?? ""} onChange={(e) => set("cta_es", e.target.value)} />
          </label>
          <label>
            <span className="label">{P.priority}</span>
            <input className="input" type="number" min={0} max={1000} value={f.priority ?? 0} onChange={(e) => set("priority", Number(e.target.value))} />
          </label>
          {isBoss && (
            <label>
              <span className="label">{P.station}</span>
              <select className="input" value={f.station ?? ""} onChange={(e) => set("station", (e.target.value || null) as Station | null)}>
                <option value="">{P.anyStation}</option>
                <option value="KITCHEN">{s.roles.KITCHEN}</option>
                <option value="BARISTA">{s.roles.BARISTA}</option>
              </select>
            </label>
          )}
        </div>

        <div className="flex flex-wrap gap-6">
          <label className="flex items-center gap-3 text-sm font-medium">
            <Toggle checked={!!f.active} onChange={(v) => set("active", v)} label={P.active} /> {P.active}
          </label>
          <label className="flex items-center gap-3 text-sm font-medium">
            <Toggle checked={!!f.auto_popup} onChange={(v) => set("auto_popup", v)} label={P.popup} /> {P.popup}
          </label>
        </div>

        {(localError || error) && <p className="rounded-xl bg-st-cancel-bg p-3 text-sm text-st-cancel">{localError || error}</p>}
        <div className="flex justify-end gap-2 border-t border-line pt-5">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {P.cancel}
          </button>
          <button className="btn-primary" disabled={!!uploading} data-testid="promo-save">
            {P.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
