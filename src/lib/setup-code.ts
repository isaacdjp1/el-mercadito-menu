import { createHash, randomBytes } from "node:crypto";

/**
 * One-time setup code for the first-time Boss registration.
 *
 * 16 characters from an unambiguous alphabet (no 0/O, 1/I/L), grouped
 * XXXX-XXXX-XXXX-XXXX: 80 bits of randomness, easy to read off a screen.
 * Only the SHA-256 of the normalized code is stored.
 * Shared by the server and the `npm run setup:code` script (no "server-only").
 */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // 31 symbols
const LENGTH = 16;

export function generateSetupCode(): string {
  const out: string[] = [];
  while (out.length < LENGTH) {
    for (const b of randomBytes(32)) {
      // Rejection sampling keeps every symbol equally likely.
      if (b < 248 && out.length < LENGTH) out.push(ALPHABET[b % 31]);
    }
  }
  return out.join("").replace(/(.{4})(?=.)/g, "$1-");
}

/** Upper-cases and drops spaces/dashes, so "abcd efgh-…" and "ABCD-EFGH-…" match. */
export function normalizeSetupCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, "");
}

export function isWellFormedSetupCode(code: string): boolean {
  const n = normalizeSetupCode(code);
  return n.length === LENGTH && [...n].every((c) => ALPHABET.includes(c));
}

export function hashSetupCode(code: string): string {
  return createHash("sha256").update(`el-mercadito-setup:${normalizeSetupCode(code)}`).digest("hex");
}

/** How long a newly generated code stays valid. */
export const SETUP_CODE_TTL_DAYS = 14;
