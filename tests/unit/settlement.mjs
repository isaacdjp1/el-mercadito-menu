// Table summary and multi-order settlement math (integer cents).
import { summarizeTable, previewSettlement, owed } from "../../src/lib/settlement.ts";
import { computeTotals } from "../../src/lib/pricing.ts";
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };
const order = (n, sub, extra = {}) => {
  const tax = Math.round(sub * 0.13);
  return { id: "o" + n, order_number: n, business_date: "2026-12-16", status: "NEW", payment_status: "PENDING", subtotal_cents: sub, tax_cents: tax, total_cents: sub + tax, paid_amount_cents: null, items: [], ...extra };
};
const coffee = (q) => ({ name_en: "Latte", name_es: "Latte", quantity: q, product_id: "latte" });
const huevos = (q) => ({ name_en: "Huevos Rancheros", name_es: "Huevos Rancheros", quantity: q, product_id: "hr" });

console.log("■ Table summary (example from the brief)");
const t1 = [order(101, 1000, { items: [coffee(2)] }), order(102, 2000, { items: [coffee(4)] }), order(103, 3200, { items: [huevos(2)] })];
let s = summarizeTable(t1);
ok(s.orders === 3, "3 separate orders");
ok(s.items.find((i) => i.name_en === "Latte")?.quantity === 6 && s.items.find((i) => i.name_en === "Huevos Rancheros")?.quantity === 2, "6 coffees and 2 Huevos Rancheros");
ok(s.subtotalCents === 6200 && s.taxCents === 130 + 260 + 416 && s.totalCents === 6200 + 806, "subtotal, HST (per order, never re-rounded) and total", s);
ok(s.outstandingCents === s.totalCents && s.paidCents === 0 && s.state === "unpaid", "nothing paid: all outstanding");
t1[0] = { ...t1[0], payment_status: "PAID", paid_amount_cents: 1130 };
s = summarizeTable(t1);
ok(s.state === "partial" && s.paidCents === 1130 && s.outstandingCents === 2260 + 3616, "one paid → partially paid, balance excludes it", s);
ok(owed(t1[0]) === 0 && owed(t1[1]) === 2260, "owed: paid order owes nothing");
const withCancelled = [...t1, order(104, 999, { status: "CANCELLED", items: [coffee(9)] })];
ok(summarizeTable(withCancelled).items.find((i) => i.name_en === "Latte").quantity === 6 && summarizeTable(withCancelled).orders === 3, "cancelled orders count for nothing");
const cancelledLine = [order(105, 500, { items: [coffee(1), { ...huevos(1), status: "CANCELLED" }] })];
ok(!summarizeTable(cancelledLine).items.some((i) => i.name_en === "Huevos Rancheros"), "cancelled lines are left out of the counts");
ok(summarizeTable([{ ...order(1, 100), payment_status: "PAID", paid_amount_cents: 115 }]).state === "paid", "all paid → fully paid");

console.log("■ Settlement of selected orders");
const sel = [order(102, 2000), order(103, 3200)]; // 2260 + 3616 = 5876
let p = previewSettlement(sel, "CARD");
ok(p.totalCents === 5876 && p.roundingCents === 0, "card: exact cents, no rounding", p);
ok(p.allocation.map((a) => a.amountCents).join() === "2260,3616", "card: each order pays its own exact total");
p = previewSettlement(sel, "CASH");
ok(p.exactCents === 5876 && p.totalCents === 5875 && p.roundingCents === -1, "cash: combined amount rounded once to 5¢ (58.76 → 58.75)", p);
ok(p.allocation.reduce((n, a) => n + a.amountCents, 0) === p.totalCents, "allocations add up to the amount received for");
ok(p.allocation.find((a) => a.id === "o103").roundingCents === -1 && p.allocation.find((a) => a.id === "o102").roundingCents === 0, "rounding sits on the highest-numbered order only");
ok(p.taxCents === 260 + 416, "HST is kept on cash (never a tax exemption)");
for (const [subs, exp] of [[[1, 1], 0], [[3, 0], 5], [[7, 1], 10]]) {
  const os = subs.map((x, i) => ({ ...order(200 + i, 0), subtotal_cents: x, tax_cents: 0 }));
  const q = previewSettlement(os, "CASH");
  ok(q.totalCents === exp, `cash rounding ${subs.reduce((a, b) => a + b)}¢ → ${exp}¢`, q);
}
const one = previewSettlement([order(110, 1234)], "CASH");
ok(one.totalCents === computeTotals(1234, 1300, "CASH").totalCents, "a single-order settlement equals the normal cash payment");
const reversed = previewSettlement([order(9, 100), order(3, 100)], "CASH");
ok(reversed.allocation[0].id === "o3", "orders are processed in number order");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
