/**
 * Minimal MP3 inspector used to validate the Boss's custom notification sound
 * on the server: it never trusts the browser's MIME type or file name.
 * Walks every MPEG audio frame (handles CBR and VBR), skipping ID3v2 tags at
 * the start and ID3v1 / APE tags at the end. Pure, no dependencies.
 */

export const MAX_SOUND_BYTES = 3 * 1024 * 1024;
export const MAX_SOUND_SECONDS = 5;

const BITRATES: Record<string, number[]> = {
  "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  "2-3": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES: Record<number, number[]> = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 25: [11025, 12000, 8000] };

interface Frame {
  length: number;
  samples: number;
  sampleRate: number;
}

function parseHeader(b: Uint8Array, i: number): Frame | null {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const vBits = (b[i + 1] >> 3) & 3; // 0 = 2.5, 2 = 2, 3 = 1
  const lBits = (b[i + 1] >> 1) & 3; // 1 = III, 2 = II, 3 = I
  if (vBits === 1 || lBits === 0) return null;
  const version = vBits === 3 ? 1 : vBits === 2 ? 2 : 25;
  const layer = 4 - lBits;
  const brIdx = b[i + 2] >> 4;
  const srIdx = (b[i + 2] >> 2) & 3;
  if (brIdx === 0 || brIdx === 15 || srIdx === 3) return null; // free-format / bad
  const pad = (b[i + 2] >> 1) & 1;
  const bitrate = BITRATES[`${version === 1 ? 1 : 2}-${layer}`][brIdx] * 1000;
  const sampleRate = RATES[version][srIdx];
  let length: number;
  let samples: number;
  if (layer === 1) {
    length = (Math.floor((12 * bitrate) / sampleRate) + pad) * 4;
    samples = 384;
  } else if (layer === 2 || version === 1) {
    length = Math.floor((144 * bitrate) / sampleRate) + pad;
    samples = 1152;
  } else {
    length = Math.floor((72 * bitrate) / sampleRate) + pad;
    samples = 576;
  }
  return length >= 4 ? { length, samples, sampleRate } : null;
}

export type Mp3Check =
  | { ok: true; durationSec: number; frames: number }
  | { ok: false; code: "EMPTY" | "TOO_LARGE" | "NOT_MP3" | "TOO_LONG"; durationSec?: number };

export function inspectMp3(bytes: Uint8Array): Mp3Check {
  if (!bytes.length) return { ok: false, code: "EMPTY" };
  if (bytes.length > MAX_SOUND_BYTES) return { ok: false, code: "TOO_LARGE" };
  let i = 0;
  // ID3v2 tag(s) at the start: "ID3", version, flags, 4-byte syncsafe size
  while (i + 10 <= bytes.length && bytes[i] === 0x49 && bytes[i + 1] === 0x44 && bytes[i + 2] === 0x33) {
    const size = ((bytes[i + 6] & 0x7f) << 21) | ((bytes[i + 7] & 0x7f) << 14) | ((bytes[i + 8] & 0x7f) << 7) | (bytes[i + 9] & 0x7f);
    i += 10 + size + (bytes[i + 5] & 0x10 ? 10 : 0);
  }
  let end = bytes.length;
  if (end - 128 >= i && bytes[end - 128] === 0x54 && bytes[end - 127] === 0x41 && bytes[end - 126] === 0x47) end -= 128; // ID3v1 "TAG"

  // Find the first frame that is followed by another valid frame (or ends the file).
  const limit = Math.min(end, i + 64 * 1024);
  let start = -1;
  for (let j = i; j < limit; j++) {
    const f = parseHeader(bytes, j);
    if (f && (j + f.length >= end || parseHeader(bytes, j + f.length))) {
      start = j;
      break;
    }
  }
  if (start < 0) return { ok: false, code: "NOT_MP3" };

  let seconds = 0;
  let frames = 0;
  let j = start;
  while (j < end) {
    const f = parseHeader(bytes, j);
    if (!f) break; // trailing tag (APE, Lyrics3) or junk: stop counting
    if (j + f.length > end) {
      // last partial frame still plays partially; count proportionally
      seconds += (f.samples / f.sampleRate) * ((end - j) / f.length);
      frames++;
      break;
    }
    seconds += f.samples / f.sampleRate;
    frames++;
    j += f.length;
  }
  // Audio must make up most of the file: rejects other formats with a stray sync word.
  const audioBytes = j - start;
  if (frames < 2 || audioBytes < (end - i) * 0.5) return { ok: false, code: "NOT_MP3" };
  // Up to one frame of tolerance for encoder padding (≈26 ms at 44.1 kHz).
  if (seconds > MAX_SOUND_SECONDS + 0.03) return { ok: false, code: "TOO_LONG", durationSec: seconds };
  return { ok: true, durationSec: seconds, frames };
}
