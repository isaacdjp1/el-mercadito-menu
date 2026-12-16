import { z } from "zod";
import { requireStaff } from "@/lib/server/auth";
import { getSettings, saveSettings } from "@/lib/server/settings";
import { handle } from "@/lib/server/http";

export async function GET() {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    return getSettings();
  });
}

/** Changes apply to new orders only; placed orders keep their tax snapshot. */
export async function PATCH(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["ADMIN"]);
    const body = z
      .object({
        tax_rate_bps: z.number().int().min(0).max(5000).optional(),
        tax_label: z.string().trim().min(1).max(20).optional(),
        promo_popup: z
          .object({ mode: z.enum(["every_visit", "once_per_session", "off"]), sequence: z.boolean() })
          .strict()
          .optional(),
        default_prep_minutes: z.number().int().min(5).max(240).multipleOf(5).optional(),
      })
      .strict()
      .parse(await req.json());
    return saveSettings(body, staff.id);
  });
}
