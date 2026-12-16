import { requireStaff } from "@/lib/server/auth";
import { uploadImage } from "@/lib/server/admin";
import { handle, HttpError } from "@/lib/server/http";

/** Product photo upload for station staff allowed to manage products. */
export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    if (!staff.can_manage_products) throw new HttpError(403, "The Boss hasn't allowed you to add products", "PRODUCTS_FORBIDDEN");
    const file = (await req.formData()).get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No file");
    return { url: await uploadImage(file) };
  });
}
