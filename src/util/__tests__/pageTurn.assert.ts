// Run with: node src/util/__tests__/pageTurn.assert.ts   (Node 22.18+ strips the types)
import assert from "node:assert/strict";
import { pageTurn } from "../pageTurn.ts";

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

console.log("pageTurn: all assertions passed");
