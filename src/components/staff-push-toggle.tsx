"use client";
// "Notifications on this device" for Barista / Kitchen. Real Web Push: the
// server sends new tickets, cancellations and tickets handed to you, also when
// the board is closed or the phone is locked — where the browser supports it.
import { useEffect, useState } from "react";
import { api } from "@/lib/client/hooks";
import { useStaffLang } from "@/lib/client/use-lang";
import { browserFacts, notifSupport, type NotifSupport } from "@/lib/notif-support";

function keyBytes(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

type State = "checking" | "off" | "on" | "busy" | NotifSupport;

export function StaffPushToggle() {
  const { lang, s } = useStaffLang();
  const P = s.staffPush;
  const [state, setState] = useState<State>("checking");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const sup = notifSupport(browserFacts());
      if (sup !== "supported") return live && setState(sup);
      try {
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = await reg?.pushManager.getSubscription();
        if (!sub) return live && setState("off");
        const r = await api<{ subscribed: boolean }>(`/api/me/push?endpoint=${encodeURIComponent(sub.endpoint)}`);
        if (live) setState(r.subscribed && Notification.permission === "granted" ? "on" : "off");
      } catch {
        if (live) setState("off");
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const enable = async () => {
    setMsg(null);
    setState("busy");
    try {
      const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "denied" : "off");
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const { publicKey } = await api<{ publicKey: string }>("/api/push/key");
      const appKey = keyBytes(publicKey);
      let sub = await reg.pushManager.getSubscription();
      const current = sub?.options.applicationServerKey;
      if (sub && current && btoa(String.fromCharCode(...new Uint8Array(current))) !== btoa(String.fromCharCode(...appKey))) {
        await sub.unsubscribe();
        sub = null;
      }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
      const j = sub.toJSON();
      const r = await api<{ delivered: number }>("/api/me/push", { method: "POST", json: { endpoint: j.endpoint, keys: j.keys, lang } });
      setState("on");
      // "Accepted by the push service" is all the server can know; arrival is the device's.
      setMsg(r.delivered > 0 ? P.sentTest : P.notSent);
    } catch (e) {
      setState("off");
      setMsg((e as Error).message);
    }
  };

  const disable = async () => {
    setState("busy");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) await api("/api/me/push", { method: "DELETE", json: { endpoint: sub.endpoint } });
      setMsg(null);
    } catch {}
    setState("off");
  };

  return (
    <div className="rounded-2xl border border-line p-4" data-testid="staff-push" data-state={state}>
      <p className="font-semibold">📲 {P.title}</p>
      <p className="mt-0.5 text-xs text-ink-3">{P.hint}</p>
      {state === "on" || state === "off" || state === "busy" || state === "checking" ? (
        <button
          className={`mt-3 min-h-11 w-full rounded-full px-4 text-sm font-semibold ${state === "on" ? "bg-paper text-ink-2 ring-1 ring-line" : "bg-ink text-snow"}`}
          disabled={state === "busy" || state === "checking"}
          onClick={state === "on" ? disable : enable}
          data-testid="staff-push-button"
        >
          {state === "on" ? P.turnOff : state === "busy" || state === "checking" ? "…" : P.turnOn}
        </button>
      ) : (
        <p className="mt-3 rounded-xl bg-paper p-3 text-sm text-ink-2">
          {state === "ios-install" ? P.iosInstall : state === "ios-old" ? P.iosOld : state === "denied" ? P.denied : P.unsupported}
        </p>
      )}
      {state === "on" && <p className="mt-2 text-xs font-semibold text-leaf">✓ {P.on}</p>}
      {msg && <p className="mt-2 text-xs text-ink-3">{msg}</p>}
      <p className="mt-2 text-[11px] text-ink-4">{P.soundNote}</p>
    </div>
  );
}
