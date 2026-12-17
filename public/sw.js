// El Mercadito — service worker for order notifications (customers) and
// ticket notifications (Barista / Kitchen devices). It only shows
// notifications and opens the right page; it caches nothing.
// The custom order sound is played by the open board; a notification shown
// from here uses the phone's own notification sound.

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
      for (const w of wins) w.postMessage({ type: d.staff ? "staff-update" : "order-update", event: d.event, tag: d.tag });
      // A staff board that is open on screen already plays its own sound, so
      // the system notification is skipped there (except on iOS, which
      // requires every push to show one).
      const ios = /iPad|iPhone|iPod/.test(self.navigator.userAgent) || (/Macintosh/.test(self.navigator.userAgent) && self.navigator.maxTouchPoints > 1);
      if (d.staff && d.event !== "test" && !ios && wins.some((w) => w.visibilityState === "visible" && new URL(w.url).pathname === url)) return;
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
