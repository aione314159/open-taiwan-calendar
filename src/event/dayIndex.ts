import { addDays } from "./dateMath";

/**
 * Per-day lookup tables for one repaint of the month grid.
 *
 * The grid used to hand every one of its 42 cells the whole entry list to
 * filter, which made a repaint cost cells x entries. These are built once per
 * repaint instead, and a cell only does a lookup. Both are pure functions of
 * their input and import nothing from Obsidian, so they run under plain node.
 */

/** Shared by every day with nothing on it, so a cell's props compare equal across repaints. */
export const NO_ITEMS: readonly never[] = Object.freeze([]);

/**
 * Bucket range items (`start` and `end` inclusive, `YYYY-MM-DD`) by the days
 * they cover, limited to the visible range `[first, last]`.
 *
 * A multi-day item is expanded onto every covered day inside the range and
 * nowhere else, so an entry spanning a year costs at most one grid's worth of
 * work. Within a day, items keep the order of the input list, exactly like
 * `list.filter(...)` did.
 */
export const indexByRange = <T extends { start: string; end: string }>(
  items: readonly T[],
  first: string,
  last: string
): Map<string, T[]> => {
  const index = new Map<string, T[]>();
  for (const item of items) {
    if (item.end < first || item.start > last) continue;
    const from = item.start < first ? first : item.start;
    const to = item.end > last ? last : item.end;
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const bucket = index.get(day);
      if (bucket) bucket.push(item);
      else index.set(day, [item]);
    }
  }
  return index;
};

/** Bucket single-date items (`date` is `YYYY-MM-DD`) by that date. */
export const indexByDate = <T extends { date: string }>(items: readonly T[]): Map<string, T[]> => {
  const index = new Map<string, T[]>();
  for (const item of items) {
    const bucket = index.get(item.date);
    if (bucket) bucket.push(item);
    else index.set(item.date, [item]);
  }
  return index;
};
