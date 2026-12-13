// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/event/__tests__/upcoming.assert.ts
import assert from "node:assert/strict";
import { normalizeUpcomingLimit, normalizeUpcomingRange, selectUpcoming } from "../upcoming";
import type { CalendarEvent } from "../types";

let id = 0;
const entry = (start: string, end = start, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: `e${++id}`,
  title: `t${id}`,
  start,
  end,
  color: "#3d5a80",
  reminder: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  done: false,
  ...over,
});
const ids = (list: CalendarEvent[]) => list.map((e) => e.id);

const today = "2026-12-14";
const base = { today, gridYear: 2026 };

// Normalisation of stored values
assert.equal(normalizeUpcomingRange(undefined), "year");
assert.equal(normalizeUpcomingRange("7d"), "7d");
assert.equal(normalizeUpcomingRange("90d"), "year");
assert.equal(normalizeUpcomingLimit(undefined), 0);
assert.equal(normalizeUpcomingLimit(-3), 0);
assert.equal(normalizeUpcomingLimit(5.9), 5);

// Defaults (year, no limit) list what the list always listed: the grid year's unfinished entries
const a = entry("2026-12-15");
const b = entry("2026-12-31");
const gone = entry("2026-03-01");
const next = entry("2027-01-05");
const def = selectUpcoming([b, a, gone, next], { ...base, range: "year", limit: 0 });
assert.deepEqual(ids(def.ahead), [a.id, b.id]);
assert.deepEqual(ids(def.past), [gone.id]);
assert.equal(def.moreAhead, 0);
assert.equal(def.pastTotal, 1);

// 7 days: today is day 1, so 12/20 is in and 12/21 is not; N counts this year's other unfinished entries
const d6 = entry("2026-12-20");
const d7 = entry("2026-12-21");
const far = entry("2026-12-30");
const seven = selectUpcoming([d6, d7, far], { ...base, range: "7d", limit: 0 });
assert.deepEqual(ids(seven.ahead), [d6.id]);
assert.equal(seven.moreAhead, 2);
const thirty = selectUpcoming([d6, d7, far], { ...base, range: "30d", limit: 0 });
assert.deepEqual(ids(thirty.ahead), [d6.id, d7.id, far.id]);
assert.equal(thirty.moreAhead, 0);

// The windows start from today even when the grid is paged to another year
const paged = selectUpcoming([d6, entry("2025-12-20")], { today, gridYear: 2025, range: "7d", limit: 0 });
assert.deepEqual(ids(paged.ahead), [d6.id]);

// A window that reaches into next year includes those entries
const early = selectUpcoming([entry("2027-01-02")], { today: "2026-12-30", gridYear: 2026, range: "7d", limit: 0 });
assert.equal(early.ahead.length, 1);
assert.equal(early.moreAhead, 0);

// Limit: 9 in range, limit 5 -> 5 shown, 4 more; the soonest ones win
const nine = Array.from({ length: 9 }, (_, i) => entry(`2026-12-${String(15 + i).padStart(2, "0")}`));
const limited = selectUpcoming([...nine].reverse(), { ...base, range: "year", limit: 5 });
assert.deepEqual(ids(limited.ahead), ids(nine.slice(0, 5)));
assert.equal(limited.moreAhead, 4);

// A running multi-day entry is in every range and sorts under today
const running = entry("2026-12-10", "2026-12-18");
for (const range of ["7d", "30d", "year"] as const) {
  const sel = selectUpcoming([d6, running], { ...base, range, limit: 0 });
  assert.equal(sel.ahead[0].id, running.id, range);
  assert.ok(ids(sel.ahead).includes(running.id), range);
}

// Finished entries: the limit keeps the most recently ended
const old1 = entry("2026-01-10");
const old2 = entry("2026-06-10");
const old3 = entry("2026-11-10");
const donePast = entry("2026-12-30", "2026-12-30", { done: true });
const pastSel = selectUpcoming([old1, old2, old3, donePast], { ...base, range: "year", limit: 2 });
assert.deepEqual(ids(pastSel.past), [old3.id, donePast.id]); // the two that ended last, in input order
assert.equal(pastSel.morePast, 2);
assert.equal(pastSel.pastTotal, 4);
// ... and a handled entry is finished whatever its dates say, so it is not ahead
assert.equal(pastSel.ahead.length, 0);

console.log("upcoming: all assertions passed");
