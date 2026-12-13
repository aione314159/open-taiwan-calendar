// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/event/__tests__/gridIndex.assert.ts
//
// Checks that the per-repaint day index and the lunar/holiday caches give the
// same answers as the per-cell filtering they replaced, then times both.
// The timing covers the data work of one month repaint (the part this change
// moves), not React's own reconciliation or the DOM.
import assert from "node:assert/strict";
import moment from "moment";
import { Lunar } from "lunar-typescript";
import { indexByDate, indexByRange } from "../dayIndex";
import { eventsOnDate } from "../store";
import { buildLunarFields, clearLunarCache, formatDate, toTraditional } from "../../note/format";
import {
  computeAlgorithmicHolidays,
  getRocFestivalLabel,
  getRocHoliday,
  ROC_HOLIDAY_TABLE,
} from "../../holiday/rocHoliday";
import type { RocHolidayEntry } from "../../holiday/types";
import type { CalendarEvent } from "../types";

// Deterministic data, so a failure reproduces
let seed = 12345;
const rand = (n: number): number => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % n;
};
const isoOf = (base: moment.Moment, offset: number): string =>
  base.clone().add(offset, "day").format("YYYY-MM-DD");

const FIRST_MONTH = moment("2026-01-01");
const EVENT_COUNT = 2000;
const INLINE_COUNT = 500;

const events: CalendarEvent[] = Array.from({ length: EVENT_COUNT }, (_, i) => {
  const start = rand(800);
  const span = rand(10) === 0 ? rand(40) : 0; // some multi-day entries
  return {
    id: `e${i}`,
    title: `Entry ${i}`,
    start: isoOf(FIRST_MONTH, start),
    end: isoOf(FIRST_MONTH, start + span),
    color: "#3d5a80",
    reminder: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    done: false,
  };
});
const inline = Array.from({ length: INLINE_COUNT }, (_, i) => ({
  date: isoOf(FIRST_MONTH, rand(800)),
  time: null,
  text: `Task ${i}`,
  path: `notes/${i}.md`,
  line: i,
}));

const gridOf = (month: moment.Moment): string[] => {
  const first = month.clone().startOf("month").startOf("isoWeek");
  return Array.from({ length: 42 }, (_, i) => isoOf(first, i));
};

// ---- the behaviour being replaced, kept here as the reference -------------
const legacyHolidayEntries = (
  year: number,
  overrides?: Record<number, RocHolidayEntry[]>
): RocHolidayEntry[] =>
  overrides?.[year] ?? ROC_HOLIDAY_TABLE[year] ?? computeAlgorithmicHolidays(year);

const legacyDay = (iso: string, overrides?: Record<number, RocHolidayEntry[]>) => {
  const date = moment(iso, "YYYY-MM-DD");
  const d = Lunar.fromDate(date.toDate());
  const solarTerm = toTraditional(d.getJieQi());
  const displayDay =
    d.getDay() === 1 ? toTraditional(d.getMonthInChinese()).concat("月") : d.getDayInChinese();
  const mmdd = iso.slice(5);
  const h = legacyHolidayEntries(date.year(), overrides).find((e) => e.date === mmdd);
  return {
    dateStr: h?.name || solarTerm || displayDay,
    // Added to formatDate's result by the holiday short-name change (#0070)
    holidayName: h?.name,
    isWork: h?.isMakeupWorkday ?? false,
    isHoliday: h?.isHoliday ?? false,
  };
};

/** What one old repaint did per cell: filter both lists, lunar twice (cell + tooltip), festival. */
const legacyRepaint = (grid: string[], overrides?: Record<number, RocHolidayEntry[]>) =>
  grid.map((iso) => {
    const dayEvents = eventsOnDate(events, iso);
    const dayInline = inline.filter((item) => item.date === iso);
    const day = legacyDay(iso, overrides);
    const date = moment(iso, "YYYY-MM-DD").toDate();
    const fields = (() => {
      const d = Lunar.fromDate(date);
      return `${d.getYearInGanZhi()}${d.getMonthInChinese()}${d.getDayInChinese()}`;
    })();
    const festival = legacyHolidayEntries(date.getFullYear(), overrides).find(
      (e) => e.date === iso.slice(5)
    )?.name;
    return { ids: dayEvents.map((e) => e.id), inline: dayInline.map((i) => i.path), day, fields, festival };
  });

/**
 * What one new repaint does: build the indexes once, then look each cell up.
 * The tooltip's lunar fields and festival are built on hover now, so they are
 * not part of the repaint; `tooltipFields` below is what a hover computes.
 */
const newRepaint = (grid: string[], overrides?: Record<number, RocHolidayEntry[]>) => {
  const byDay = indexByRange(events, grid[0], grid[grid.length - 1]);
  const inlineByDay = indexByDate(inline);
  return grid.map((iso) => ({
    ids: (byDay.get(iso) ?? []).map((e) => e.id),
    inline: (inlineByDay.get(iso) ?? []).map((i) => i.path),
    day: formatDate(moment(iso, "YYYY-MM-DD"), overrides),
  }));
};

const tooltipFields = (iso: string, overrides?: Record<number, RocHolidayEntry[]>) => {
  const date = moment(iso, "YYYY-MM-DD").toDate();
  const f = buildLunarFields(date);
  return { fields: `${f.chineseYear}${f.chineseMonth}${f.chineseDay}`, festival: getRocFestivalLabel(date, overrides) };
};

// ---- 1. identical results over 24 months, with and without overrides -----
const overrides: Record<number, RocHolidayEntry[]> = {
  2027: [{ date: "03-03", name: "Custom Day", isHoliday: true, isMakeupWorkday: false }],
};
for (const withOverrides of [false, true]) {
  clearLunarCache();
  for (let m = 0; m < 24; m++) {
    const grid = gridOf(FIRST_MONTH.clone().add(m, "month"));
    const old = legacyRepaint(grid, withOverrides ? overrides : undefined);
    const now = newRepaint(grid, withOverrides ? overrides : undefined);
    assert.deepEqual(
      now,
      old.map((c) => ({ ids: c.ids, inline: c.inline, day: c.day })),
      `month +${m} differs (overrides: ${withOverrides})`
    );
    grid.forEach((iso, i) => {
      const hover = tooltipFields(iso, withOverrides ? overrides : undefined);
      assert.equal(hover.festival, old[i].festival, `festival ${iso}`);
      const legacyLunar = Lunar.fromDate(moment(iso, "YYYY-MM-DD").toDate());
      assert.equal(
        hover.fields.startsWith(legacyLunar.getYearInGanZhi()) &&
          hover.fields.endsWith(legacyLunar.getDayInChinese()),
        true,
        `lunar ${iso}`
      );
    });
  }
}

// ---- 2. a multi-day entry lands on every covered day inside the range only -
{
  const e = (id: string, start: string, end: string) => ({ ...events[0], id, start, end });
  const list = [e("a", "2026-12-19", "2026-12-21"), e("b", "2026-11-01", "2027-02-01"), e("c", "2026-12-21", "2026-12-21")];
  const index = indexByRange(list, "2026-11-29", "2027-01-09");
  assert.deepEqual(index.get("2026-12-19")?.map((x) => x.id), ["a", "b"]);
  assert.deepEqual(index.get("2026-12-21")?.map((x) => x.id), ["a", "b", "c"]); // input order kept
  assert.deepEqual(index.get("2026-12-22")?.map((x) => x.id), ["b"]);
  assert.equal(index.has("2027-01-10"), false); // outside the range: not expanded
  assert.equal(index.get("2026-12-18")?.map((x) => x.id).join(), "b");
  // An entry entirely outside, or with end before start, appears nowhere
  assert.equal(indexByRange([e("x", "2025-01-01", "2025-01-05"), e("y", "2026-12-05", "2026-12-01")], "2026-11-29", "2027-01-09").size, 0);
}

// ---- 3. overrides take effect at once: the cache must not shadow them ------
{
  const date = moment("2027-03-03", "YYYY-MM-DD");
  const before = formatDate(date, undefined);
  const after = formatDate(date, overrides);
  assert.notEqual(before.dateStr, "Custom Day");
  assert.equal(after.dateStr, "Custom Day");
  assert.equal(after.isHoliday, true);
  // And back again when the override goes away
  assert.deepEqual(formatDate(date, {}), before);
  assert.equal(getRocHoliday(2027, 3, 3, overrides).name, "Custom Day");
}

// ---- 4. timing ------------------------------------------------------------
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const time = (fn: () => void): number => {
  const t0 = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - t0) / 1e6;
};
const grids = Array.from({ length: 24 }, (_, m) => gridOf(FIRST_MONTH.clone().add(m, "month")));
const legacyMs: number[] = [];
const coldMs: number[] = [];
const warmMs: number[] = [];
for (let rep = 0; rep < 5; rep++) {
  for (const grid of grids) {
    legacyMs.push(time(() => legacyRepaint(grid)));
    clearLunarCache();
    coldMs.push(time(() => newRepaint(grid)));
    warmMs.push(time(() => newRepaint(grid)));
  }
}
const old = median(legacyMs);
const cold = median(coldMs);
const warm = median(warmMs);
console.log(`dataset: ${EVENT_COUNT} entries, ${INLINE_COUNT} inline reminders, 24 months x 5 reps`);
console.log(`month repaint, before (per-cell filter + lunar):  median ${old.toFixed(2)} ms, max ${Math.max(...legacyMs).toFixed(2)} ms`);
console.log(`month repaint, after, first visit (cold cache):    median ${cold.toFixed(2)} ms (${((1 - cold / old) * 100).toFixed(0)}% less)`);
console.log(`month repaint, after, revisit (warm cache):        median ${warm.toFixed(2)} ms (${((1 - warm / old) * 100).toFixed(0)}% less)`);
console.log(`longest single repaint after: ${Math.max(...coldMs).toFixed(2)} ms (long-task threshold: 50 ms)`);
assert.ok(cold < old * 0.4, "first-visit repaint should be at least 60% faster");
assert.ok(Math.max(...coldMs, ...warmMs) < 50, "no repaint over 50 ms");
console.log("gridIndex: all assertions passed");
