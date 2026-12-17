// One CAD price format on every screen: "$0.50 CAD" (EN) and "$0,50 CAD" (ES).
import { formatCents } from "../../src/lib/config.ts";
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };
const NB = " ";

console.log("■ formatCents");
ok(formatCents(50, "en") === `$0.50${NB}CAD`, "EN add-on: $0.50 CAD", formatCents(50, "en"));
ok(formatCents(50, "es") === `$0,50${NB}CAD`, "ES add-on: $0,50 CAD", formatCents(50, "es"));
ok(formatCents(50) === formatCents(50, "en"), "English is the default");
ok(formatCents(0, "en") === `$0.00${NB}CAD`, "zero: $0.00 CAD");
ok(formatCents(424, "en") === `$4.24${NB}CAD` && formatCents(424, "es") === `$4,24${NB}CAD`, "$4.24 / $4,24");
ok(formatCents(1200, "es") === `$12,00${NB}CAD`, "two decimals always: $12,00 CAD");
ok(formatCents(123456, "en") === `$1,234.56${NB}CAD`, "EN thousands: $1,234.56 CAD", formatCents(123456, "en"));
ok(formatCents(123456, "es") === `$1.234,56${NB}CAD`, "ES thousands: $1.234,56 CAD", formatCents(123456, "es"));
ok(formatCents(123456789, "en") === `$1,234,567.89${NB}CAD`, "millions grouped");
ok(formatCents(-650, "en") === `-$6.50${NB}CAD`, "negative (refunds): -$6.50 CAD", formatCents(-650, "en"));
ok(formatCents(-0, "en") === `$0.00${NB}CAD`, "negative zero shows no minus sign");
ok(formatCents(5, "es") === `$0,05${NB}CAD`, "single cents padded: $0,05");
ok(!/\s/.test(formatCents(99999, "es").replace(NB, "")), "only the non-breaking space before CAD — a price never wraps");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
