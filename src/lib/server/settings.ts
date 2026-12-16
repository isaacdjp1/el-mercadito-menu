import "server-only";
import { TAX_RATE_BPS } from "@/lib/config";
import type { PromoPopupSettings } from "@/lib/types";
import { db } from "./db";

export interface Settings {
  tax_rate_bps: number;
  tax_label: string;
  promo_popup: PromoPopupSettings;
  /** Default estimated preparation time for a newly accepted order (5-minute steps). */
  default_prep_minutes: number;
}

import { validPrepMinutes } from "@/lib/eta";
export { PREP_MIN, PREP_MAX, PREP_STEP, validPrepMinutes } from "@/lib/eta";

const POPUP_MODES = ["every_visit", "once_per_session", "off"] as const;

/**
 * Editable business settings (Admin → Settings). The database value wins;
 * the TAX_RATE_BPS env var is only the fallback before anything is saved.
 */
export async function getSettings(): Promise<Settings> {
  const rows = await db().select("app_settings", {});
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const bps = Number(map.get("tax_rate_bps"));
  return {
    tax_rate_bps: Number.isInteger(bps) && bps >= 0 && bps <= 5000 ? bps : TAX_RATE_BPS,
    tax_label: typeof map.get("tax_label") === "string" ? (map.get("tax_label") as string) : "HST",
    promo_popup: popupOf(map.get("promo_popup")),
    default_prep_minutes: validPrepMinutes(Number(map.get("default_prep_minutes"))) ? Number(map.get("default_prep_minutes")) : 15,
  };
}

function popupOf(v: unknown): PromoPopupSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const mode = POPUP_MODES.includes(o.mode as never) ? (o.mode as PromoPopupSettings["mode"]) : "once_per_session";
  return { mode, sequence: o.sequence === true };
}

export async function saveSettings(patch: Partial<Settings>, employeeId: string) {
  const d = db();
  const now = new Date().toISOString();
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const updated = await d.update("app_settings", { key }, { value, updated_at: now, updated_by: employeeId });
    if (!updated.length) await d.insert("app_settings", { key, value, updated_at: now, updated_by: employeeId });
  }
  return getSettings();
}
