// Screen Wake Lock controller (order-tracking page) with a fake browser.
import { WakeLockController } from "../../src/lib/client/wake-lock.ts";

let passed = 0, failed = 0;
const ok = (c, m, x) => { console.log(c ? "  ✓" : "  ✗", m, c ? "" : JSON.stringify(x ?? "")); if (c) passed++; else failed++; };
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeBrowser({ supported = true, deny = 0 } = {}) {
  const b = { visible: true, requests: 0, held: null, vis: new Set(), taps: new Set(), denyLeft: deny };
  b.env = {
    wakeLock: supported
      ? {
          async request(type) {
            b.requests++;
            if (type !== "screen") throw new Error("type");
            if (b.denyLeft > 0) { b.denyLeft--; throw new DOMException("denied", "NotAllowedError"); }
            const listeners = [];
            const s = {
              released: false,
              async release() { if (s.released) return; s.released = true; if (b.held === s) b.held = null; listeners.forEach((f) => f()); },
              addEventListener(_t, f) { listeners.push(f); },
            };
            b.held = s;
            return s;
          },
        }
      : undefined,
    isVisible: () => b.visible,
    onVisibility: (cb) => { b.vis.add(cb); return () => b.vis.delete(cb); },
    onTap: (cb) => { b.taps.add(cb); return () => b.taps.delete(cb); },
  };
  b.hide = async () => { b.visible = false; await b.held?.release(); b.vis.forEach((f) => f()); await tick(); }; // browsers drop the lock when hidden
  b.show = async () => { b.visible = true; b.vis.forEach((f) => f()); await tick(); };
  b.tap = async () => { [...b.taps].forEach((f) => f()); await tick(); };
  return b;
}

console.log("■ Acquire while waiting, release when the order is done");
let b = fakeBrowser();
let states = [];
let c = new WakeLockController(b.env, (s) => states.push(s));
ok(c.state === "off" && b.requests === 0, "nothing requested until an order is being tracked");
c.setActive(true); await tick();
ok(c.state === "on" && b.held && b.requests === 1, "order in progress → screen kept on", c.state);
c.setActive(true); await tick();
ok(b.requests === 1, "repeated renders don't request again");
c.setActive(false); await tick();
ok(c.state === "off" && b.held === null, "order Ready / Completed → lock released", c.state);
ok(b.vis.size === 0 && b.taps.size === 0, "no listeners left behind");

console.log("■ Background and return");
b = fakeBrowser(); c = new WakeLockController(b.env);
c.setActive(true); await tick();
await b.hide();
ok(c.state === "off" && b.held === null, "page hidden → the browser released it", c.state);
await b.show();
ok(c.state === "on" && b.requests === 2, "visible again and still waiting → requested again", c.state);
c.setActive(false); await tick();
await b.hide(); await b.show();
ok(b.requests === 2 && b.held === null, "after the order is done, coming back does NOT request again");

console.log("■ Leaving the page");
b = fakeBrowser(); c = new WakeLockController(b.env);
c.setActive(true); await tick();
c.dispose(); await tick();
ok(b.held === null && b.vis.size === 0, "leaving the tracking screen releases it and removes listeners");

console.log("■ Hidden at the start");
b = fakeBrowser(); b.visible = false; c = new WakeLockController(b.env);
c.setActive(true); await tick();
ok(b.requests === 0, "not requested while the page is hidden");
await b.show();
ok(c.state === "on", "requested once the page is visible");
c.dispose();

console.log("■ Finished while the request was pending");
b = fakeBrowser(); c = new WakeLockController(b.env);
c.setActive(true); c.setActive(false); await tick(); await tick();
ok(b.held === null && c.state === "off", "a late grant is released at once", c.state);

console.log("■ Unsupported or refused");
b = fakeBrowser({ supported: false }); states = [];
c = new WakeLockController(b.env, (s) => states.push(s));
c.setActive(true); await tick();
ok(c.state === "unsupported" && b.requests === 0, "no Wake Lock API → 'unsupported' (the page shows the discreet note)", c.state);
b = fakeBrowser({ deny: 1 }); c = new WakeLockController(b.env);
c.setActive(true); await tick();
ok(c.state === "denied" && b.taps.size === 1, "refused → 'denied', retried on the next tap", c.state);
await b.tap();
ok(c.state === "on" && b.taps.size === 0, "granted after the tap", c.state);
c.setActive(false); await tick();
b = fakeBrowser({ deny: 5 }); c = new WakeLockController(b.env);
c.setActive(true); await tick();
c.setActive(false); await tick();
ok(c.state === "off" && b.taps.size === 0, "order done while refused → note hidden, no tap retry left", c.state);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
