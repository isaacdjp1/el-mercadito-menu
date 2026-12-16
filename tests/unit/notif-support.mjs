// Which notification experience each browser gets.  Run: npx tsx tests/unit/notif-support.mjs
import { notifSupport, isAppleMobile } from "../../src/lib/notif-support.ts";

let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  iphoneChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1",
  ipadDesktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36",
  macSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  firefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0",
};
const full = { hasServiceWorker: true, hasPushManager: true, hasNotification: true, permission: "default", standalone: false };
const none = { hasServiceWorker: true, hasPushManager: false, hasNotification: false, permission: null, standalone: false };
const f = (ua, platform, touch, caps) => ({ userAgent: UA[ua], platform, maxTouchPoints: touch, ...caps });

console.log("\n■ Browsers");
ok(notifSupport(f("android", "Linux armv8l", 5, full)) === "supported", "Android Chrome (tab): web push offered");
ok(notifSupport(f("firefox", "Win32", 0, full)) === "supported", "desktop Firefox: web push offered");
ok(notifSupport(f("macSafari", "MacIntel", 0, full)) === "supported", "Safari on macOS 13+: web push offered");
ok(notifSupport(f("iphone", "iPhone", 5, none)) === "ios-install", "iPhone Safari tab: Add to Home Screen guidance");
ok(notifSupport(f("iphoneChrome", "iPhone", 5, none)) === "ios-install", "Chrome on iPhone (tab): Add to Home Screen guidance");
ok(notifSupport(f("ipadDesktop", "MacIntel", 5, none)) === "ios-install", "iPad (desktop-class Safari): recognised as iPad, guidance");
ok(notifSupport(f("iphone", "iPhone", 5, { ...full, standalone: true })) === "supported", "iPhone Home Screen app on iOS 16.4+: web push offered");
ok(notifSupport(f("iphone", "iPhone", 5, { ...none, standalone: true })) === "ios-old", "iPhone Home Screen app before iOS 16.4: honest 'not supported'");
ok(notifSupport(f("macSafari", "MacIntel", 0, none)) === "unsupported", "old desktop browser without push: not supported (no iOS guidance)");
ok(notifSupport(f("android", "Linux armv8l", 5, { ...full, permission: "denied" })) === "denied", "permission blocked: says so, never asks again");
ok(notifSupport(f("android", "Linux armv8l", 5, { ...full, permission: "granted" })) === "supported", "permission already granted: supported");
ok(!isAppleMobile({ userAgent: UA.macSafari, platform: "MacIntel", maxTouchPoints: 0 }), "a Mac without touch is not an iPad");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
