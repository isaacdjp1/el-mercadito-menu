"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { MenuData, PromotionView } from "@/lib/types";
import type { RealtimeConfig } from "@/lib/server/env";
import { formatCents } from "@/lib/config";
import { computeTotals } from "@/lib/pricing";
import { api, useLive } from "@/lib/client/hooks";
import { Modal, Spinner, Wordmark } from "@/components/ui";
import { SocialLinks } from "@/components/social-links";
import { useLang, useLangChosen } from "@/lib/client/use-lang";
import { rememberOrder } from "@/lib/client/active-orders";
import { MyOrdersButton } from "@/components/my-orders";
import { WelcomeScreen } from "@/components/welcome";
import { OrderTypeScreen } from "@/components/order-type-screen";
import { ORDER_TYPE_LABEL, ORDER_TYPES, type OrderType } from "@/lib/order-type";

type Product = MenuData["categories"][number]["products"][number];
type Extra = MenuData["extras"][number];
type Group = Product["groups"][number];
type Lang = "en" | "es";

/** A cart line is either a product (with options and attached extras) or a standalone extra. */
type CartLine =
  | { key: string; kind: "product"; productId: string; quantity: number; optionIds: string[]; extras: { extraId: string; quantity: number }[]; notes: string }
  | { key: string; kind: "extra"; extraId: string; quantity: number; notes: string }
  | { key: string; kind: "promo"; promotionId: string; quantity: number; components: { productId: string; optionIds: string[] }[]; notes: string };

const uuid = () => crypto.randomUUID();
const MENU_TABLES = [
  "products",
  "extras",
  "extra_links",
  "categories",
  "modifier_options",
  "modifier_groups",
  "product_modifier_groups",
  "app_settings",
  "promotions",
  "promotion_products",
];
const PROMO_SEEN_KEY = "em_promo_seen";

/** The option groups a promotional item offers (the promotion can leave optional ones out). */
const promoGroups = (p: Product, excluded: string[]) => p.groups.filter((g) => !excluded.includes(g.id) && g.options.length > 0);

export function CustomerMenu({
  tableCode,
  tableName,
  tableNumber,
  bar = false,
  menu: initialMenu,
  realtime,
}: {
  tableCode: string;
  tableName: string;
  tableNumber: number;
  /** The BAR QR code: ask "For Here" or "Takeaway" before the menu. */
  bar?: boolean;
  menu: MenuData;
  realtime: RealtimeConfig;
}) {
  const { lang, setLang, t } = useLang();
  const langChosen = useLangChosen();
  const router = useRouter();
  const cartKey = `em_cart_${tableCode}`;
  // BAR only. Kept for this browser tab (each customer's own phone), so a reload keeps it.
  const typeKey = `em_order_type_${tableCode}`;
  const [orderType, setOrderTypeState] = useState<OrderType | null>(null);
  const [typeLoaded, setTypeLoaded] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  useEffect(() => {
    if (!bar) return;
    const v = sessionStorage.getItem(typeKey) as OrderType | null;
    // Read once after mount (sessionStorage does not exist on the server).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOrderTypeState(v && ORDER_TYPES.includes(v) ? v : null);
    setTypeLoaded(true);
  }, [bar, typeKey]);
  const chooseOrderType = (v: OrderType) => {
    sessionStorage.setItem(typeKey, v);
    setOrderTypeState(v);
    setTypeOpen(false);
  };
  const [menu, setMenu] = useState(initialMenu);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [openProductId, setOpenProductId] = useState<string | null>(null);
  const [openExtraId, setOpenExtraId] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [activeCat, setActiveCat] = useState(initialMenu.categories[0]?.id);
  const [popup, setPopup] = useState<{ ids: string[]; i: number } | null>(null);
  const [openPromoId, setOpenPromoId] = useState<string | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  // Live menu: availability, prices and extras update without a reload.
  const refresh = useCallback(async () => {
    try {
      const r = await api<{ menu: MenuData }>(`/api/menu?table=${encodeURIComponent(tableCode)}`);
      setMenu(r.menu);
    } catch {}
  }, [tableCode]);
  useLive(realtime, MENU_TABLES, refresh, { pollMs: 30000 });

  const products = useMemo(() => new Map(menu.categories.flatMap((c) => c.products).map((p) => [p.id, p])), [menu]);
  const extras = useMemo(() => new Map(menu.extras.map((x) => [x.id, x])), [menu]);
  const standaloneExtras = menu.extras.filter((x) => x.sold_standalone);
  const openProduct = openProductId ? products.get(openProductId) : undefined;
  const openExtra = openExtraId ? extras.get(openExtraId) : undefined;
  const promos = useMemo(() => new Map(menu.promotions.map((p) => [p.id, p])), [menu]);
  const openPromo = openPromoId ? promos.get(openPromoId) : undefined;
  const promotedProducts = useMemo(
    () => new Set(menu.promotions.filter((p) => p.orderable && p.pricing !== "NONE").flatMap((p) => p.products.map((x) => x.product_id))),
    [menu],
  );

  const lineOk = useCallback(
    (l: CartLine) => {
      if (l.kind === "extra") {
        const x = extras.get(l.extraId);
        return !!x && x.available && x.sold_standalone;
      }
      if (l.kind === "promo") {
        const pr = promos.get(l.promotionId);
        return (
          !!pr &&
          pr.orderable &&
          pr.products.length === l.components.length &&
          pr.products.every((x, i) => x.product_id === l.components[i].productId && products.get(x.product_id)?.available)
        );
      }
      const p = products.get(l.productId);
      return !!p && p.available && l.extras.every((e) => extras.get(e.extraId)?.available && p.extra_ids.includes(e.extraId));
    },
    [products, extras, promos],
  );

  // Restore the cart saved for this table (older saved carts had no `kind`).
  useEffect(() => {
    try {
      const saved = (JSON.parse(localStorage.getItem(cartKey) || "[]") as CartLine[]).map((l) =>
        "kind" in l ? l : ({ ...(l as object), kind: "product", extras: [] } as unknown as CartLine),
      );
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCart(saved);
    } catch {}
    setLoaded(true);
  }, [cartKey]);
  useEffect(() => {
    if (loaded) localStorage.setItem(cartKey, JSON.stringify(cart));
  }, [cart, cartKey, loaded]);

  // If something in the cart runs out while the customer browses, remove it and say so.
  useEffect(() => {
    if (!loaded) return;
    const gone = cart.filter((l) => !lineOk(l));
    if (!gone.length) return;
    const label = (l: CartLine) => {
      if (l.kind === "promo") {
        const pr = promos.get(l.promotionId);
        return pr ? (lang === "es" ? pr.title_es : pr.title_en) : t.offerBadge;
      }
      const x = l.kind === "extra" ? extras.get(l.extraId) : products.get(l.productId);
      return x ? (lang === "es" ? x.name_es : x.name_en) : "—";
    };
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotice(gone.map((l) => t.nowUnavailable(label(l))).join(" "));
    setCart((c) => c.filter(lineOk));
  }, [cart, lineOk, loaded, products, extras, promos, lang, t]);

  // Promotional popup when the menu opens: every visit, once per session, or
  // never (Boss setting). Shown once per page load at most; changing category
  // or scrolling never brings it back. "Offers" reopens it any time.
  const popupShown = useRef(false);
  useEffect(() => {
    if (!loaded || popupShown.current) return;
    // BAR QR: offers come after the customer has chosen For Here / Takeaway.
    if (bar && !orderType) return;
    popupShown.current = true;
    const mode = menu.promo_popup.mode;
    if (mode === "off") return;
    const candidates = menu.promotions.filter((p) => p.auto_popup && p.orderable);
    if (!candidates.length) return;
    try {
      if (mode === "once_per_session" && sessionStorage.getItem(PROMO_SEEN_KEY)) return;
      sessionStorage.setItem(PROMO_SEEN_KEY, "1");
    } catch {}
    const ids = (menu.promo_popup.sequence ? candidates : candidates.slice(0, 1)).map((p) => p.id);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPopup({ ids, i: 0 });
  }, [loaded, menu.promo_popup, menu.promotions, bar, orderType]);

  const orderPromo = (pr: PromotionView) => {
    setPopup(null);
    if (!pr.orderable) {
      setNotice(t.offerUnavailable);
      return;
    }
    const comps = pr.products.map((x) => ({ x, p: products.get(x.product_id) }));
    if (comps.some((c) => !c.p?.available)) {
      setNotice(t.offerUnavailable);
      return;
    }
    // Nothing to choose → straight into the cart. Otherwise ask for the choices first.
    if (comps.every((c) => promoGroups(c.p!, c.x.excluded_group_ids).length === 0)) {
      addLine({ key: uuid(), kind: "promo", promotionId: pr.id, quantity: 1, components: comps.map((c) => ({ productId: c.x.product_id, optionIds: [] })), notes: "" });
      setCartOpen(true);
      return;
    }
    setOpenPromoId(pr.id);
  };

  // Highlight the category in view.
  useEffect(() => {
    const obs = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (vis) setActiveCat(vis.target.id.replace("cat-", ""));
      },
      { rootMargin: "-120px 0px -60% 0px" },
    );
    document.querySelectorAll("[data-menu-section]").forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [menu.categories.length, standaloneExtras.length]);
  useEffect(() => {
    tabsRef.current?.querySelector(`[data-cat="${activeCat}"]`)?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [activeCat]);

  const unitPrice = useCallback(
    (l: CartLine) => {
      if (l.kind === "extra") return extras.get(l.extraId)?.price_cents ?? 0;
      if (l.kind === "promo") {
        const pr = promos.get(l.promotionId);
        if (!pr) return 0;
        const deltas = l.components.reduce((sum, c) => {
          const p = products.get(c.productId);
          return sum + (p?.groups.flatMap((g) => g.options).filter((o) => c.optionIds.includes(o.id)).reduce((s2, o) => s2 + o.price_delta_cents, 0) ?? 0);
        }, 0);
        return pr.price_cents + deltas;
      }
      const p = products.get(l.productId);
      if (!p) return 0;
      const opts = p.groups.flatMap((g) => g.options).filter((o) => l.optionIds.includes(o.id));
      const ex = l.extras.reduce((s, e) => s + (extras.get(e.extraId)?.price_cents ?? 0) * e.quantity, 0);
      return p.price_cents + opts.reduce((s, o) => s + o.price_delta_cents, 0) + ex;
    },
    [products, extras, promos],
  );
  const count = cart.reduce((s, l) => s + l.quantity, 0);
  const subtotal = cart.reduce((s, l) => s + unitPrice(l) * l.quantity, 0);

  const sig = (l: CartLine) =>
    l.kind === "extra"
      ? `x:${l.extraId}:${l.notes}`
      : l.kind === "promo"
        ? `pr:${l.promotionId}:${l.components.map((c) => `${c.productId}(${[...c.optionIds].sort().join()})`).join("+")}:${l.notes}`
        : `p:${l.productId}:${[...l.optionIds].sort().join()}:${l.extras.map((e) => `${e.extraId}*${e.quantity}`).sort().join()}:${l.notes}`;
  const addLine = (line: CartLine) =>
    setCart((c) => {
      const same = c.find((x) => sig(x) === sig(line));
      if (same) return c.map((x) => (x === same ? { ...x, quantity: Math.min(20, x.quantity + line.quantity) } : x));
      return [...c, line];
    });

  const name = (x: { name_en: string; name_es: string }) => (lang === "es" ? x.name_es : x.name_en);
  const desc = (x: { description_en: string | null; description_es: string | null }) => (lang === "es" ? x.description_es : x.description_en);
  const tabs = [
    ...(menu.promotions.length ? [{ id: "offers", label: `★ ${t.offers}` }] : []),
    ...menu.categories.map((c) => ({ id: c.id, label: name(c) })),
    ...(standaloneExtras.length ? [{ id: "extras", label: t.extras }] : []),
  ];

  return (
    <div className="min-h-dvh pb-32">
      <header className="sticky top-0 z-30 border-b border-line bg-snow/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-2 gap-y-2 px-4 py-3 sm:px-5">
          <Wordmark className="mr-auto shrink-0 text-lg whitespace-nowrap" />
          <SocialLinks lang={lang} />
          {/* Below 400 px the table and language move to their own row so nothing is squeezed. */}
          <div className="flex min-w-0 basis-full items-center justify-between gap-2 min-[400px]:basis-auto min-[400px]:justify-end">
            {bar ? (
              <button
                type="button"
                onClick={() => setTypeOpen(true)}
                className="min-w-0 truncate rounded-full bg-ink px-3 py-1 text-xs font-semibold text-snow"
                data-testid="bar-chip"
                aria-label={`${tableName} · ${t.orderTypeLabel}: ${orderType ? ORDER_TYPE_LABEL[lang][orderType] : "—"} · ${t.orderTypeChange}`}
              >
                {tableName}
                {orderType && <span className="font-normal opacity-80"> · {ORDER_TYPE_LABEL[lang][orderType]} ✎</span>}
              </button>
            ) : (
              <span className="min-w-0 truncate rounded-full bg-ink px-3 py-1 text-xs font-semibold text-snow">
                {t.table} {tableNumber}
                {tableName !== `Table ${tableNumber}` && <span className="font-normal opacity-70"> · {tableName}</span>}
              </span>
            )}
            <LangSwitch lang={lang} setLang={setLang} />
          </div>
        </div>
        <div ref={tabsRef} className="no-scrollbar mx-auto flex max-w-3xl gap-1.5 overflow-x-auto px-5 pb-3">
          {tabs.map((c) => (
            <a
              key={c.id}
              data-cat={c.id}
              href={`#cat-${c.id}`}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(`cat-${c.id}`)?.scrollIntoView({ behavior: "smooth" });
              }}
              className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition ${
                activeCat === c.id ? "bg-leaf text-white" : "bg-paper text-ink-2 hover:bg-linen"
              }`}
            >
              {c.label}
            </a>
          ))}
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5">
        <section className="pt-8 pb-4">
          <p className="eyebrow text-leaf">Leamington · Dine-in</p>
          <h1 className="mt-2 font-display text-5xl font-medium tracking-tight">{t.menuTitle}</h1>
          <p className="mt-3 max-w-md text-ink-3">{t.menuIntro}</p>
        </section>

        {notice && (
          <div role="status" className="sticky top-28 z-20 mt-2 flex items-start gap-3 rounded-xl bg-st-cancel-bg px-4 py-3 text-sm text-st-cancel shadow">
            <span className="flex-1">{notice}</span>
            <button onClick={() => setNotice(null)} aria-label={t.close} className="font-bold">
              ✕
            </button>
          </div>
        )}

        {menu.promotions.length > 0 && (
          <section id="cat-offers" data-menu-section className="scroll-mt-32 pt-8" data-testid="special-offers">
            <div className="mb-4 flex items-baseline justify-between border-b border-line pb-2">
              <h2 className="font-display text-3xl font-medium">{t.specialOffers}</h2>
              {menu.promotions.some((p) => p.orderable) && (
                <button className="text-sm font-semibold text-leaf underline" onClick={() => setPopup({ ids: menu.promotions.filter((p) => p.orderable).map((p) => p.id), i: 0 })}>
                  {t.offers} ↗
                </button>
              )}
            </div>
            <div className="no-scrollbar -mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-2">
              {menu.promotions.map((pr) => (
                <OfferCard key={pr.id} promo={pr} lang={lang} onOpen={() => setPopup({ ids: [pr.id], i: 0 })} onOrder={() => orderPromo(pr)} />
              ))}
            </div>
          </section>
        )}

        {menu.categories.map((c) => (
          <section key={c.id} id={`cat-${c.id}`} data-menu-section className="scroll-mt-32 pt-8">
            <div className="mb-4 flex items-baseline justify-between border-b border-line pb-2">
              <h2 className="font-display text-3xl font-medium">{name(c)}</h2>
              <p className="eyebrow text-right">{lang === "es" ? c.subtitle_es : c.subtitle_en}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {c.products.map((p) => (
                <MenuCard
                  key={p.id}
                  lang={lang}
                  title={name(p)}
                  description={desc(p)}
                  price={p.price_cents}
                  image={p.image_url}
                  popular={p.popular}
                  offer={promotedProducts.has(p.id)}
                  available={p.available}
                  meta={p.groups.map((g) => name(g)).join(" · ")}
                  onOpen={() => setOpenProductId(p.id)}
                />
              ))}
            </div>
          </section>
        ))}

        {standaloneExtras.length > 0 && (
          <section id="cat-extras" data-menu-section className="scroll-mt-32 pt-8">
            <div className="mb-4 flex items-baseline justify-between gap-4 border-b border-line pb-2">
              <h2 className="font-display text-3xl font-medium">{t.extras}</h2>
              <p className="eyebrow max-w-[50%] text-right">{t.extrasIntro}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {standaloneExtras.map((x) => (
                <MenuCard
                  key={x.id}
                  lang={lang}
                  title={name(x)}
                  description={t.orderOf(x.quantity_included, (lang === "es" ? x.unit_es : x.unit_en) || "")}
                  price={x.price_cents}
                  image={x.image_url}
                  available={x.available}
                  onOpen={() => setOpenExtraId(x.id)}
                />
              ))}
            </div>
          </section>
        )}
        <p className="eyebrow py-12 text-center">El Mercadito · 85 Talbot St E, Leamington</p>
      </main>

      {count > 0 && !cartOpen && (
        <div className="fixed inset-x-0 bottom-0 z-40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            onClick={() => setCartOpen(true)}
            className="animate-sheet mx-auto flex w-full max-w-3xl items-center justify-between rounded-full bg-ink px-6 py-4 text-snow shadow-2xl"
          >
            <span className="flex items-center gap-3">
              <span className="grid size-7 place-items-center rounded-full bg-leaf text-sm font-bold">{count}</span>
              <span className="font-semibold">{t.viewOrder}</span>
            </span>
            <span className="font-semibold tabular-nums">{formatCents(subtotal, lang)}</span>
          </button>
        </div>
      )}

      {/* A sheet closes by itself if its item goes out of stock while open. */}
      {openProduct?.available && (
        <ProductSheet
          product={openProduct}
          extras={openProduct.extra_ids.map((id) => extras.get(id)!).filter(Boolean)}
          lang={lang}
          onClose={() => setOpenProductId(null)}
          onAdd={(line) => {
            addLine(line);
            setOpenProductId(null);
          }}
        />
      )}
      {openExtra?.available && (
        <ExtraSheet
          extra={openExtra}
          lang={lang}
          onClose={() => setOpenExtraId(null)}
          onAdd={(line) => {
            addLine(line);
            setOpenExtraId(null);
          }}
        />
      )}

      {popup && (
        <PromoPopup
          promos={popup.ids.map((id) => promos.get(id)).filter((p): p is PromotionView => !!p)}
          index={popup.i}
          lang={lang}
          onIndex={(i) => setPopup((x) => (x ? { ...x, i } : x))}
          onClose={() => setPopup(null)}
          onOrder={orderPromo}
        />
      )}
      {openPromo && (
        <PromoSheet
          promo={openPromo}
          products={products}
          lang={lang}
          onClose={() => setOpenPromoId(null)}
          onAdd={(line) => {
            addLine(line);
            setOpenPromoId(null);
            setCartOpen(true);
          }}
        />
      )}

      {!cartOpen && <MyOrdersButton lang={lang} raised={count > 0} />}
      {!langChosen && <WelcomeScreen onChoose={setLang} />}
      {bar && langChosen && typeLoaded && (!orderType || typeOpen) && (
        <OrderTypeScreen t={t} current={orderType} onChoose={chooseOrderType} onClose={orderType ? () => setTypeOpen(false) : undefined} />
      )}

      <CartSheet
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        lang={lang}
        cart={cart}
        setCart={setCart}
        products={products}
        extras={extras}
        promos={promos}
        unitPrice={unitPrice}
        subtotal={subtotal}
        taxBps={menu.tax_rate_bps}
        taxLabel={menu.tax_label}
        tableCode={tableCode}
        orderType={bar ? orderType : null}
        onChangeOrderType={bar ? () => setTypeOpen(true) : undefined}
        onFailed={refresh}
        onPlaced={(r) => {
          setCart([]);
          localStorage.removeItem(cartKey);
          rememberOrder({ id: r.orderId, token: r.token, number: r.orderNumber, table: tableCode, label: String(tableNumber) });
          router.push(`/order/${r.orderId}?token=${encodeURIComponent(r.token)}&table=${encodeURIComponent(tableCode)}`);
        }}
      />
    </div>
  );
}

export function LangSwitch({ lang, setLang, dark }: { lang: Lang; setLang: (l: Lang) => void; dark?: boolean }) {
  return (
    <div className={`flex rounded-full border p-0.5 text-xs font-semibold ${dark ? "border-snow/20" : "border-line"}`} role="group" aria-label="Language / Idioma">
      {(["en", "es"] as const).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          className={`rounded-full px-2.5 py-1 uppercase transition ${
            lang === l ? (dark ? "bg-snow text-ink" : "bg-ink text-snow") : dark ? "text-snow/60" : "text-ink-3"
          }`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function MenuCard({
  lang,
  title,
  description,
  price,
  image,
  popular,
  offer,
  available,
  meta,
  onOpen,
}: {
  lang: Lang;
  title: string;
  description: string | null;
  price: number;
  image: string | null;
  popular?: boolean;
  offer?: boolean;
  available: boolean;
  meta?: string;
  onOpen: () => void;
}) {
  const { t } = useLang();
  return (
    <button
      disabled={!available}
      onClick={onOpen}
      className={`group relative flex w-full flex-col overflow-hidden rounded-2xl border text-left transition ${image ? "sm:col-span-2" : ""} ${
        available
          ? "border-line bg-white hover:-translate-y-0.5 hover:shadow-[0_10px_30px_rgba(18,18,17,.08)]"
          : "cursor-not-allowed border-line/70 bg-paper"
      }`}
    >
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image}
          alt={title}
          loading="lazy"
          className={`aspect-[16/9] w-full object-cover transition duration-500 ${available ? "group-hover:scale-[1.02]" : "opacity-50 grayscale"}`}
        />
      )}
      {!available && (
        <span className="absolute top-3 right-3 rounded-full bg-ink-3 px-2.5 py-1 text-[0.65rem] font-bold tracking-[0.14em] text-snow">
          {t.outOfStock}
        </span>
      )}
      <div className={`flex flex-1 flex-col p-4 ${available ? "" : "text-ink-4"}`}>
        <div className={`flex items-start justify-between gap-3 ${!available && !image ? "pr-28" : ""}`}>
          <h3 className="font-display text-lg leading-tight font-medium">
            {title}
            {popular && available && (
              <span className="ml-2 inline-block translate-y-[-2px] rounded-full bg-leaf-l px-2 py-0.5 align-middle font-sans text-[0.6rem] font-bold tracking-wider text-leaf-dp uppercase">
                {t.popular}
              </span>
            )}
            {offer && available && (
              <span className="ml-2 inline-block translate-y-[-2px] rounded-full bg-amber-100 px-2 py-0.5 align-middle font-sans text-[0.6rem] font-bold tracking-wider text-amber-900 uppercase">
                ★ {t.offerBadge}
              </span>
            )}
          </h3>
          {available && <span className="shrink-0 font-semibold tabular-nums">{formatCents(price, lang)}</span>}
        </div>
        {description && <p className={`mt-1.5 line-clamp-3 text-sm leading-relaxed ${available ? "text-ink-3" : "text-ink-4"}`}>{description}</p>}
        <div className="mt-auto flex items-center justify-between pt-3">
          <span className="text-xs font-medium text-ink-4">
            {available ? meta : <span className="tabular-nums">{formatCents(price, lang)} · {t.soldOut}</span>}
          </span>
          {available && (
            <span className="grid size-8 place-items-center rounded-full bg-ink text-lg leading-none text-snow transition group-hover:bg-leaf" aria-hidden>
              +
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function ProductSheet({
  product: p,
  extras,
  lang,
  onClose,
  onAdd,
}: {
  product: Product;
  extras: Extra[];
  lang: Lang;
  onClose: () => void;
  onAdd: (l: CartLine) => void;
}) {
  const { t } = useLang();
  const name = (x: { name_en: string; name_es: string }) => (lang === "es" ? x.name_es : x.name_en);
  const [sel, setSel] = useState<Record<string, string[]>>(() => defaultSelection(p.groups));
  const [ex, setEx] = useState<Record<string, number>>({});
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState("");
  const optionIds = Object.values(sel).flat();
  const chosenExtras = Object.entries(ex)
    .filter(([id, n]) => n > 0 && extras.some((x) => x.id === id && x.available))
    .map(([extraId, quantity]) => ({ extraId, quantity }));
  const unit =
    p.price_cents +
    p.groups.flatMap((g) => g.options).filter((o) => optionIds.includes(o.id)).reduce((s, o) => s + o.price_delta_cents, 0) +
    chosenExtras.reduce((s, e) => s + (extras.find((x) => x.id === e.extraId)?.price_cents ?? 0) * e.quantity, 0);
  const missing = p.groups.filter((g) => (sel[g.id]?.length ?? 0) < g.min_select);

  return (
    <Modal open onClose={onClose}>
      <div className="relative">
        {p.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.image_url} alt={name(p)} className="aspect-[16/10] w-full object-cover" />
        ) : (
          <div className="h-6" />
        )}
        <button onClick={onClose} aria-label={t.close} className="absolute top-3 right-3 grid size-10 place-items-center rounded-full bg-snow/90 shadow backdrop-blur">
          ✕
        </button>
      </div>
      <div className="px-5 pt-4 pb-5 sm:px-6">
        <h2 className={`font-display text-[1.75rem] leading-tight font-medium break-words sm:text-3xl ${p.image_url ? "" : "pr-10"}`}>{name(p)}</h2>
        <p className="mt-1 text-lg font-semibold tabular-nums">{formatCents(p.price_cents, lang)}</p>
        {(lang === "es" ? p.description_es : p.description_en) && (
          <p className="mt-2 leading-relaxed text-ink-3">{lang === "es" ? p.description_es : p.description_en}</p>
        )}

        <OptionGroups groups={p.groups} sel={sel} setSel={setSel} lang={lang} />

        {extras.length > 0 && (
          <fieldset className="mt-6 min-w-0">
            <legend className="flex w-full flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 font-semibold break-words">{t.addExtras}</span>
              <span className="shrink-0 text-xs font-semibold text-ink-4">{t.optional}</span>
            </legend>
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line bg-white">
              {extras.map((x) => (
                <li key={x.id} className={`flex items-center gap-3 px-3.5 py-2.5 ${x.available ? "" : "bg-paper text-ink-4"}`}>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm leading-snug font-semibold break-words">{name(x)}</p>
                    <p className="mt-0.5 text-xs text-ink-3">
                      {x.available ? (
                        <>
                          {t.orderOf(x.quantity_included, (lang === "es" ? x.unit_es : x.unit_en) || "")} ·{" "}
                          <span className="whitespace-nowrap tabular-nums">+{formatCents(x.price_cents, lang)}</span>
                        </>
                      ) : (
                        t.outOfStock
                      )}
                    </p>
                  </div>
                  {x.available && (
                    <div className="shrink-0 origin-right scale-90">
                      <Stepper min={0} max={5} value={ex[x.id] ?? 0} onChange={(n) => setEx((s) => ({ ...s, [x.id]: n }))} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </fieldset>
        )}

        <label className="mt-6 block">
          <span className="font-semibold">{t.specialInstructions}</span>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value.slice(0, 200))}
            rows={2}
            placeholder={t.specialPlaceholder}
            className="input mt-2 resize-none"
          />
        </label>
      </div>
      <AddBar
        qty={qty}
        setQty={setQty}
        label={t.addToOrder}
        total={formatCents(unit * qty, lang)}
        disabled={missing.length > 0 || !p.available}
        onAdd={() => onAdd({ key: uuid(), kind: "product", productId: p.id, quantity: qty, optionIds, extras: chosenExtras, notes: notes.trim() })}
      />
    </Modal>
  );
}

/** Pre-selects each group's default options (e.g. 3.25% milk, potatoes, regular coffee). */
function defaultSelection(groups: Group[]): Record<string, string[]> {
  return Object.fromEntries(groups.map((g) => [g.id, g.options.filter((o) => o.is_default && o.available).slice(0, g.max_select).map((o) => o.id)]));
}

/**
 * Option groups as tap targets. Optional single-choice groups can be cleared
 * again, and a group with a "none" label shows it as its own choice
 * ("No protein"), selected while nothing else is.
 */
function OptionGroups({
  groups,
  sel,
  setSel,
  lang,
}: {
  groups: Group[];
  sel: Record<string, string[]>;
  setSel: React.Dispatch<React.SetStateAction<Record<string, string[]>>>;
  lang: Lang;
}) {
  const { t } = useLang();
  const name = (x: { name_en: string; name_es: string }) => (lang === "es" ? x.name_es : x.name_en);
  const toggle = (g: Group, oid: string) =>
    setSel((s) => {
      const cur = s[g.id] ?? [];
      if (cur.includes(oid) && (g.max_select > 1 || g.min_select === 0)) return { ...s, [g.id]: cur.filter((x) => x !== oid) };
      if (g.max_select === 1) return { ...s, [g.id]: [oid] };
      if (cur.length >= g.max_select) return s;
      return { ...s, [g.id]: [...cur, oid] };
    });
  /*
   * Each choice is a card: a radio / check mark, then the name with its price
   * on its own line underneath, so the two can never overlap and long names
   * wrap freely. Two columns only when the group itself is wide enough (a
   * container query, not the screen width): about 430 px phones and up; one column below,
   * where a long word like "(decaffeinated)" would otherwise have to break.
   */
  const card = (on: boolean) =>
    `grid min-h-15 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 rounded-xl border px-3.5 py-2.5 text-left text-sm transition ${
      on ? "border-leaf bg-leaf-l text-leaf-dp ring-1 ring-leaf" : "border-line bg-white text-ink hover:border-ink-4"
    }`;
  const mark = (on: boolean, multi: boolean) => (
    <span
      aria-hidden
      className={`grid size-5 shrink-0 place-items-center border-2 text-[0.7rem] leading-none font-bold transition ${multi ? "rounded-md" : "rounded-full"} ${
        on ? "border-leaf bg-leaf text-white" : "border-ink-4/60 bg-white text-transparent"
      }`}
    >
      ✓
    </span>
  );
  return (
    <>
      {groups.map((g) => {
        const none = g.min_select === 0 && g.none_label_en ? (lang === "es" ? g.none_label_es || g.none_label_en : g.none_label_en) : null;
        const empty = (sel[g.id]?.length ?? 0) === 0;
        const multi = g.max_select > 1;
        return (
          <fieldset key={g.id} className="mt-6 min-w-0" data-testid="option-group">
            <legend className="flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="min-w-0 font-semibold break-words">{name(g)}</span>
              <span className={`shrink-0 text-xs font-semibold ${g.min_select > 0 ? "text-st-new" : "text-ink-4"}`}>
                {g.min_select > 0 ? t.required : multi ? t.chooseUpTo(g.max_select) : t.optional}
              </span>
            </legend>
            <div className="@container mt-2">
              <div className="grid grid-cols-1 gap-2 @[22rem]:grid-cols-2">
                {none && (
                  <button type="button" aria-pressed={empty} data-testid="none-choice" onClick={() => setSel((s) => ({ ...s, [g.id]: [] }))} className={card(empty)}>
                    {mark(empty, false)}
                    <span className={`min-w-0 leading-snug break-words ${empty ? "font-semibold" : "font-medium"}`}>{none}</span>
                  </button>
                )}
                {g.options.map((o) => {
                  const on = !!sel[g.id]?.includes(o.id);
                  return (
                    <button key={o.id} type="button" aria-pressed={on} onClick={() => toggle(g, o.id)} className={card(on)} data-testid="option-card">
                      {mark(on, multi)}
                      <span className="flex min-w-0 flex-col">
                        <span className={`leading-snug break-words ${on ? "font-semibold" : "font-medium"}`}>{name(o)}</span>
                        {o.price_delta_cents > 0 && (
                          <span className={`mt-0.5 text-xs whitespace-nowrap tabular-nums ${on ? "text-leaf-dp" : "text-ink-3"}`} data-testid="option-price">
                            +{formatCents(o.price_delta_cents, lang)}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </fieldset>
        );
      })}
    </>
  );
}

/** One offer in the "Special offers" row. */
function OfferCard({ promo: pr, lang, onOpen, onOrder }: { promo: PromotionView; lang: Lang; onOpen: () => void; onOrder: () => void }) {
  const { t } = useLang();
  const title = lang === "es" ? pr.title_es : pr.title_en;
  return (
    <div className={`flex w-44 shrink-0 snap-start flex-col overflow-hidden rounded-2xl border border-line bg-white ${pr.orderable ? "" : "opacity-60"}`} data-testid="offer-card">
      <button onClick={onOpen} className="relative block aspect-[9/16] w-full bg-ink" aria-label={title}>
        {pr.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pr.image_url} alt={title} loading="lazy" className="h-full w-full object-contain" />
        ) : (
          <span className="absolute inset-0 grid place-items-center p-4 text-center font-display text-xl text-snow">{title}</span>
        )}
      </button>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <p className="text-sm leading-tight font-semibold">{title}</p>
        <PromoPrice promo={pr} lang={lang} small />
        <button className="btn-leaf btn-sm mt-auto w-full" disabled={!pr.orderable} onClick={onOrder}>
          {pr.orderable ? (lang === "es" ? pr.cta_es : pr.cta_en) || t.orderNow : t.soldOut}
        </button>
      </div>
    </div>
  );
}

function PromoPrice({ promo: pr, lang, small }: { promo: PromotionView; lang: Lang; small?: boolean }) {
  const { t } = useLang();
  if (!pr.products.length) return null;
  const saving = pr.regular_cents - pr.price_cents;
  return (
    <p className={`flex flex-wrap items-baseline gap-x-2 ${small ? "text-sm" : "text-lg"}`} data-testid="promo-price">
      {saving > 0 && <span className="text-ink-4 line-through tabular-nums">{formatCents(pr.regular_cents, lang)}</span>}
      <b className="tabular-nums">{formatCents(pr.price_cents, lang)}</b>
      {saving > 0 && !small && <span className="text-sm font-semibold text-leaf">{t.youSave(formatCents(saving, lang))}</span>}
    </p>
  );
}

/**
 * The promotional popup: dark, blurred backdrop, the whole flyer (never
 * cropped or stretched), a clear close button and a working ORDER NOW.
 */
function PromoPopup({
  promos,
  index,
  lang,
  onIndex,
  onClose,
  onOrder,
}: {
  promos: PromotionView[];
  index: number;
  lang: Lang;
  onIndex: (i: number) => void;
  onClose: () => void;
  onOrder: (p: PromotionView) => void;
}) {
  const { t } = useLang();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const pr = promos[Math.min(index, promos.length - 1)];
  if (!pr) return null;
  const title = lang === "es" ? pr.title_es : pr.title_en;
  const desc = lang === "es" ? pr.description_es : pr.description_en;
  return (
    <div
      className="animate-fade fixed inset-0 z-[60] flex flex-col items-center overflow-y-auto overscroll-contain bg-ink/80 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="promo-popup"
    >
      {/* my-auto: centred while it fits; on a short (landscape) screen it scrolls instead of being cut off. */}
      <div className="relative my-auto flex w-full max-w-md flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} aria-label={t.closeOffer} className="absolute -top-1 right-0 z-10 grid size-11 place-items-center rounded-full bg-snow text-lg font-bold text-ink shadow-lg sm:-right-14" data-testid="promo-close">
          ✕
        </button>
        {pr.image_url ? (
          <picture className="block min-h-0">
            {pr.image_wide_url && <source media="(min-aspect-ratio: 4/3)" srcSet={pr.image_wide_url} />}
            <img src={pr.image_url} alt={title} className="max-h-[68dvh] w-auto max-w-full rounded-2xl object-contain shadow-2xl [@media(max-height:520px)]:max-h-[55dvh]" data-testid="promo-flyer" />
          </picture>
        ) : (
          <div className="w-full rounded-2xl bg-snow p-8 text-center">
            <p className="eyebrow text-leaf">{t.specialOffers}</p>
            <h2 className="mt-2 font-display text-4xl font-medium">{title}</h2>
            {desc && <p className="mt-3 text-ink-3">{desc}</p>}
          </div>
        )}
        <div className="flex w-full flex-col items-center gap-2 rounded-2xl bg-snow/95 px-4 py-3 text-ink">
          {pr.image_url && <p className="text-center font-semibold">{title}</p>}
          <PromoPrice promo={pr} lang={lang} />
          <button className="btn-leaf btn-xl w-full text-lg font-bold tracking-wide" onClick={() => onOrder(pr)} data-testid="promo-order-now">
            {(lang === "es" ? pr.cta_es : pr.cta_en) || t.orderNow}
          </button>
        </div>
        {promos.length > 1 && (
          <div className="flex items-center gap-3 text-snow">
            <button aria-label={t.prevOffer} className="grid size-9 place-items-center rounded-full bg-snow/20" onClick={() => onIndex((index - 1 + promos.length) % promos.length)}>
              ‹
            </button>
            {promos.map((p, i) => (
              <span key={p.id} className={`size-2 rounded-full ${i === index ? "bg-snow" : "bg-snow/40"}`} />
            ))}
            <button aria-label={t.nextOffer} className="grid size-9 place-items-center rounded-full bg-snow/20" onClick={() => onIndex((index + 1) % promos.length)}>
              ›
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Choices for each product of an offer, then into the cart at the offer price. */
function PromoSheet({
  promo: pr,
  products,
  lang,
  onClose,
  onAdd,
}: {
  promo: PromotionView;
  products: Map<string, Product>;
  lang: Lang;
  onClose: () => void;
  onAdd: (l: CartLine) => void;
}) {
  const { t } = useLang();
  const name = (x: { name_en: string; name_es: string }) => (lang === "es" ? x.name_es : x.name_en);
  const comps = pr.products.map((x) => ({ x, p: products.get(x.product_id) })).filter((c): c is { x: typeof c.x; p: Product } => !!c.p);
  const [sels, setSels] = useState(() => comps.map((c) => defaultSelection(promoGroups(c.p, c.x.excluded_group_ids))));
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState("");
  const deltas = comps.reduce(
    (sum, c, i) => sum + c.p.groups.flatMap((g) => g.options).filter((o) => Object.values(sels[i]).flat().includes(o.id)).reduce((s2, o) => s2 + o.price_delta_cents, 0),
    0,
  );
  const missing = comps.some((c, i) => promoGroups(c.p, c.x.excluded_group_ids).some((g) => (sels[i][g.id]?.length ?? 0) < g.min_select));
  const ok = pr.orderable && comps.length === pr.products.length && comps.every((c) => c.p.available);
  return (
    <Modal open onClose={onClose}>
      <div className="relative px-5 pt-6 sm:px-6">
        <button onClick={onClose} aria-label={t.close} className="absolute top-3 right-3 grid size-10 place-items-center rounded-full bg-paper">
          ✕
        </button>
        <p className="eyebrow text-amber-700">★ {t.offerBadge}</p>
        <h2 className="mt-1 pr-10 font-display text-[1.75rem] leading-tight font-medium break-words sm:text-3xl">{name({ name_en: pr.title_en, name_es: pr.title_es })}</h2>
        <PromoPrice promo={pr} lang={lang} />
        <p className="mt-1 text-sm text-ink-3">
          {t.offerIncludes}: {comps.map((c) => name(c.p)).join(" + ")}
        </p>
      </div>
      <div className="px-5 pb-5 sm:px-6" data-testid="promo-sheet">
        {comps.map((c, i) => {
          const groups = promoGroups(c.p, c.x.excluded_group_ids);
          if (!groups.length) return null;
          return (
            <section key={`${c.x.product_id}-${i}`} className="mt-6 rounded-2xl border border-line p-3.5 sm:p-4">
              <h3 className="font-semibold">{t.chooseFor(name(c.p))}</h3>
              <OptionGroups
                groups={groups}
                sel={sels[i]}
                setSel={(u) => setSels((all) => all.map((x, j) => (j === i ? (typeof u === "function" ? u(x) : u) : x)))}
                lang={lang}
              />
            </section>
          );
        })}
        <label className="mt-6 block">
          <span className="font-semibold">{t.specialInstructions}</span>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value.slice(0, 200))} rows={2} placeholder={t.specialPlaceholder} className="input mt-2 resize-none" />
        </label>
        {!ok && <p className="mt-4 rounded-xl bg-st-cancel-bg px-3.5 py-2.5 text-sm text-st-cancel">{t.offerUnavailable}</p>}
      </div>
      <AddBar
        qty={qty}
        setQty={setQty}
        label={t.addOffer}
        total={formatCents((pr.price_cents + deltas) * qty, lang)}
        disabled={missing || !ok}
        testId="promo-add"
        onAdd={() =>
          onAdd({
            key: uuid(),
            kind: "promo",
            promotionId: pr.id,
            quantity: qty,
            components: comps.map((c, i) => ({ productId: c.x.product_id, optionIds: Object.values(sels[i]).flat() })),
            notes: notes.trim(),
          })
        }
      />
    </Modal>
  );
}

function ExtraSheet({ extra: x, lang, onClose, onAdd }: { extra: Extra; lang: Lang; onClose: () => void; onAdd: (l: CartLine) => void }) {
  const { t } = useLang();
  const [qty, setQty] = useState(1);
  const name = lang === "es" ? x.name_es : x.name_en;
  const desc = lang === "es" ? x.description_es : x.description_en;
  const orderOf = t.orderOf(x.quantity_included, (lang === "es" ? x.unit_es : x.unit_en) || "");
  return (
    <Modal open onClose={onClose}>
      <div className="relative">
        {x.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={x.image_url} alt={name} className="aspect-[16/10] w-full object-cover" />
        ) : (
          <div className="h-6" />
        )}
        <button onClick={onClose} aria-label={t.close} className="absolute top-3 right-3 grid size-10 place-items-center rounded-full bg-snow/90 shadow backdrop-blur">
          ✕
        </button>
      </div>
      <div className="px-5 pt-4 pb-5 sm:px-6">
        <p className="eyebrow text-leaf">{t.extras}</p>
        <h2 className="mt-1 pr-10 font-display text-[1.75rem] leading-tight font-medium break-words sm:text-3xl">{name}</h2>
        <p className="mt-1 text-lg font-semibold tabular-nums">{formatCents(x.price_cents, lang)}</p>
        <p className="mt-2 text-ink-3">{orderOf}</p>
        {desc && desc !== orderOf && <p className="mt-1 text-ink-3">{desc}</p>}
      </div>
      <AddBar
        qty={qty}
        setQty={setQty}
        label={t.addToOrder}
        total={formatCents(x.price_cents * qty, lang)}
        disabled={!x.available}
        onAdd={() => onAdd({ key: uuid(), kind: "extra", extraId: x.id, quantity: qty, notes: "" })}
      />
    </Modal>
  );
}

/**
 * The quantity + add button at the foot of every item sheet. Pinned to the
 * bottom of the sheet while its content scrolls, so it is always reachable.
 * One row at every width: on narrow sheets (a container query) the button
 * shows a short label with the total underneath; the full label otherwise.
 */
function AddBar({
  qty,
  setQty,
  label,
  total,
  disabled,
  onAdd,
  testId,
}: {
  qty: number;
  setQty: (n: number) => void;
  label: string;
  total: string;
  disabled: boolean;
  onAdd: () => void;
  testId?: string;
}) {
  const { t } = useLang();
  return (
    <div className="@container sticky bottom-0 z-10 border-t border-line bg-snow/95 px-5 py-3 backdrop-blur sm:px-6" data-testid="add-bar">
      <div className="flex items-center gap-3">
        <Stepper value={qty} onChange={setQty} />
        <button
          className="btn-leaf min-h-13 min-w-0 flex-1 flex-col gap-0 px-4 py-2 text-[0.95rem] leading-tight @md:flex-row @md:gap-2 @md:py-3.5 @md:text-base"
          aria-label={`${label} · ${total}`}
          disabled={disabled}
          data-testid={testId}
          onClick={onAdd}
        >
          <span className="text-center @md:hidden">{t.addShort}</span>
          <span className="hidden @md:inline">{label}</span>
          <span className="text-sm font-bold whitespace-nowrap tabular-nums @md:text-base">
            <span className="hidden @md:inline" aria-hidden>
              ·{" "}
            </span>
            {total}
          </span>
        </button>
      </div>
    </div>
  );
}

function Stepper({ value, onChange, min = 1, max = 20 }: { value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  return (
    <div className="flex items-center rounded-full border border-line bg-white">
      <button type="button" aria-label="−" className="grid size-11 place-items-center text-xl disabled:opacity-30" disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span className="w-6 text-center font-semibold tabular-nums">{value}</span>
      <button type="button" aria-label="+" className="grid size-11 place-items-center text-xl disabled:opacity-30" disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

function CartSheet({
  open,
  onClose,
  lang,
  cart,
  setCart,
  products,
  extras,
  promos,
  unitPrice,
  subtotal,
  taxBps,
  taxLabel,
  tableCode,
  orderType,
  onChangeOrderType,
  onPlaced,
  onFailed,
}: {
  open: boolean;
  onClose: () => void;
  lang: Lang;
  cart: CartLine[];
  setCart: React.Dispatch<React.SetStateAction<CartLine[]>>;
  products: Map<string, Product>;
  extras: Map<string, Extra>;
  promos: Map<string, PromotionView>;
  unitPrice: (l: CartLine) => number;
  subtotal: number;
  taxBps: number;
  taxLabel: string;
  tableCode: string;
  orderType: OrderType | null;
  onChangeOrderType?: () => void;
  onPlaced: (r: { orderId: string; token: string; orderNumber: number }) => void;
  onFailed: () => void;
}) {
  const { t } = useLang();
  const [customerName, setCustomerName] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Display only — the server recomputes every amount. No tip, no payment here:
  // the customer pays this total at the counter.
  const totals = computeTotals(subtotal, taxBps, "CARD", null);
  const cashTotal = computeTotals(subtotal, taxBps, "CASH", null).totalCents;
  // One request id per attempt at this exact order: retries and double taps
  // can never create two orders. It changes only when the order changes.
  const sigStr = JSON.stringify(cart);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const requestId = useMemo(() => uuid(), [sigStr]);

  const submit = async () => {
    if (busy) return;
    if (onChangeOrderType && !orderType) return onChangeOrderType(); // BAR: choose first
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ orderId: string; token: string; orderNumber: number }>("/api/orders", {
        method: "POST",
        json: {
          tableCode,
          clientRequestId: requestId,
          language: lang,
          customerName: customerName.trim() || null,
          notes: notes.trim() || null,
          ...(orderType ? { orderType } : {}),
          items: cart.map((l) =>
            l.kind === "extra"
              ? { extraId: l.extraId, quantity: l.quantity, notes: l.notes || null }
              : l.kind === "promo"
                ? { promotionId: l.promotionId, quantity: l.quantity, components: l.components, notes: l.notes || null }
                : { productId: l.productId, quantity: l.quantity, optionIds: l.optionIds, extras: l.extras, notes: l.notes || null },
          ),
        },
      });
      onPlaced(r);
    } catch (e) {
      setError((e as Error).message || t.tryAgain);
      setBusy(false);
      onFailed();
    }
  };

  const name = (x: { name_en: string; name_es: string }) => (lang === "es" ? x.name_es : x.name_en);

  return (
    <Modal open={open} onClose={onClose} title={t.yourOrder}>
      <div className="px-6 py-4">
        {cart.length === 0 ? (
          <p className="py-10 text-center text-ink-3">{t.empty}</p>
        ) : (
          <ul className="divide-y divide-line">
            {cart.map((l) => {
              if (l.kind === "promo") {
                const pr = promos.get(l.promotionId);
                if (!pr) return null;
                return (
                  <li key={l.key} className="flex gap-3 py-4" data-testid="cart-promo-line">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">
                        <span className="mr-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[0.65rem] font-bold text-amber-900 uppercase">★ {t.offerBadge}</span>
                        {name({ name_en: pr.title_en, name_es: pr.title_es })}
                      </p>
                      {l.components.map((c, i) => {
                        const p = products.get(c.productId);
                        const opts = p ? p.groups.flatMap((g) => g.options).filter((o) => c.optionIds.includes(o.id)) : [];
                        return (
                          <p key={i} className="text-sm text-ink-3">
                            {p ? name(p) : "—"}
                            {opts.length > 0 && ` · ${opts.map(name).join(" · ")}`}
                          </p>
                        );
                      })}
                      {l.notes && <p className="mt-0.5 text-sm break-words text-st-new italic">“{l.notes}”</p>}
                      <div className="mt-2 flex items-center gap-3">
                        <div className="origin-left scale-90">
                          <Stepper value={l.quantity} onChange={(q) => setCart((c) => c.map((x) => (x.key === l.key ? { ...x, quantity: q } : x)))} />
                        </div>
                        <button className="text-xs font-semibold text-ink-3 underline" onClick={() => setCart((c) => c.filter((x) => x.key !== l.key))}>
                          {t.remove}
                        </button>
                      </div>
                    </div>
                    <div className="text-right">
                      {pr.regular_cents > pr.price_cents && (
                        <p className="text-xs text-ink-4 line-through tabular-nums">{formatCents((unitPrice(l) + pr.regular_cents - pr.price_cents) * l.quantity, lang)}</p>
                      )}
                      <p className="font-semibold tabular-nums">{formatCents(unitPrice(l) * l.quantity, lang)}</p>
                    </div>
                  </li>
                );
              }
              const base = l.kind === "extra" ? extras.get(l.extraId) : products.get(l.productId);
              if (!base) return null;
              const p = l.kind === "product" ? products.get(l.productId) : undefined;
              const opts = p && l.kind === "product" ? p.groups.flatMap((g) => g.options).filter((o) => l.optionIds.includes(o.id)) : [];
              const exs = l.kind === "product" ? l.extras.map((e) => ({ x: extras.get(e.extraId), n: e.quantity })).filter((e) => e.x) : [];
              return (
                <li key={l.key} className="flex gap-3 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold break-words">{name(base)}</p>
                    {opts.length > 0 && <p className="text-sm text-ink-3">{opts.map(name).join(" · ")}</p>}
                    {exs.length > 0 && <p className="text-sm text-ink-3">+ {exs.map((e) => `${e.n > 1 ? `${e.n}× ` : ""}${name(e.x!)}`).join(", ")}</p>}
                    {l.notes && <p className="mt-0.5 text-sm break-words text-st-new italic">“{l.notes}”</p>}
                    <div className="mt-2 flex items-center gap-3">
                      <div className="origin-left scale-90">
                        <Stepper value={l.quantity} onChange={(q) => setCart((c) => c.map((x) => (x.key === l.key ? { ...x, quantity: q } : x)))} />
                      </div>
                      <button className="text-xs font-semibold text-ink-3 underline" onClick={() => setCart((c) => c.filter((x) => x.key !== l.key))}>
                        {t.remove}
                      </button>
                    </div>
                  </div>
                  <p className="shrink-0 font-semibold whitespace-nowrap tabular-nums">{formatCents(unitPrice(l) * l.quantity, lang)}</p>
                </li>
              );
            })}
          </ul>
        )}

        {cart.length > 0 && (
          <>
            {onChangeOrderType && (
              <div className="mt-4 flex min-w-0 items-center justify-between gap-3 rounded-2xl bg-paper px-4 py-3" data-testid="cart-order-type">
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-ink-4">{t.orderTypeLabel}</span>
                  <span className="block font-semibold break-words">{orderType ? ORDER_TYPE_LABEL[lang][orderType] : "—"}</span>
                </span>
                <button type="button" className="btn-ghost btn-sm shrink-0" onClick={onChangeOrderType}>
                  {t.orderTypeChange}
                </button>
              </div>
            )}
            <div className="mt-4 grid gap-3">
              <input className="input" placeholder={t.yourName} value={customerName} maxLength={60} onChange={(e) => setCustomerName(e.target.value)} />
              <textarea className="input resize-none" rows={2} placeholder={t.orderNotes} value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <dl className="mt-6 space-y-1.5 text-sm">
              <div className="flex justify-between text-ink-3">
                <dt>{t.subtotal}</dt>
                <dd className="tabular-nums">{formatCents(totals.subtotalCents, lang)}</dd>
              </div>
              <div className="flex justify-between text-ink-3">
                <dt>{t.taxLabel(taxLabel, taxBps)}</dt>
                <dd className="tabular-nums">{formatCents(totals.taxCents, lang)}</dd>
              </div>
              <div className="flex items-baseline justify-between border-t border-line pt-2 text-xl font-semibold" data-testid="order-total">
                <dt className="tracking-wide uppercase">{t.totalToPay}</dt>
                <dd className="tabular-nums">{formatCents(totals.totalCents, lang)}</dd>
              </div>
            </dl>

            <section className="mt-4 rounded-2xl border border-line bg-paper p-4" aria-labelledby="pay-title">
              <p id="pay-title" className="eyebrow text-leaf">
                {t.payAtCounterTitle}
              </p>
              <p className="mt-1 font-display text-lg font-medium">{t.pleasePay}</p>
              <p className="mt-1 text-sm text-ink-3">{t.counterMethods}</p>
              {cashTotal !== totals.totalCents && (
                <p className="mt-1 text-xs text-ink-3">{t.cashRoundedNote(formatCents(cashTotal, lang))}</p>
              )}
            </section>
            {error && <p className="mt-3 rounded-xl bg-st-cancel-bg px-3.5 py-2.5 text-sm text-st-cancel">{error}</p>}
            <button className="btn-primary btn-xl mt-4 w-full" onClick={submit} disabled={busy}>
              {busy ? (
                <>
                  <Spinner /> {t.placing}
                </>
              ) : (
                <>
                  {t.submitOrder}
                </>
              )}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
