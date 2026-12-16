import type { MetadataRoute } from "next";

/** Site-wide web app manifest. Order pages link their own (see /api/orders/[id]/manifest). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "El Mercadito",
    short_name: "El Mercadito",
    description: "Dine-in QR ordering for El Mercadito, Leamington, Ontario.",
    start_url: "/",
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
}
