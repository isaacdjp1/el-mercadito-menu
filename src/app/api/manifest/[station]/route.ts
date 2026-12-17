/**
 * Home Screen manifest for the station boards, so a phone added from /barista
 * or /kitchen opens straight on its board (iOS needs a Home Screen app for
 * web push). Public: it holds no data.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/manifest/[station]">) {
  const { station } = await ctx.params;
  const path = station === "kitchen" ? "/kitchen" : "/barista";
  const name = station === "kitchen" ? "El Mercadito · Kitchen" : "El Mercadito · Barista";
  return Response.json(
    {
      id: path,
      name,
      short_name: station === "kitchen" ? "Kitchen" : "Barista",
      start_url: path,
      scope: "/",
      display: "standalone",
      background_color: "#1c1917",
      theme_color: "#1c1917",
      icons: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    { headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=3600" } },
  );
}
