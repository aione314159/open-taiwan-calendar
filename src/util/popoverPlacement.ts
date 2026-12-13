/** Gap kept between the card and the edge of the container it must stay inside. */
export const EDGE = 8;
/** Gap between the anchor row and the card. */
const GAP = 4;

/**
 * Where the card goes, as `left` / `top` in viewport pixels.
 *
 * Below the anchor when it fits, otherwise above, otherwise clamped to the
 * container. Pure so it can be asserted without a DOM.
 */
export const placePopover = (
  anchor: { left: number; top: number; bottom: number },
  size: { width: number; height: number },
  bounds: { left: number; top: number; right: number; bottom: number }
): { left: number; top: number } => {
  const maxLeft = bounds.right - EDGE - size.width;
  const left = Math.max(bounds.left + EDGE, Math.min(anchor.left, maxLeft));
  let top = anchor.bottom + GAP;
  if (top + size.height > bounds.bottom - EDGE) {
    const above = anchor.top - GAP - size.height;
    top = above >= bounds.top + EDGE ? above : Math.max(bounds.top + EDGE, bounds.bottom - EDGE - size.height);
  }
  return { left, top };
};
