import { addDays } from "./dateMath";
import { phaseOf } from "./phase";
import { expandEvents } from "./recurrence";
import type { CalendarEvent } from "./types";

/** How far ahead the "coming up" list reaches. */
export type UpcomingRange = "7d" | "30d" | "year";

const RANGE_DAYS: Record<Exclude<UpcomingRange, "year">, number> = { "7d": 7, "30d": 30 };

/** A stored range, or "year" (the long-standing behaviour) for anything else. */
export const normalizeUpcomingRange = (value: unknown): UpcomingRange =>
  value === "7d" || value === "30d" ? value : "year";

/** A stored limit as a whole number of entries; 0 means no limit. */
export const normalizeUpcomingLimit = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : 0;

export interface UpcomingSelection {
  /** What is still ahead (or running), in display order: by date, then as given. */
  ahead: CalendarEvent[];
  /** Finished entries to list when the fold is open: all of them, or the most recently ended ones. */
  past: CalendarEvent[];
  /** Unfinished entries of the pool that the range or the limit left out. */
  moreAhead: number;
  /** Finished entries of the pool that the limit left out. */
  morePast: number;
  /** How many finished entries the pool holds, for the fold's count. */
  pastTotal: number;
}

/**
 * Which entries the "coming up" list shows.
 *
 * - `year`: every unfinished entry of the year the grid shows (`gridYear`), as
 *   the list always did.
 * - `7d` / `30d`: the unfinished entries that start within that many days,
 *   counting today as the first. They start from today, whichever year the grid
 *   is paging through, and so does the finished fold (today's year).
 *
 * An entry that began before today and is still running always counts as being
 * in range. `limit` (0 = none) caps both lists: the soonest entries ahead, the
 * most recently ended ones among the finished. `moreAhead` is measured against
 * the whole year (or the window, if it reaches past the year's end), so it is
 * the number of unfinished entries the range and the limit together hid.
 *
 * Pure: dates are `YYYY-MM-DD` strings, compared as strings.
 */
export const selectUpcoming = (
  events: readonly CalendarEvent[],
  options: { today: string; gridYear: number; range: UpcomingRange; limit: number }
): UpcomingSelection => {
  const { today, gridYear, range, limit } = options;
  const year = range === "year" ? gridYear : Number(today.slice(0, 4));
  const first = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const windowEnd = range === "year" ? yearEnd : addDays(today, RANGE_DAYS[range] - 1);
  const poolEnd = windowEnd > yearEnd ? windowEnd : yearEnd;

  const pool: CalendarEvent[] = [];
  const past: CalendarEvent[] = [];
  // A series lists its occurrences from today on (or from the grid's first day
  // for a later year); the finished fold does not list every past occurrence
  // of a weekly entry. Ordinary entries pass through unchanged.
  const listFrom = first > today ? first : today;
  const expanded: CalendarEvent[] = [];
  for (const event of events) {
    if (event.repeat) expanded.push(...expandEvents([event], listFrom, poolEnd));
    else expanded.push(event);
  }
  for (const event of expanded) {
    if (event.end < first || event.start > poolEnd) continue;
    // The finished fold is the year's alone; a window reaching into the next
    // year only adds upcoming entries
    if (phaseOf(event, today) === "past") {
      if (event.start <= yearEnd) past.push(event);
    } else {
      pool.push(event);
    }
  }

  // Display order: by the date it is listed under (its start, or today once
  // begun, never before the year's first day), then as given
  const listedUnder = (event: CalendarEvent): string =>
    [event.start, today, first].reduce((a, b) => (a > b ? a : b));
  const inWindow = pool
    .filter((event) => range === "year" || event.start <= windowEnd)
    .map((event, index) => ({ event, index, key: listedUnder(event) }))
    .sort((a, b) => (a.key === b.key ? a.index - b.index : a.key < b.key ? -1 : 1))
    .map((entry) => entry.event);
  const ahead = limit > 0 ? inWindow.slice(0, limit) : inWindow;

  // With a limit, the entries that ended most recently are the ones kept; they
  // stay in the order they came in, which is the order the list groups them in
  let shownPast = past;
  if (limit > 0 && past.length > limit) {
    const kept = new Set(
      past
        .map((event, index) => ({ event, index }))
        .sort((a, b) => (a.event.end === b.event.end ? a.index - b.index : a.event.end < b.event.end ? 1 : -1))
        .slice(0, limit)
        .map((entry) => entry.event)
    );
    shownPast = past.filter((event) => kept.has(event));
  }

  return {
    ahead,
    past: shownPast,
    moreAhead: pool.length - ahead.length,
    morePast: past.length - shownPast.length,
    pastTotal: past.length,
  };
};
