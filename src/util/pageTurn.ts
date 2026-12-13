import { gridStartIso } from "./weekGrid";

export type ViewMode = "week" | "month" | "year";

/** Which way the grid moved between two renders, which decides its entry animation. */
export type PageTurn = "next" | "prev" | "zoom" | null;

/**
 * Compare what the grid showed before with what it shows now.
 *
 * `anchor` is a `YYYY-MM-DD` date, which compares correctly as a string. The
 * week view compares the week's first day (so it needs `firstDow`, 0 = Sunday),
 * the month view compares months and the year view compares years, so moving
 * to another day of the same page is not a page turn. Switching between the
 * views is a zoom, whatever the dates are.
 */
export const pageTurn = (
  before: { anchor: string; mode: ViewMode },
  after: { anchor: string; mode: ViewMode },
  firstDow = 1
): PageTurn => {
  if (before.mode !== after.mode) return "zoom";
  const page = (anchor: string): string =>
    after.mode === "week"
      ? gridStartIso(anchor, firstDow)
      : anchor.slice(0, after.mode === "month" ? 7 : 4);
  const from = page(before.anchor);
  const to = page(after.anchor);
  if (from === to) return null;
  return to > from ? "next" : "prev";
};
