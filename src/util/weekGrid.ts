import { addDays, weekdayOf } from "../event/dateMath";

/**
 * Where a month grid starts: the date on or before the 1st of the month that
 * falls on `firstDow` (0 = Sunday, 1 = Monday). Pure date-string arithmetic, so
 * it never depends on the shared moment locale's own idea of the week.
 */
export const gridStartIso = (monthFirstIso: string, firstDow: number): string =>
  addDays(monthFirstIso, -((weekdayOf(monthFirstIso) - firstDow + 7) % 7));

/**
 * How many week rows a month grid has: six when `fixed`, otherwise only the
 * rows from the first-column day on or before the 1st to the month's last day.
 */
export const gridRowCount = (monthFirstIso: string, firstDow: number, fixed: boolean): number => {
  if (fixed) return 6;
  const [y, m] = monthFirstIso.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const leadIn = (weekdayOf(monthFirstIso) - firstDow + 7) % 7;
  return Math.ceil((leadIn + daysInMonth) / 7);
};

/** Which cell of a grid row is its Monday: the day a row's week number and weekly note follow. */
export const mondayColumn = (firstDow: number): number => (1 - firstDow + 7) % 7;
