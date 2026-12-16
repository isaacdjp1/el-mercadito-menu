// Unit tests for the preparation estimate helpers.  Run: npx tsx tests/unit/eta.mjs
import { etaOf, readyClock, minutesLeft, validPrepMinutes } from "../../src/lib/eta.ts";

let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };
const section = (s) => console.log("\n■ " + s);

section("Expected ready time");
ok(etaOf({ prep_minutes: null, prep_started_at: "2026-12-16T17:30:00Z" }) === null, "no estimate before acceptance");
ok(etaOf({ prep_minutes: 15, prep_started_at: null }) === null, "no start time, no ready time");
ok(etaOf({ prep_minutes: 15, prep_started_at: "2026-12-16T17:30:00.000Z" }) === "2026-12-16T17:45:00.000Z", "start + 15 min");
ok(etaOf({ prep_minutes: 20, prep_started_at: "2026-12-16T17:30:00.000Z" }) === "2026-12-16T17:50:00.000Z", "+5 moves the ready time by 5 minutes");

section("Clock in the restaurant's time zone (America/Toronto)");
// 17:45 UTC on 16 Dec = 12:45 EST
ok(readyClock("2026-12-16T17:45:00Z", "en") === "12:45 PM", "EN: 12:45 PM", readyClock("2026-12-16T17:45:00Z", "en"));
ok(readyClock("2026-12-16T17:45:00Z", "es") === "12:45 p. m.", "ES: 12:45 p. m.", readyClock("2026-12-16T17:45:00Z", "es"));
ok(readyClock("2026-12-16T05:05:00Z", "es") === "12:05 a. m.", "ES: 12:05 a. m. (just after midnight)");
ok(readyClock("2026-07-16T16:45:00Z", "en") === "12:45 PM", "summer (EDT, UTC−4) handled");

section("Countdown");
const eta = "2026-12-16T17:45:00Z", t = Date.parse(eta);
ok(minutesLeft(eta, t - 15 * 60000) === 15, "15 minutes left");
ok(minutesLeft(eta, t - 61000) === 2, "rounds up partial minutes");
ok(minutesLeft(eta, t + 5 * 60000) === 0, "never negative after the estimate");

section("Valid estimates");
for (const v of [5, 10, 15, 60, 240]) ok(validPrepMinutes(v), `${v} min is valid`);
for (const v of [0, -5, 3, 7, 12.5, 245, NaN, "15", null, undefined]) ok(!validPrepMinutes(v), `${JSON.stringify(v) ?? "undefined"} is refused`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
