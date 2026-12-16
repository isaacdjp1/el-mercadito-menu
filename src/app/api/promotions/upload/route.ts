import { requireStaff } from "@/lib/server/auth";
import { uploadFlyer } from "@/lib/server/promotions";
import { handle, HttpError } from "@/lib/server/http";

/** Flyer upload (JPG/PNG/WebP, validated from the bytes; 1080 × 1920 recommended). */
export async function POST(req: Request) {
  return handle(async () => {
    const staff = await requireStaff(["KITCHEN", "BARISTA"]);
    const file = (await req.formData()).get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No file");
    return uploadFlyer(staff, file);
  });
}
