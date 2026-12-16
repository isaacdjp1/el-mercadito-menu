import "server-only";
import { randomUUID } from "node:crypto";
import { inspectImage, type ImageInfo } from "@/lib/image";
import { supabaseAdmin } from "./db/supabase";
import { isDemoMode } from "./env";
import { HttpError } from "./http";

/**
 * Validates an uploaded image from its own bytes (JPEG, PNG or WebP; the
 * browser's name and MIME type are not trusted) and stores it under a random
 * server-chosen name: Supabase Storage in production, public/uploads in demo.
 */
export async function storeImage(
  file: File,
  opts: { bucket: "product-images" | "promotion-flyers"; maxBytes: number },
): Promise<{ url: string; info: ImageInfo }> {
  if (!file.size) throw new HttpError(400, "The file is empty", "IMAGE_EMPTY");
  if (file.size > opts.maxBytes)
    throw new HttpError(400, `Images must be under ${Math.round(opts.maxBytes / 1024 / 1024)} MB`, "IMAGE_TOO_LARGE");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = inspectImage(bytes);
  if (!info) throw new HttpError(400, "Please upload a JPG, PNG or WebP image", "IMAGE_TYPE");
  if (info.width > 8000 || info.height > 8000) throw new HttpError(400, "The image is too large (max 8000 px)", "IMAGE_DIMENSIONS");
  const name = `${randomUUID()}.${info.ext}`;
  if (isDemoMode()) {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const sub = opts.bucket === "promotion-flyers" ? "promotions" : "";
    const dir = path.join(process.cwd(), "public", "uploads", sub);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), bytes);
    return { url: `/uploads/${sub ? `${sub}/` : ""}${name}`, info };
  }
  const sb = supabaseAdmin();
  const { error } = await sb.storage.from(opts.bucket).upload(name, bytes, { contentType: info.type, upsert: false });
  if (error) throw new HttpError(500, "Could not store the image");
  return { url: sb.storage.from(opts.bucket).getPublicUrl(name).data.publicUrl, info };
}
