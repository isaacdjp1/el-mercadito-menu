// Builds byte-exact MPEG-1 Layer III files for tests (no real audio needed):
// header FF FB 90 64 = MPEG1, Layer III, 128 kbps, 44.1 kHz → 417-byte frames of 1152 samples (≈26.12 ms).
export const FRAME_SEC = 1152 / 44100;
export function mp3Bytes(frames, { id3 = true, id3v1 = false } = {}) {
  const frame = new Uint8Array(417);
  frame.set([0xff, 0xfb, 0x90, 0x64]);
  const parts = [];
  if (id3) {
    const body = new Uint8Array(20); // a tiny ID3v2.3 tag
    parts.push(new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, body.length]), body);
  }
  for (let i = 0; i < frames; i++) parts.push(frame);
  if (id3v1) {
    const tag = new Uint8Array(128);
    tag.set([0x54, 0x41, 0x47]);
    parts.push(tag);
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
/** Frames for a given duration in seconds. */
export const framesFor = (sec) => Math.round(sec / FRAME_SEC);
