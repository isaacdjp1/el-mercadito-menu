// Unit tests for the pure notification diff and MP3 validator.  Run: npx tsx tests/unit/notify-mp3.mjs
import { diffTickets } from "../../src/lib/notify-diff.ts";
import { inspectMp3, MAX_SOUND_BYTES } from "../../src/lib/mp3.ts";
import { mp3Bytes, framesFor } from "../fixtures/mp3.mjs";

let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };
const section = (s) => console.log("\n■ " + s);

const ME = "me", OTHER = "other";
const T = (id, n, status = "NEW", items = ["i1"], assigned = null) => ({ id, order_number: n, status, assigned_employee_id: assigned, items: items.map((x) => (typeof x === "string" ? { id: x, status: "NEW" } : x)) });

section("New-order notifications");
let r = diffTickets({ seen: null, tickets: [T("a", 1)], previousIds: null, me: ME, now: 1000 });
ok(r.events.length === 0, "first load on a device is a silent baseline (no sound for orders already waiting)");
let seen = r.seen;
r = diffTickets({ seen, tickets: [T("a", 1), T("b", 2)], previousIds: ["a"], me: ME, now: 2000 });
ok(r.events.length === 1 && r.events[0].kind === "new" && r.events[0].orderNumber === 2, "a new ticket raises exactly one 'new' event", r.events);
seen = r.seen;
r = diffTickets({ seen, tickets: [T("a", 1), T("b", 2)], previousIds: ["a", "b"], me: ME, now: 3000 });
ok(r.events.length === 0, "the same ticket never rings again on the next refresh");
r = diffTickets({ seen, tickets: [T("a", 1), T("b", 2)], previousIds: null, me: ME, now: 4000 });
ok(r.events.length === 0, "...nor after a page reload (seen list persisted per device)");
r = diffTickets({ seen, tickets: [T("a", 1), T("b", 2), T("c", 3), T("d", 4)], previousIds: ["a", "b"], me: ME, now: 5000 });
ok(r.events.filter((e) => e.kind === "new").length === 2, "two orders arriving together: two alerts (one sound per refresh is played by the board)");
seen = r.seen;
r = diffTickets({ seen, tickets: [T("a", 1), T("b", 2), T("c", 3), T("d", 4), T("e", 5, "ACCEPTED", ["i9"], OTHER)], previousIds: ["a", "b", "c", "d"], me: ME, now: 6000 });
ok(r.events.length === 0, "a ticket first seen already accepted by someone else doesn't ring");
seen = r.seen;

section("Updates vs new orders");
r = diffTickets({ seen, tickets: [T("a", 1, "ACCEPTED", ["i1"], OTHER), T("b", 2), T("c", 3), T("d", 4), T("e", 5, "ACCEPTED", ["i9"], OTHER)], previousIds: ["a", "b", "c", "d", "e"], me: ME, now: 7000 });
ok(r.events.length === 0, "normal progress (a colleague accepts) is not announced");
seen = r.seen;
r = diffTickets({ seen, tickets: [T("a", 1, "ACCEPTED", ["i1", "i2"], OTHER), T("b", 2), T("c", 3), T("d", 4), T("e", 5, "ACCEPTED", ["i9"], OTHER)], previousIds: ["a", "b", "c", "d", "e"], me: ME, now: 8000 });
ok(r.events.length === 1 && r.events[0].kind === "update" && r.events[0].reason === "items", "items added to an existing ticket → 'update', not 'new'", r.events);
seen = r.seen;
r = diffTickets({ seen, tickets: [T("a", 1, "ACCEPTED", ["i1", "i2"], ME), T("b", 2), T("c", 3), T("d", 4), T("e", 5, "ACCEPTED", ["i9"], OTHER)], previousIds: ["a", "b", "c", "d", "e"], me: ME, now: 9000 });
ok(r.events.length === 1 && r.events[0].reason === "assigned", "ticket handed to me by a colleague → 'update'", r.events);
seen = r.seen;
r = diffTickets({ seen, tickets: [T("a", 1, "ACCEPTED", ["i1", { id: "i2", status: "CANCELLED" }], ME), T("b", 2), T("c", 3), T("d", 4), T("e", 5, "ACCEPTED", ["i9"], OTHER)], previousIds: ["a", "b", "c", "d", "e"], me: ME, ownActions: new Set(["a"]), now: 10000 });
ok(r.events.length === 0, "my own change is not announced back to me");
seen = r.seen;
r = diffTickets({ seen, tickets: [T("a", 1, "ACCEPTED", ["i1", { id: "i2", status: "CANCELLED" }], ME), T("c", 3), T("d", 4), T("e", 5, "ACCEPTED", ["i9"], OTHER)], previousIds: ["a", "b", "c", "d", "e"], me: ME, now: 11000 });
ok(r.events.length === 1 && r.events[0].reason === "cancelled" && r.events[0].orderNumber === 2, "an open ticket that disappears → 'order cancelled' update", r.events);
seen = r.seen;
r = diffTickets({ seen, tickets: [T("a", 1, "ACCEPTED", ["i1", { id: "i2", status: "CANCELLED" }], ME), T("c", 3), T("d", 4), T("e", 5, "ACCEPTED", ["i9"], OTHER)], previousIds: ["a", "c", "d", "e"], me: ME, now: 12000 });
ok(r.events.length === 0, "the cancellation is announced once");
r = diffTickets({ seen, tickets: [], previousIds: null, me: ME, now: 12000 + 25 * 3600_000 });
ok(Object.keys(r.seen).length === 0, "history older than 24 h is pruned");

section("MP3 validation (server-side)");
const sec = (b) => { const c = inspectMp3(b); return c.ok ? c.durationSec : c.durationSec; };
let c = inspectMp3(mp3Bytes(framesFor(2)));
ok(c.ok && Math.abs(c.durationSec - 2) < 0.03, "2 s MP3 accepted, duration measured from frames", c);
c = inspectMp3(mp3Bytes(191, { id3v1: true }));
ok(c.ok && c.durationSec < 5, "4.99 s MP3 with ID3v1 tag accepted", c);
c = inspectMp3(mp3Bytes(framesFor(5.5)));
ok(!c.ok && c.code === "TOO_LONG" && sec(mp3Bytes(framesFor(5.5))) > 5.4, "5.5 s MP3 rejected as too long", c);
c = inspectMp3(mp3Bytes(framesFor(30)));
ok(!c.ok && c.code === "TOO_LONG", "30 s MP3 rejected", c);
const big = new Uint8Array(MAX_SOUND_BYTES + 1);
ok(inspectMp3(big).code === "TOO_LARGE", "file over 3 MB rejected before parsing");
ok(inspectMp3(new Uint8Array(0)).code === "EMPTY", "empty file rejected");
const wav = new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WAVEfmt " + "x".repeat(4000));
ok(inspectMp3(wav).code === "NOT_MP3", "WAV renamed .mp3 rejected (content is checked, not the name)");
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...new Array(3000).fill(1)]);
ok(inspectMp3(png).code === "NOT_MP3", "PNG rejected");
const html = new TextEncoder().encode("<script>alert(1)</script>".repeat(200));
ok(inspectMp3(html).code === "NOT_MP3", "HTML/script payload rejected");
const stray = new Uint8Array(5000); stray.set([0xff, 0xfb, 0x90, 0x64], 100);
ok(inspectMp3(stray).code === "NOT_MP3", "random bytes with one stray MPEG sync word rejected");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
