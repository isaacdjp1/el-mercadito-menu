import { requireStaff } from "@/lib/server/auth";
import { getMenu } from "@/lib/server/menu";
import { db } from "@/lib/server/db";
import { handle } from "@/lib/server/http";

export async function GET() {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    const [menu, groups, options] = await Promise.all([
      getMenu({ admin: true }),
      db().select("modifier_groups", {}, { order: [{ col: "sort" }] }),
      db().select("modifier_options", {}, { order: [{ col: "sort" }] }),
    ]);
    return {
      menu,
      groups: groups.map((g) => ({ ...g, options: options.filter((o) => o.group_id === g.id) })),
    };
  });
}
