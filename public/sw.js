// El Mercadito — service worker for customer order notifications.
// It only shows notifications and opens the order page; it caches nothing.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: "El Mercadito", body: event.data ? event.data.text() : "" };
  }
  const url = typeof d.url === "string" && d.url.startsWith("/") ? d.url : "/";
  event.waitUntil(
    (async () => {
      // Open order pages refresh at once.
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) w.postMessage({ type: "order-update", event: d.event, tag: d.tag });
      await self.registration.showNotification(d.title || "El Mercadito", {
        body: d.body || "",
        tag: d.tag || "el-mercadito",
        renotify: true,
        icon: "/favicon.ico",
        badge: "/favicon.ico",
        data: { url },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = (event.notification.data && event.notification.data.url) || "/";
  const target = new URL(path, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if (new URL(w.url).pathname === target.pathname && "focus" in w) return w.focus();
      }
      return self.clients.openWindow(target.href);
    })(),
  );
});
