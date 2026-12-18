// Kitchen ticket formatting (ESC/POS + text) of the Windows print agent.
import { COLUMNS, encode, layout, renderEscPos, renderText, wrap } from "../../public/print-agent/el-mercadito-print-agent.mjs";
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };

const payload = {
  version: 1, kind: "ORIGINAL", restaurant: "EL MERCADITO", order_number: 107, table: "Table 4", order_type: "TAKEAWAY",
  received_local: "12:45 PM", printed_for: "KITCHEN", order_notes: "Peanut allergy — please no nuts at all, the customer was very clear about it",
  items: [
    { station: "KITCHEN", quantity: 2, name: "The Canuck", choices: [{ label: "Eggs", value: "Over Easy" }, { label: "Protein", value: "Bacon" }, { label: "Bread", value: "Multigrain" }], extras: ["2× Avocado"], notes: "Well done" },
    { station: "BARISTA", quantity: 1, name: "Latte", choices: [{ label: "Milk", value: "Oat" }], extras: [], notes: null },
    { station: "KITCHEN", quantity: 1, name: "Huevos rancheros con frijoles refritos y aguacate extra grande", choices: [], extras: [], notes: null },
  ],
};

for (const width of [58, 80]) {
  const text = renderText(payload, { width });
  const lines = text.split("\n");
  ok(lines.every((l) => l.length <= COLUMNS[width]), `${width} mm: no line wider than ${COLUMNS[width]} characters`, lines.filter((l) => l.length > COLUMNS[width]));
  ok(text.includes("ORDER #107") && text.includes("TABLE 4") && text.includes("TAKEAWAY") && text.includes("Received: 12:45 PM"), `${width} mm: order number, table, order type and time`);
  ok(text.includes("2 x THE CANUCK") && text.includes("Eggs: Over Easy") && text.includes("Protein: Bacon") && text.includes("Bread: Multigrain") && text.includes("+ 2x Avocado") && text.includes("NOTE: Well done"), `${width} mm: quantity, every choice, extras and item note`);
  ok(text.includes("SPECIAL INSTRUCTIONS") && text.includes("Peanut allergy"), `${width} mm: special instructions`);
  ok(!/LATTE|Oat/i.test(text), `${width} mm: a Barista item in the payload is never printed`);
  ok(!/\$|\bCAD\b|\btotal\b|\bpaid\b|\bcard\b|\bcash\b|HST/i.test(text), `${width} mm: no prices or payment information`);
  const { lines: styled } = layout(payload, { width });
  ok(styled.filter((l) => l.double).every((l) => l.text.length <= Math.floor(COLUMNS[width] / 2)), `${width} mm: double-size lines fit (half width)`);
}
const reprint = renderText({ ...payload, kind: "REPRINT", reprinted_local: "1:10 PM" }, { width: 80 });
ok(reprint.includes("*** REPRINT ***") && reprint.includes("Reprinted: 1:10 PM"), "reprints are clearly marked");
ok(!renderText(payload, { width: 80 }).includes("REPRINT"), "an original is not marked as a reprint");
const es = renderText({ ...payload, table: "BAR", order_type: "DINE_IN" }, { width: 80, language: "es" });
ok(es.includes("PEDIDO #107") && es.includes("BAR") && es.includes("PARA AQUI") && es.includes("TICKET DE COCINA") && es.includes("INSTRUCCIONES ESPECIALES"), "Spanish ticket, BAR, Para Aquí");

const bytes = renderEscPos({ ...payload, order_notes: "Sin piñones, ¿vale?" }, { width: 80, encoding: "PC850" });
ok(bytes[0] === 0x1b && bytes[1] === 0x40 && bytes.includes(Buffer.from([0x1b, 0x74, 0x02])), "ESC/POS: initialise + code page PC850");
ok(bytes.includes(Buffer.from([0xa4])) && bytes.includes(Buffer.from([0xa8])), "PC850: ñ and ¿ use the printer's own characters");
ok(bytes.subarray(-4).equals(Buffer.from([0x1d, 0x56, 0x42, 0x03])), "ends with feed + partial cut");
ok(bytes.includes(Buffer.from([0x1d, 0x21, 0x11])), "order number in double size");
const ascii = renderEscPos({ ...payload, order_notes: "Sin piñones" }, { width: 58, encoding: "ASCII" });
ok(!ascii.includes(Buffer.from([0x1b, 0x74, 0x02])) && ascii.includes(Buffer.from("Sin pinones")), "ASCII mode: no code page, accents simplified");
ok(encode("Café × 2 — ok", "PC850").equals(Buffer.from([0x43, 0x61, 0x66, 0x82, 0x20, 0x78, 0x20, 0x32, 0x20, 0x2d, 0x20, 0x6f, 0x6b])), "× and — become printable look-alikes");
ok(wrap("a".repeat(70), 32).every((l) => l.length <= 32) && wrap("one two three", 32, 3)[0] === "   one two three", "wrap: long words split, indent applied");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
