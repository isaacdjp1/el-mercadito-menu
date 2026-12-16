// Unit tests for promotion pricing and flyer validation.  Run: npx tsx tests/unit/promotions.mjs
import { promoBundlePrice, allocateCents, isPromoLive } from "../../src/lib/promo.ts";
import { inspectImage, isNineBySixteen } from "../../src/lib/image.ts";
import { pngBytes, jpegHeader, webpHeader } from "../fixtures/images.mjs";

let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };
const section = (s) => console.log("\n■ " + s);

section("Bundle price (integer cents)");
ok(promoBundlePrice("PRICE", 1500, 1750) === 1500, "special price: $17.50 bundle sold at $15.00");
ok(promoBundlePrice("PRICE", 2000, 1750) === 1750, "special price never above the regular price");
ok(promoBundlePrice("PERCENT", 15, 1750) === 1487, "15% off $17.50 → $14.87 (the half cent goes to the customer)", promoBundlePrice("PERCENT", 15, 1750));
ok(promoBundlePrice("PERCENT", 150, 1000) === 0, "percent capped at 100");
ok(promoBundlePrice("AMOUNT", 300, 1250) === 950, "$3.00 off $12.50 → $9.50");
ok(promoBundlePrice("AMOUNT", 5000, 1250) === 0, "amount off never goes below $0");
ok(promoBundlePrice("NONE", 999, 1250) === 1250, "featured (no discount) keeps the regular price");
ok(promoBundlePrice("PRICE", 12.7, 2000) === 12, "fractional input truncated to whole cents");
ok(promoBundlePrice("AMOUNT", -100, 1000) === 1000, "negative value treated as zero");

section("Allocation across the bundle's items");
const a = allocateCents(1500, [1250, 500]);
ok(a[0] + a[1] === 1500 && a[0] === 1071 && a[1] === 429, "$15.00 split 1071 + 429 in proportion to $12.50 / $5.00", a);
const b = allocateCents(1000, [1, 1, 1]);
ok(b.reduce((s, x) => s + x, 0) === 1000 && Math.max(...b) - Math.min(...b) === 1, "1000¢ over three equal items: sums exactly, differs by at most 1¢", b);
ok(JSON.stringify(allocateCents(7, [0, 0])) === "[4,3]", "zero weights split evenly");
ok(allocateCents(0, [300, 200]).every((x) => x === 0), "free bundle allocates zero");
for (let i = 0; i < 200; i++) {
  const ws = Array.from({ length: 1 + (i % 5) }, (_, k) => ((i * 37 + k * 101) % 2000) + 1);
  const total = (i * 53) % 5000;
  const r = allocateCents(total, ws);
  if (r.reduce((s, x) => s + x, 0) !== total || r.some((x) => x < 0 || !Number.isInteger(x))) { ok(false, "allocation property", { total, ws, r }); break; }
  if (i === 199) ok(true, "200 random splits: always integers ≥ 0 that add up exactly");
}

section("Live window");
const now = Date.parse("2026-12-15T15:00:00Z");
const P = (o) => ({ active: true, archived_at: null, starts_at: null, ends_at: null, ...o });
ok(isPromoLive(P({}), now), "active, no dates → live");
ok(!isPromoLive(P({ active: false }), now), "unpublished → not live");
ok(!isPromoLive(P({ archived_at: "2026-12-01T00:00:00Z" }), now), "deleted (archived) → not live");
ok(!isPromoLive(P({ starts_at: "2026-12-16T00:00:00Z" }), now), "scheduled for later → not live");
ok(!isPromoLive(P({ ends_at: "2026-12-15T15:00:00Z" }), now), "ends exactly now → not live (end is exclusive)");
ok(isPromoLive(P({ starts_at: "2026-12-15T15:00:00Z", ends_at: "2026-12-15T15:00:01Z" }), now), "starts exactly now → live");

section("Flyer validation from the file's bytes");
const png = inspectImage(pngBytes(1080, 1920));
ok(png?.type === "image/png" && png.width === 1080 && png.height === 1920, "PNG 1080×1920 recognised with its size", png);
const jpg = inspectImage(jpegHeader(1080, 1920));
ok(jpg?.type === "image/jpeg" && jpg.width === 1080 && jpg.height === 1920, "JPEG dimensions read from the SOF marker", jpg);
const webp = inspectImage(webpHeader(1080, 1920));
ok(webp?.type === "image/webp" && webp.width === 1080 && webp.height === 1920, "WebP (VP8X) dimensions", webp);
ok(inspectImage(Buffer.from("GIF89a" + "x".repeat(40))) === null, "GIF rejected");
ok(inspectImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")) === null, "SVG rejected (could carry script)");
ok(inspectImage(Buffer.from("not an image at all, just some text bytes")) === null, "text renamed .png rejected");
ok(inspectImage(Buffer.alloc(10)) === null, "truncated file rejected");
ok(isNineBySixteen(1080, 1920) && isNineBySixteen(720, 1280) && isNineBySixteen(1080, 1900), "9:16 accepted (incl. within 2%)");
ok(!isNineBySixteen(1080, 1080) && !isNineBySixteen(1920, 1080) && !isNineBySixteen(1080, 1350), "square, landscape and 4:5 are not 9:16");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
