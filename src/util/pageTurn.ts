export type ViewMode = "month" | "year";

/** Which way the grid moved between two renders, which decides its entry animation. */
export type PageTurn = "next" | "prev" | "zoom" | null;

/**
 * Compare what the grid showed before with what it shows now.
 *
 * `anchor` is a `YYYY-MM-DD` date, which compares correctly as a string. The
 * month view compares months and the year view compares years, so moving to
 * another day of the same month is not a page turn. Switching between the two
 * views is a zoom, whatever the dates are.
 */
export const pageTurn = (
  before: { anchor: string; mode: ViewMode },
  after: { anchor: string; mode: ViewMode }
): PageTurn => {
  if (before.mode !== after.mode) return "zoom";
  const length = after.mode === "month" ? 7 : 4;
  const from = before.anchor.slice(0, length);
  const to = after.anchor.slice(0, length);
  if (from === to) return null;
  return to > from ? "next" : "prev";
};
