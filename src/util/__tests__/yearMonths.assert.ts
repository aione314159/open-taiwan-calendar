// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/util/__tests__/yearMonths.assert.ts
import assert from "node:assert/strict";
import { indexByRange } from "../../event/dayIndex";
import { getRocHoliday } from "../../holiday/rocHoliday";
import { buildYearMonths } from "../yearMonths";

const none = new Map<string, unknown[]>();
const find = (months: ReturnType<typeof buildYearMonths>, iso: string) =>
  months[Number(iso.slice(5, 7)) - 1].days.find((day) => day.iso === iso);

// Shape: twelve months, the right lengths, and the lead-in follows the week start
const monday = buildYearMonths(2026, 1, undefined, none);
const sunday = buildYearMonths(2026, 0, undefined, none);
assert.equal(monday.length, 12);
assert.deepEqual(monday.map((m) => m.days.length), [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
// 2026-12-01 is a Tuesday: one blank before it with Monday first, two with Sunday first
assert.equal(monday[11].leadBlanks, 1);
assert.equal(sunday[11].leadBlanks, 2);

// National Day 2026-10-10 is a holiday here exactly when the month view says so
const national = getRocHoliday(2026, 10, 10);
assert.equal(national.isHoliday, true);
const day = find(monday, "2026-10-10");
assert.ok(day);
assert.equal(day.holiday, !national.isMakeupWorkday && national.isHoliday);
assert.equal(day.holiday, true);

// Every day of every month agrees with the per-day lookup the month grid uses
for (const month of monday) {
  for (const d of month.days) {
    const [y, m, dd] = d.iso.split("-").map(Number);
    const h = getRocHoliday(y, m, dd);
    assert.equal(d.holiday, h.isHoliday && !h.isMakeupWorkday, d.iso);
    assert.equal(d.workday, h.isMakeupWorkday, d.iso);
  }
}

// An entry on 12/29 marks that day and no other
const entry = { start: "2026-12-29", end: "2026-12-29" };
const withEntry = buildYearMonths(2026, 1, undefined, indexByRange([entry], "2026-01-01", "2026-12-31"));
const marked = withEntry.flatMap((m) => m.days).filter((d) => d.entries > 0);
assert.deepEqual(marked.map((d) => d.iso), ["2026-12-29"]);

// A multi-day entry marks each covered day
const span = { start: "2026-02-27", end: "2026-03-02" };
const spanned = buildYearMonths(2026, 1, undefined, indexByRange([span], "2026-01-01", "2026-12-31"));
assert.deepEqual(
  spanned.flatMap((m) => m.days).filter((d) => d.entries > 0).map((d) => d.iso),
  ["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]
);

// Cost with 2,000 entries: index plus the whole year's day state
const many = Array.from({ length: 2000 }, (_, i) => {
  const start = new Date(Date.UTC(2026, 0, 1 + (i % 360)));
  const end = new Date(start.getTime() + (i % 5) * 86_400_000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { start: iso(start), end: iso(end) };
});
const t0 = performance.now();
const year = buildYearMonths(2026, 1, undefined, indexByRange(many, "2026-01-01", "2026-12-31"));
const elapsed = performance.now() - t0;
assert.equal(year.length, 12);
assert.ok(elapsed < 100, `2,000 entries took ${elapsed.toFixed(1)}ms`);
console.log(`yearMonths: 2,000 entries indexed and 365 days computed in ${elapsed.toFixed(1)}ms`);

console.log("yearMonths: all assertions passed");
