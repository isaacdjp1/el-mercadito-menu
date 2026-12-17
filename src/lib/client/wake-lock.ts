"use client";
import { useEffect, useState } from "react";

/**
 * Keeps the customer's screen on while they wait for their order (Screen Wake
 * Lock API). Used ONLY by the order-tracking page, and only while the order is
 * still being prepared.
 *
 * - Requested when tracking starts and the page is visible.
 * - Browsers drop the lock by themselves when the page is hidden (another app,
 *   tab switch, screen locked by the side button); it is requested again when
 *   the page is visible and the order is still active.
 * - Released as soon as the order is ready, completed or cancelled, or the
 *   customer leaves the page, so the phone goes back to its normal screen-off
 *   timer (no wasted battery).
 * - Unsupported or refused (older iOS, Firefox, battery saver): nothing breaks;
 *   the page shows a discreet note that the screen may turn off.
 *
 * Support: Chrome/Edge on Android and desktop (84+), Safari on iPhone and iPad
 * 16.4+ in the browser; Home Screen apps on iOS from 18.4 (earlier versions
 * ignored the lock in installed apps). Firefox 126+.
 */

export type WakeState = "off" | "on" | "unsupported" | "denied";

interface Sentinel {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: "release", cb: () => void): void;
}
export interface WakeEnv {
  wakeLock?: { request(type: "screen"): Promise<Sentinel> };
  isVisible(): boolean;
  onVisibility(cb: () => void): () => void;
  /** A tap: some browsers only grant the lock after the person interacts. */
  onTap(cb: () => void): () => void;
}

export class WakeLockController {
  private sentinel: Sentinel | null = null;
  private wanted = false;
  private pending: Promise<void> | null = null;
  private offVis: (() => void) | null = null;
  private offTap: (() => void) | null = null;
  state: WakeState = "off";

  constructor(
    private env: WakeEnv,
    private onChange: (s: WakeState) => void = () => {},
  ) {
    if (!env.wakeLock) this.set("unsupported");
  }

  private set(s: WakeState) {
    if (s === this.state) return;
    this.state = s;
    this.onChange(s);
  }

  /** Start (true) or stop (false) keeping the screen on. Safe to call repeatedly. */
  setActive(active: boolean) {
    if (active === this.wanted) return;
    this.wanted = active;
    if (!this.env.wakeLock) return;
    if (active) {
      this.offVis = this.env.onVisibility(() => {
        if (this.env.isVisible()) void this.acquire();
      });
      void this.acquire();
    } else {
      this.offVis?.();
      this.offTap?.();
      this.offVis = this.offTap = null;
      void this.release();
    }
  }

  private async acquire() {
    if (!this.wanted || !this.env.wakeLock || !this.env.isVisible()) return;
    if (this.sentinel && !this.sentinel.released) return;
    if (this.pending) return this.pending;
    this.pending = (async () => {
      try {
        const s = await this.env.wakeLock!.request("screen");
        if (!this.wanted) {
          // The order finished (or the customer left) while the request was pending.
          await s.release().catch(() => {});
          return;
        }
        this.sentinel = s;
        this.offTap?.();
        this.offTap = null;
        s.addEventListener("release", () => {
          if (this.sentinel === s) this.sentinel = null;
          // Hidden page: the browser let go; it is requested again on return.
          if (this.wanted) this.set("off");
        });
        this.set("on");
      } catch {
        this.set("denied");
        // Try once more on the next tap (e.g. Safari wants an interaction first).
        if (this.wanted && !this.offTap) {
          this.offTap = this.env.onTap(() => {
            this.offTap?.();
            this.offTap = null;
            void this.acquire();
          });
        }
      } finally {
        this.pending = null;
      }
    })();
    return this.pending;
  }

  private async release() {
    const s = this.sentinel;
    this.sentinel = null;
    if (this.state === "on" || this.state === "denied") this.set("off");
    if (s && !s.released) await s.release().catch(() => {});
  }

  dispose() {
    this.setActive(false);
  }
}

function browserEnv(): WakeEnv {
  const nav = navigator as Navigator & { wakeLock?: WakeEnv["wakeLock"] };
  return {
    wakeLock: nav.wakeLock && typeof nav.wakeLock.request === "function" ? nav.wakeLock : undefined,
    isVisible: () => document.visibilityState === "visible",
    onVisibility: (cb) => {
      document.addEventListener("visibilitychange", cb);
      return () => document.removeEventListener("visibilitychange", cb);
    },
    onTap: (cb) => {
      window.addEventListener("pointerdown", cb, { once: true });
      return () => window.removeEventListener("pointerdown", cb);
    },
  };
}

/** Keeps the screen on while `active` is true; returns the current state for the UI. */
export function useScreenWakeLock(active: boolean): WakeState {
  const [state, setState] = useState<WakeState>("off");
  const [ctrl, setCtrl] = useState<WakeLockController | null>(null);
  useEffect(() => {
    const c = new WakeLockController(browserEnv(), setState);
    // The controller exists only in the browser; its first state may already be "unsupported".
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCtrl(c);
    setState(c.state);
    return () => c.dispose();
  }, []);
  useEffect(() => {
    ctrl?.setActive(active);
  }, [ctrl, active]);
  return state;
}
