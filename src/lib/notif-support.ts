// Which notification experience a browser can offer. Pure, so every browser
// case is unit-tested (tests/unit/notif-support.mjs).

export type NotifSupport = "supported" | "denied" | "ios-install" | "ios-old" | "unsupported";

export interface BrowserFacts {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  /** display-mode: standalone, or navigator.standalone on iOS */
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  permission: NotificationPermission | null;
}

/** iPhone / iPad (iPadOS asks for desktop sites and reports itself as a Mac with touch). */
export const isAppleMobile = (f: Pick<BrowserFacts, "userAgent" | "platform" | "maxTouchPoints">) =>
  /iPhone|iPad|iPod/.test(f.userAgent) || (f.platform === "MacIntel" && f.maxTouchPoints > 1);

export function notifSupport(f: BrowserFacts): NotifSupport {
  const push = f.hasServiceWorker && f.hasPushManager && f.hasNotification;
  if (!push) {
    // iOS / iPadOS 16.4+ only offers web push to apps opened from the Home Screen.
    if (isAppleMobile(f)) return f.standalone ? "ios-old" : "ios-install";
    return "unsupported";
  }
  return f.permission === "denied" ? "denied" : "supported";
}

export function browserFacts(): BrowserFacts {
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    standalone: window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    hasServiceWorker: "serviceWorker" in navigator,
    hasPushManager: "PushManager" in window,
    hasNotification: "Notification" in window,
    permission: "Notification" in window ? Notification.permission : null,
  };
}
