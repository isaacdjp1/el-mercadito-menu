// Business day for daily order numbers: America/Toronto, around midnight and DST.
import { businessDate, shortBusinessDate, FIRST_DAILY_NUMBER } from "../../src/lib/business-date.ts";
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log("  ✓", m); } else { fail++; console.log("  ✗", m, x === undefined ? "" : JSON.stringify(x)); } };
ok(FIRST_DAILY_NUMBER === 101, "first number of the day is #101");
// December: Toronto is UTC−5.
ok(businessDate("2026-12-17T04:59:59Z") === "2026-12-16", "11:59:59 PM Dec 16 Toronto → Dec 16");
ok(businessDate("2026-12-17T05:00:00Z") === "2026-12-17", "12:00:00 AM Dec 17 Toronto → Dec 17 (reset)");
ok(businessDate("2026-12-17T03:00:00Z") === "2026-12-16", "UTC already Dec 17, Toronto still Dec 16");
// Summer: Toronto is UTC−4.
ok(businessDate("2026-07-01T03:59:00Z") === "2026-06-30" && businessDate("2026-07-01T04:00:00Z") === "2026-07-01", "summer time (UTC−4) midnight");
// DST change days.
ok(businessDate("2026-03-08T04:59:00Z") === "2026-03-07" && businessDate("2026-03-08T05:00:00Z") === "2026-03-08", "spring-forward day starts at local midnight");
ok(businessDate("2026-11-01T03:59:00Z") === "2026-10-31" && businessDate("2026-11-01T04:00:00Z") === "2026-11-01", "fall-back day starts at local midnight");
ok(businessDate(new Date("2026-12-31T23:30:00-05:00")) === "2026-12-31" && businessDate(new Date("2027-01-01T00:00:00-05:00")) === "2027-01-01", "new year");
ok(shortBusinessDate("2026-12-16", "en").includes("16") && shortBusinessDate("2026-12-16", "es").includes("dic"), "short date in EN and ES", [shortBusinessDate("2026-12-16", "en"), shortBusinessDate("2026-12-16", "es")]);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
