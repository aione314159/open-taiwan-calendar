import { addDays, weekdayOf } from "../event/dateMath";

/**
 * Where a month grid starts: the date on or before the 1st of the month that
 * falls on `firstDow` (0 = Sunday, 1 = Monday). Pure date-string arithmetic, so
 * it never depends on the shared moment locale's own idea of the week.
 */
export const gridStartIso = (monthFirstIso: string, firstDow: number): string =>
  addDays(monthFirstIso, -((weekdayOf(monthFirstIso) - firstDow + 7) % 7));

/** Which cell of a grid row is its Monday: the day a row's week number and weekly note follow. */
export const mondayColumn = (firstDow: number): number => (1 - firstDow + 7) % 7;
