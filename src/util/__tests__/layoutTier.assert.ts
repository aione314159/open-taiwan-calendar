// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/util/__tests__/layoutTier.assert.ts
import assert from "node:assert/strict";
import { nextTier, WIDE_MIN_WIDTH, XWIDE_MIN_WIDTH } from "../layoutTier";
import type { LayoutTier } from "../layoutTier";

assert.equal(nextTier("narrow", 320), "narrow");
assert.equal(nextTier("narrow", WIDE_MIN_WIDTH - 1), "narrow");
assert.equal(nextTier("narrow", WIDE_MIN_WIDTH), "wide");
assert.equal(nextTier("narrow", XWIDE_MIN_WIDTH), "xwide");
assert.equal(nextTier("wide", XWIDE_MIN_WIDTH - 1), "wide");
// Hysteresis: coming back down needs more than the margin (16px) below the threshold
assert.equal(nextTier("wide", WIDE_MIN_WIDTH - 1), "wide");
assert.equal(nextTier("wide", WIDE_MIN_WIDTH - 17), "narrow");
assert.equal(nextTier("xwide", XWIDE_MIN_WIDTH - 1), "xwide");
assert.equal(nextTier("xwide", XWIDE_MIN_WIDTH - 17), "wide");

// Dragging an edge through 500..600 and back switches exactly once each way
const sweep = (from: number, to: number, start: LayoutTier): LayoutTier[] => {
  const seen: LayoutTier[] = [start];
  let tier = start;
  const step = from < to ? 1 : -1;
  for (let width = from; width !== to + step; width += step) {
    tier = nextTier(tier, width);
    if (tier !== seen[seen.length - 1]) seen.push(tier);
  }
  return seen;
};
assert.deepEqual(sweep(500, 600, "narrow"), ["narrow", "wide"]);
assert.deepEqual(sweep(600, 500, "wide"), ["wide", "narrow"]);
// A scrollbar appearing (about 15px) right at the threshold does not flip it back
let tier = nextTier("narrow", WIDE_MIN_WIDTH);
tier = nextTier(tier, WIDE_MIN_WIDTH - 15);
assert.equal(tier, "wide");

console.log("layoutTier: all assertions passed");
