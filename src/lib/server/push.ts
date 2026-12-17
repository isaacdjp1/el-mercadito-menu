import "server-only";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { after } from "next/server";
import type { Lang, Order } from "@/lib/types";
import { db } from "./db";
import { etaOf, readyClock } from "@/lib/eta";

/**
 * Web push for customer orders.
 *
 * - VAPID keys: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY if set, otherwise a pair
 *   generated on first use and kept in the server-only `push_config` table.
 *   The private key never leaves the server.
 * - A subscription belongs to exactly one order (the browser that subscribed
 *   holds that order's private token). Messages for an order are only ever
 *   sent to that order's subscriptions.
 * - The server POSTs to the subscription endpoint, so endpoints are limited to
 *   the browsers' push services (no requests to arbitrary hosts).
 * - Expired subscriptions (404/410) are deleted; repeated failures too.
 */

export type PushEvent = "subscribed" | "accepted" | "preparing" | "cancelled" | "estimate" | "ready" | "completed";

const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
  /(^|\.)push\.apple\.com$/,
];
const MAX_FAILURES = 5;

/** Only for the automated tests: a local mock push service. Never honoured on Vercel. */
function testOrigin() {
  const o = process.env.PUSH_TEST_ENDPOINT_ORIGIN;
  return o && !process.env.VERCEL && /^https:\/\/127\.0\.0\.1:\d+$/.test(o) ? o : null;
}

export function allowedEndpoint(endpoint: string) {
  const t = testOrigin();
  if (t && endpoint.startsWith(t + "/")) return true;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && !u.username && PUSH_HOSTS.some((r) => r.test(u.hostname));
  } catch {
    return false;
  }
}

let cached: { publicKey: string; privateKey: string } | null = null;

async function vapidKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  if (cached) return cached;
  const d = db();
  let row = (await d.select("push_config", { id: 1 }))[0];
  if (!row) {
    const k = generateVAPIDKeys();
    try {
      await d.insert("push_config", { id: 1, vapid_public_key: k.publicKey, vapid_private_key: k.privateKey });
    } catch {
      // Another instance created it first: use theirs.
    }
    row = (await d.select("push_config", { id: 1 }))[0];
  }
  if (!row) throw new Error("Push keys unavailable");
  cached = { publicKey: row.vapid_public_key, privateKey: row.vapid_private_key };
  return cached;
}

export async function vapidPublicKey() {
  return (await vapidKeys()).publicKey;
}

function subject() {
  if (process.env.VAPID_SUBJECT) return process.env.VAPID_SUBJECT;
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (host) return `https://${host}`;
  if (process.env.PUBLIC_BASE_URL?.startsWith("https://")) return process.env.PUBLIC_BASE_URL;
  return "mailto:orders@elmercadito.invalid";
}

/** Only the order number, status and timing: no names, items or amounts. */
export function pushMessage(ev: PushEvent, o: Order, lang: Lang) {
  const n = o.order_number;
  const eta = etaOf(o);
  const at = eta ? readyClock(eta, lang) : null;
  const es = lang === "es";
  switch (ev) {
    case "subscribed":
      return es
        ? { title: `Pedido #${n} recibido`, body: "Notificaciones activadas. Te avisaremos cuando sea aceptado, cuando empiece la preparación y cuando esté listo." }
        : { title: `Order #${n} received`, body: "Notifications are on. We'll let you know when it's accepted, when preparation starts and when it's ready." };
    case "preparing":
      return es
        ? { title: `Pedido #${n} en preparación`, body: at ? `Estamos preparando tu pedido. Hora estimada: ${at}` : "Estamos preparando tu pedido." }
        : { title: `Order #${n} is being prepared`, body: at ? `We're preparing your order. Expected ready time: ${at}.` : "We're preparing your order." };
    case "accepted":
      return es
        ? { title: `Pedido #${n} aceptado`, body: at ? `Tiempo estimado: ${o.prep_minutes} min. Hora estimada de entrega: ${at}` : "Tu pedido fue aceptado." }
        : { title: `Order #${n} accepted`, body: at ? `Estimated preparation time: ${o.prep_minutes} min. Expected ready time: ${at}.` : "Your order has been accepted." };
    case "estimate":
      return es
        ? { title: `Pedido #${n}: nuevo tiempo estimado`, body: `Ahora: ${o.prep_minutes} min. Hora estimada de entrega: ${at}` }
        : { title: `Order #${n}: new estimate`, body: `Now ${o.prep_minutes} min. Expected ready time: ${at}.` };
    case "ready":
      return es
        ? { title: `¡Pedido #${n} listo!`, body: "Tu pedido está listo y va camino a tu mesa." }
        : { title: `Order #${n} is ready!`, body: "Your order is ready and on its way to your table." };
    case "completed":
      return es ? { title: `Pedido #${n} entregado`, body: "¡Gracias! Buen provecho." } : { title: `Order #${n} completed`, body: "Thank you! Enjoy." };
    case "cancelled":
      return es
        ? { title: `Pedido #${n} cancelado`, body: "Tu pedido fue cancelado. Pregunta en el mostrador si tienes dudas." }
        : { title: `Order #${n} cancelled`, body: "Your order was cancelled. Please ask at the counter if you have questions." };
  }
}

/** One push to one subscription: "ok", "gone" (expired: delete it) or "fail" (try again later). */
export async function pushTo(sub: { endpoint: string; p256dh: string; auth: string }, payload: string, urgency: "normal" | "high" = "normal") {
  const keys = await vapidKeys();
  try {
    await sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, {
      vapidDetails: { subject: subject(), publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 3600,
      urgency,
      timeout: 8000,
    });
    return "ok" as const;
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    return status === 404 || status === 410 ? ("gone" as const) : ("fail" as const);
  }
}

/** Sends one event to the subscriptions of one order. Returns how many were delivered. */
export async function sendOrderPush(orderId: string, ev: PushEvent, onlyEndpoint?: string) {
  const d = db();
  const subs = (await d.select("push_subscriptions", { order_id: orderId })).filter((s) => !onlyEndpoint || s.endpoint === onlyEndpoint);
  if (!subs.length) return 0;
  const order = (await d.select("orders", { id: orderId }))[0];
  if (!order) return 0;
  const table = (await d.select("dining_tables", { id: order.table_id }))[0];
  const url = `/order/${order.id}?token=${encodeURIComponent(order.public_token)}${table ? `&table=${encodeURIComponent(table.code)}` : ""}`;
  const keys = await vapidKeys();
  let delivered = 0;
  await Promise.all(
    subs.map(async (s) => {
      const msg = pushMessage(ev, order, s.lang);
      const payload = JSON.stringify({ ...msg, tag: `order-${order.id}`, url, event: ev, order: order.order_number });
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
          vapidDetails: { subject: subject(), publicKey: keys.publicKey, privateKey: keys.privateKey },
          TTL: 3600,
          urgency: ev === "ready" || ev === "cancelled" ? "high" : "normal",
          timeout: 8000,
        });
        delivered++;
        await d.update("push_subscriptions", { id: s.id }, { last_sent_at: new Date().toISOString(), failures: 0 });
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410 || s.failures + 1 >= MAX_FAILURES) await d.remove("push_subscriptions", { id: s.id });
        else await d.update("push_subscriptions", { id: s.id }, { failures: s.failures + 1 });
      }
    }),
  );
  return delivered;
}

/** Fire-and-forget after the response is sent (so staff actions stay fast). */
export function notifyOrder(orderId: string, ev: PushEvent) {
  const run = () =>
    sendOrderPush(orderId, ev).catch((e) => {
      console.error("push failed", ev, (e as Error).message);
    });
  try {
    after(run);
  } catch {
    void run();
  }
}
