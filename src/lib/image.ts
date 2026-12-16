// Image validation from the file's own bytes (the name and MIME type sent by
// the browser are not trusted). Supports JPEG, PNG and WebP.

export type ImageInfo = { type: "image/jpeg" | "image/png" | "image/webp"; ext: "jpg" | "png" | "webp"; width: number; height: number };

export function inspectImage(b: Uint8Array): ImageInfo | null {
  if (b.length < 24) return null;
  // PNG: signature + IHDR
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    if (String.fromCharCode(b[12], b[13], b[14], b[15]) !== "IHDR") return null;
    const w = ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0;
    const h = ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0;
    return w && h ? { type: "image/png", ext: "png", width: w, height: h } : null;
  }
  // JPEG: SOI then walk segments to a SOFn marker
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
        i += 2;
        continue;
      }
      const len = (b[i + 2] << 8) | b[i + 3];
      if (len < 2) return null;
      const sof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
      if (sof) {
        const h = (b[i + 5] << 8) | b[i + 6];
        const w = (b[i + 7] << 8) | b[i + 8];
        return w && h ? { type: "image/jpeg", ext: "jpg", width: w, height: h } : null;
      }
      if (m === 0xd9 || m === 0xda) return null;
      i += 2 + len;
    }
    return null;
  }
  // WebP: RIFF....WEBP + VP8 / VP8L / VP8X
  if (String.fromCharCode(b[0], b[1], b[2], b[3]) === "RIFF" && String.fromCharCode(b[8], b[9], b[10], b[11]) === "WEBP") {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === "VP8X" && b.length >= 30) {
      const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
      const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
      return { type: "image/webp", ext: "webp", width: w, height: h };
    }
    if (chunk === "VP8L" && b.length >= 25 && b[20] === 0x2f) {
      const w = 1 + (b[21] | ((b[22] & 0x3f) << 8));
      const h = 1 + (((b[22] & 0xc0) >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10));
      return { type: "image/webp", ext: "webp", width: w, height: h };
    }
    if (chunk === "VP8 " && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      const w = (b[26] | (b[27] << 8)) & 0x3fff;
      const h = (b[28] | (b[29] << 8)) & 0x3fff;
      return w && h ? { type: "image/webp", ext: "webp", width: w, height: h } : null;
    }
    return null;
  }
  return null;
}

/** True when width:height is within 2% of 9:16. */
export const isNineBySixteen = (w: number, h: number) => h > 0 && Math.abs(w / h - 9 / 16) <= 0.02 * (9 / 16);
