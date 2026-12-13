// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/util/__tests__/pageTurn.assert.ts
import assert from "node:assert/strict";
import { pageTurn } from "../pageTurn";

const week = (anchor: string) => ({ anchor, mode: "week" as const });

const month = (anchor: string) => ({ anchor, mode: "month" as const });
const year = (anchor: string) => ({ anchor, mode: "year" as const });

// Next / previous month, including across a year boundary
assert.equal(pageTurn(month("2026-12-14"), month("2027-01-14")), "next");
assert.equal(pageTurn(month("2027-01-14"), month("2026-12-14")), "prev");
assert.equal(pageTurn(month("2026-03-31"), month("2026-04-30")), "next");
// Another day of the same month is not a page turn
assert.equal(pageTurn(month("2026-12-01"), month("2026-12-31")), null);
assert.equal(pageTurn(month("2026-12-14"), month("2026-12-14")), null);
// The year view compares years only
assert.equal(pageTurn(year("2026-12-14"), year("2027-01-01")), "next");
assert.equal(pageTurn(year("2026-12-14"), year("2026-01-01")), null);
assert.equal(pageTurn(year("2026-06-01"), year("2025-06-01")), "prev");
// Switching views zooms, even to the very same date
assert.equal(pageTurn(month("2026-12-14"), year("2026-12-14")), "zoom");
assert.equal(pageTurn(year("2026-12-14"), month("2027-02-01")), "zoom");

// The week view compares the week's first day, which depends on the week start
assert.equal(pageTurn(week("2026-12-14"), week("2026-12-20")), null); // Mon-Sun week
assert.equal(pageTurn(week("2026-12-14"), week("2026-12-21")), "next");
assert.equal(pageTurn(week("2026-12-14"), week("2026-12-13")), "prev");
assert.equal(pageTurn(week("2026-12-13"), week("2026-12-19"), 0), null); // Sun-Sat week
assert.equal(pageTurn(week("2026-12-13"), week("2026-12-20"), 0), "next");
assert.equal(pageTurn(week("2026-12-14"), month("2026-12-14")), "zoom");

console.log("pageTurn: all assertions passed");
