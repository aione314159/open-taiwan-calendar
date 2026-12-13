import { addDays, diffDays, toParts } from "./dateMath";
import type { CalendarEvent, RepeatFreq } from "./types";

/**
 * Repeating entries, worked out when they are read.
 *
 * A series is stored once, as the entry that starts it, in the notes of its own
 * range. Every later occurrence is a virtual copy made here: same id, same
 * title, reminder and colour, with `start` / `end` moved. Nothing is written to
 * any note for them, so a weekly meeting costs one entry rather than fifty-two.
 *
 * Every query that asks "what is on this day / in this range" goes through
 * `expandEvents` or `occurrencesOn`; the stored list holds only the entries that
 * start a series and is never expanded in place.
 *
 * Dates are `YYYY-MM-DD` strings and the arithmetic is UTC, like dateMath.ts.
 * Imports nothing from Obsidian.
 */

/** A hard stop on one expansion, so a bad range can never loop for long. */
const MAX_OCCURRENCES = 2000;

const pad2 = (n: number): string => String(n).padStart(2, "0");

const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/**
 * The start date of occurrence number `n` (0 is the series' own start).
 *
 * Monthly and yearly are always computed from the original day of the month
 * rather than from the previous occurrence, and a day the month does not have
 * lands on that month's last day: the 31st becomes the 28th, 29th or 30th, and
 * a February 29th becomes February 28th in a common year.
 */
export const occurrenceStart = (start: string, freq: RepeatFreq, n: number): string => {
  if (freq === "weekly") return addDays(start, 7 * n);
  const [year, month, day] = toParts(start);
  const monthIndex = freq === "monthly" ? month - 1 + n : month - 1;
  const y = year + (freq === "monthly" ? Math.floor(monthIndex / 12) : n);
  const m = (((monthIndex % 12) + 12) % 12) + 1;
  return `${y}-${pad2(m)}-${pad2(Math.min(day, daysInMonth(y, m)))}`;
};

/**
 * The start dates of the occurrences that touch `[from, to]`, in order.
 *
 * An occurrence touches the range when any day of it (start through start +
 * the entry's length) falls inside, so a multi-day occurrence that began just
 * before `from` is included. `until` limits occurrence *starts*.
 */
export const occurrenceStarts = (event: CalendarEvent, from: string, to: string): string[] => {
  const rule = event.repeat;
  if (!rule) return [];
  const span = diffDays(event.start, event.end);
  const last = rule.until !== undefined && rule.until < to ? rule.until : to;
  // Occurrences starting after `last`, or ending before `from`, are out
  if (last < event.start) return [];
  const result: string[] = [];
  // Jump near `from` instead of walking from the series' start; stepping back
  // by one period keeps every occurrence that could still overlap it
  const back = addDays(from, -span);
  let n = 0;
  if (back > event.start) {
    const [by, bm] = toParts(back);
    const [sy, sm] = toParts(event.start);
    const approx =
      rule.freq === "weekly"
        ? Math.floor(diffDays(event.start, back) / 7)
        : rule.freq === "monthly"
          ? (by - sy) * 12 + (bm - sm)
          : by - sy;
    n = Math.max(0, approx - 1);
  }
  for (let i = 0; i < MAX_OCCURRENCES; i += 1, n += 1) {
    const start = occurrenceStart(event.start, rule.freq, n);
    if (start > last) break;
    if (addDays(start, span) < from) continue;
    result.push(start);
  }
  return result;
};

/** One occurrence as an entry: the series' fields with the dates moved. */
export const occurrenceOf = (event: CalendarEvent, start: string): CalendarEvent => ({
  ...event,
  start,
  end: addDays(start, diffDays(event.start, event.end)),
  // Done is per occurrence; the series entry itself never carries it
  done: event.doneDates?.includes(start) ?? false,
});

/**
 * Every entry the range `[from, to]` shows: ordinary entries as they are (when
 * they touch it), series expanded into their occurrences.
 */
export const expandEvents = (
  events: readonly CalendarEvent[],
  from: string,
  to: string
): CalendarEvent[] => {
  const result: CalendarEvent[] = [];
  for (const event of events) {
    if (!event.repeat) {
      if (event.end >= from && event.start <= to) result.push(event);
      continue;
    }
    for (const start of occurrenceStarts(event, from, to)) result.push(occurrenceOf(event, start));
  }
  return result;
};

/** The occurrences of a series that cover `day`. */
export const occurrencesOn = (event: CalendarEvent, day: string): CalendarEvent[] =>
  occurrenceStarts(event, day, day).map((start) => occurrenceOf(event, start));

/** Whether a series has an occurrence touching `[from, to]`. */
export const repeatsWithin = (event: CalendarEvent, from: string, to: string): boolean =>
  occurrenceStarts(event, from, to).length > 0;

/**
 * Key under which a reminder occurrence's "already fired" record is kept.
 *
 * An ordinary entry keeps the key it always had (`<id>#<offset>`), so records
 * written before series existed still apply. A series occurrence carries its
 * own date, without which the second occurrence would find the first one's
 * record and never fire.
 */
export const reminderKey = (event: CalendarEvent, offset: number): string =>
  event.repeat ? `${event.id}@${event.start}#${offset}` : `${event.id}#${offset}`;
