import { db } from "@/lib/server/db";

/**
 * Per-order web app manifest. Adding an order page to the Home Screen (needed
 * for web push on iPhone/iPad, iOS 16.4+) opens that same order, with its
 * private token, from the icon. Only answered for the order's own token, and
 * never cached by shared caches.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/orders/[id]/manifest">) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  const table = url.searchParams.get("table") ?? "";
  const lang = url.searchParams.get("lang") === "es" ? "es" : "en";
  const order = /^[0-9a-f-]{36}$/i.test(id) && token ? (await db().select("orders", { id }))[0] : null;
  if (!order || order.public_token !== token) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  const start = `/order/${order.id}?token=${encodeURIComponent(token)}${/^[a-z0-9]{4,40}$/i.test(table) ? `&table=${table}` : ""}`;
  const manifest = {
    // A distinct id per order: installing a second order doesn't replace the first.
    id: `/order/${order.id}`,
    name: lang === "es" ? `El Mercadito · Pedido #${order.order_number}` : `El Mercadito · Order #${order.order_number}`,
    short_name: `Mercadito #${order.order_number}`,
    lang,
    start_url: start,
    scope: "/",
    display: "standalone",
    background_color: "#faf9f6",
    theme_color: "#faf9f6",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "content-type": "application/manifest+json", "cache-control": "private, no-store", "referrer-policy": "no-referrer" },
  });
}
