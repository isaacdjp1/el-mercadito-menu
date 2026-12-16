// One-time setup code: format, normalization, hashing.  tsx tests/unit/setup-code.mjs
import { generateSetupCode, hashSetupCode, isWellFormedSetupCode, normalizeSetupCode } from "../../src/lib/setup-code.ts";
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x ?? ""); } };

const codes = Array.from({ length: 2000 }, generateSetupCode);
ok(codes.every((c) => /^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/.test(c)), "format XXXX-XXXX-XXXX-XXXX from an unambiguous alphabet", codes[0]);
ok(!codes.some((c) => /[01OIL]/.test(c)), "never 0, 1, O, I or L");
ok(new Set(codes).size === codes.length, "2000 codes, no repeats");
const counts = {};
for (const c of codes) for (const ch of normalizeSetupCode(c)) counts[ch] = (counts[ch] ?? 0) + 1;
const vals = Object.values(counts);
ok(Object.keys(counts).length === 31 && Math.max(...vals) / Math.min(...vals) < 1.5, "all 31 symbols used about evenly (no modulo bias)", counts);
const c = codes[0];
ok(isWellFormedSetupCode(c) && isWellFormedSetupCode(c.toLowerCase().replace(/-/g, " ")), "accepted with lower case and spaces");
ok(hashSetupCode(c) === hashSetupCode(` ${c.toLowerCase().replace(/-/g, "")} `), "same hash however it is typed");
ok(hashSetupCode(c) !== hashSetupCode(codes[1]) && /^[0-9a-f]{64}$/.test(hashSetupCode(c)), "SHA-256 hex, distinct per code");
ok(!hashSetupCode(c).includes(normalizeSetupCode(c)), "hash doesn't contain the code");
ok(!isWellFormedSetupCode("ABCD-EFGH-JKMN") && !isWellFormedSetupCode("ABCD-EFGH-JKMN-PQR0") && !isWellFormedSetupCode(""), "short, ambiguous or empty codes rejected");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
