/**
 * The calendar's layout tiers, by the width of the space it has.
 *
 * - narrow: the design width (400px) is scaled to fit, as the sidebar and the
 *   floating panel always did.
 * - wide: no more enlarging. The grid keeps its type size and the cells take
 *   the extra width instead.
 * - xwide: as wide, and the sidebar puts the day panel and the "coming up" list
 *   beside the calendar rather than under it.
 *
 * The thresholds live here and nowhere else (styles.css only reads the
 * resulting classes). This module imports nothing, so any layer can use it.
 */
export type LayoutTier = "narrow" | "wide" | "xwide";

/** Container width (px) at which the wide layout starts. */
export const WIDE_MIN_WIDTH = 560;
/** Container width (px) at which the side-by-side layout starts. */
export const XWIDE_MIN_WIDTH = 900;
/**
 * How far below a threshold the width has to fall before the layout goes back.
 *
 * A layout switch changes the content's height, which can add or remove the
 * view's scrollbar and with it ~15px of width. Without a margin that is enough
 * to cross the threshold again and flip the layout back, every frame.
 */
export const TIER_HYSTERESIS = 16;

/** The tier for a width, given the tier the layout is in now. */
export const nextTier = (current: LayoutTier, width: number): LayoutTier => {
  const wideAt = current === "narrow" ? WIDE_MIN_WIDTH : WIDE_MIN_WIDTH - TIER_HYSTERESIS;
  const xwideAt = current === "xwide" ? XWIDE_MIN_WIDTH - TIER_HYSTERESIS : XWIDE_MIN_WIDTH;
  if (width >= xwideAt) return "xwide";
  if (width >= wideAt) return "wide";
  return "narrow";
};
