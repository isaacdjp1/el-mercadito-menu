import { requireStaff } from "@/lib/server/auth";
import { uploadImage } from "@/lib/server/admin";
import { handle, HttpError } from "@/lib/server/http";

export async function POST(req: Request) {
  return handle(async () => {
    await requireStaff(["ADMIN"]);
    const file = (await req.formData()).get("file");
    if (!(file instanceof File)) throw new HttpError(400, "No file");
    return { url: await uploadImage(file) };
  });
}
