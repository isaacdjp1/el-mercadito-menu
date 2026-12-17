// Counter totals with the optional "No tax (0%)" on cash (integer cents).
import { counterTotals, computeTotals, taxFor, cashRound } from "../../src/lib/pricing.ts";
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };

console.log("■ Example from the brief: $3.75 subtotal, HST 13%");
const sub = 375, tax = taxFor(375, 1300);
ok(tax === 49, "HST on $3.75 is $0.49", tax);
let c = counterTotals(sub, tax, "CASH");
ok(c.taxCents === 49 && c.waivedCents === 0, "cash: tax charged by default");
ok(sub + c.taxCents === 424 && c.roundingCents === 1 && c.totalCents === 425, "cash with tax: $4.24 exact → $4.25 after cash rounding", c);
c = counterTotals(sub, tax, "CASH", { applyTax: true });
ok(c.totalCents === 425, "applyTax: true is the same as the default");
c = counterTotals(sub, tax, "CASH", { applyTax: false });
ok(c.taxCents === 0 && c.waivedCents === 49 && c.roundingCents === 0 && c.totalCents === 375, "cash without tax: HST $0.00, total $3.75, $0.49 recorded as removed", c);

console.log("■ Cash rounding stays the same rule in both cases (nearest 5¢, once)");
for (const s of [100, 101, 102, 103, 104, 377, 378, 999, 1234, 2001]) {
  const t = taxFor(s, 1300);
  const w = counterTotals(s, t, "CASH");
  const n = counterTotals(s, t, "CASH", { applyTax: false });
  ok(w.totalCents === cashRound(s + t) && w.totalCents % 5 === 0 && Math.abs(w.roundingCents) <= 2, `with tax ${s}¢ → ${w.totalCents}¢`);
  ok(n.totalCents === cashRound(s) && n.totalCents % 5 === 0 && Math.abs(n.roundingCents) <= 2 && n.taxCents === 0, `no tax ${s}¢ → ${n.totalCents}¢`);
  ok(w.totalCents === computeTotals(s, 1300, "CASH").totalCents, `with tax matches the existing cash total for ${s}¢`);
}

console.log("■ Card always charges HST");
c = counterTotals(sub, tax, "CARD", { applyTax: false });
ok(c.taxCents === 49 && c.waivedCents === 0 && c.roundingCents === 0 && c.totalCents === 424, "card ignores applyTax:false — exact $4.24", c);
c = counterTotals(sub, tax, "CARD", { tipCents: 100 });
ok(c.totalCents === 524 && c.tipCents === 100, "card with a terminal tip: exact + tip", c);
ok(counterTotals(sub, tax, "CASH", { tipCents: 100 }).tipCents === 0, "cash never carries a tip");
ok(counterTotals(1000, 130, "CARD").totalCents === computeTotals(1000, 1300, "CARD").totalCents, "card total unchanged from the existing calculation");

console.log("■ Order with no tax at all");
c = counterTotals(500, 0, "CASH", { applyTax: false });
ok(c.waivedCents === 0 && c.totalCents === 500, "nothing to remove when the order has no tax");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
