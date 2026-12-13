// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/util/__tests__/weekGrid.assert.ts
import assert from "node:assert/strict";
import moment from "moment";
import { gridRowCount, gridStartIso, mondayColumn } from "../weekGrid";

const MON = 1;
const SUN = 0;

// December 2026 starts on a Tuesday
assert.equal(gridStartIso("2026-12-01", SUN), "2026-11-29");
assert.equal(gridStartIso("2026-12-01", MON), "2026-11-30");
// A month starting on the first column needs no lead-in
assert.equal(gridStartIso("2026-11-01", SUN), "2026-11-01"); // a Sunday
assert.equal(gridStartIso("2026-06-01", MON), "2026-06-01"); // a Monday
// A month starting on Sunday leads in by six days when weeks start Monday
assert.equal(gridStartIso("2026-11-01", MON), "2026-10-26");
// Across a year boundary
assert.equal(gridStartIso("2027-01-01", SUN), "2026-12-27");

// The row's Monday is the 1st cell when weeks start Monday, the 2nd when Sunday
assert.equal(mondayColumn(MON), 0);
assert.equal(mondayColumn(SUN), 1);

// The row holding 2026-12-14 (a Monday): its week number is the same either way
const rowStart = (firstDow: number): string => {
  const start = moment(gridStartIso("2026-12-01", firstDow));
  const weeks = Math.floor(moment("2026-12-14").diff(start, "day") / 7);
  return start.add(weeks * 7, "day").format("YYYY-MM-DD");
};
assert.equal(rowStart(SUN), "2026-12-13");
assert.equal(moment(rowStart(SUN)).add(mondayColumn(SUN), "day").isoWeek(), 51);
assert.equal(moment(rowStart(MON)).add(mondayColumn(MON), "day").isoWeek(), 51);

// Row counts: fixed is always six; by month depends on the lead-in and length
assert.equal(gridRowCount("2026-12-01", MON, true), 6);
assert.equal(gridRowCount("2026-12-01", MON, false), 5);
assert.equal(gridRowCount("2027-02-01", MON, false), 4); // a Monday, 28 days
assert.equal(gridRowCount("2026-08-01", MON, false), 6); // a Saturday, 31 days
assert.equal(gridRowCount("2026-12-01", SUN, false), 5);
assert.equal(gridRowCount("2027-02-01", SUN, false), 5); // Monday start of a Sunday-first grid
assert.equal(gridRowCount("2024-02-01", MON, false), 5); // leap year, a Thursday

console.log("weekGrid: all assertions passed");
