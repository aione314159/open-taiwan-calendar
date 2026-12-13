import { addDays, weekdayOf } from "../event/dateMath";
import { getRocHoliday } from "../holiday/rocHoliday";
import type { RocHolidayEntry } from "../holiday/types";

/** One day of a mini month, with everything its cell needs already worked out. */
export interface MiniDay {
  /** `YYYY-MM-DD` */
  iso: string;
  day: number;
  /** A public holiday or day off in lieu (never a make-up workday). */
  holiday: boolean;
  /** A make-up workday on a weekend. */
  workday: boolean;
  /** Saturday or Sunday that is not a make-up workday. */
  weekend: boolean;
  /** How many entries cover the day. */
  entries: number;
}

export interface MiniMonth {
  /** `YYYY-MM` */
  key: string;
  /** Empty cells before the 1st, given the week's first column. */
  leadBlanks: number;
  days: MiniDay[];
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/**
 * The twelve mini months of a year, computed in one pass.
 *
 * The holiday lookup and the entry lookup are both per-day table reads, so the
 * whole year is 365 of each, not 365 filters over the entry list: the caller
 * hands in a date -> entries index built once for the year (see
 * `indexByRange`), and a day's entry count is a `Map.get`.
 */
export const buildYearMonths = (
  year: number,
  firstDow: number,
  overrides: Record<number, RocHolidayEntry[]> | undefined,
  entriesByDay: ReadonlyMap<string, readonly unknown[]>
): MiniMonth[] =>
  Array.from({ length: 12 }, (_, monthIndex) => {
    const month = monthIndex + 1;
    const key = `${year}-${pad2(month)}`;
    const first = `${key}-01`;
    const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const days: MiniDay[] = [];
    for (let day = 1; day <= length; day += 1) {
      const iso = addDays(first, day - 1);
      const h = getRocHoliday(year, month, day, overrides);
      const dow = weekdayOf(iso);
      days.push({
        iso,
        day,
        holiday: h.isHoliday && !h.isMakeupWorkday,
        workday: h.isMakeupWorkday,
        weekend: !h.isMakeupWorkday && (dow === 0 || dow === 6),
        entries: entriesByDay.get(iso)?.length ?? 0,
      });
    }
    return { key, leadBlanks: (weekdayOf(first) - firstDow + 7) % 7, days };
  });
