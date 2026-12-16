import { requireStaff } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { handle } from "@/lib/server/http";

/** Products that may go into a promotion: all for the Boss, own station for staff. */
export async function GET() {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const d = db();
    const station = staff.role === "KITCHEN" ? "KITCHEN" : staff.role === "BARISTA" ? "BARISTA" : null;
    const [products, links, groups] = await Promise.all([
      d.select("products", station ? { archived_at: null, station } : { archived_at: null }, { order: [{ col: "name_en" }] }),
      d.select("product_modifier_groups", {}, { order: [{ col: "sort" }] }),
      d.select("modifier_groups", {}),
    ]);
    return {
      products: products.map((p) => ({
        id: p.id,
        name_en: p.name_en,
        name_es: p.name_es,
        price_cents: p.price_cents,
        station: p.station,
        available: p.available,
        groups: links
          .filter((l) => l.product_id === p.id)
          .map((l) => groups.find((g) => g.id === l.group_id))
          .filter((g) => !!g)
          .map((g) => ({ id: g!.id, name_en: g!.name_en, name_es: g!.name_es, min_select: g!.min_select })),
      })),
    };
  });
}
