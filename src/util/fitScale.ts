/**
 * One implementation of "scale the content to fit its container".
 *
 * There used to be two. The floating panel had the fixed version (measured
 * sizes + ResizeObserver); the sidebar was still on the old one, with 400/450
 * hard-coded and only called from onResize/onOpen — so the sidebar's content
 * got clipped off on the right. This is the single home of the fixed version.
 *
 * It imports only the layout-tier thresholds (itself dependency free), so any
 * layer can use it and it can never take part in an import cycle.
 */
import { nextTier } from "./layoutTier";
import type { LayoutTier } from "./layoutTier";

export interface FitScaleOptions {
  /**
   * Whether the content may be scaled beyond its natural size.
   * false (the default) -> shrink only: the content never overflows, but it is
   * never enlarged either.
   * true -> scale up proportionally to fill a container that is big enough.
   */
  allowUpscale?: boolean;
  /**
   * Vertical alignment of the content inside the container.
   * "center" (the default) -> for the floating panel: its size hugs the
   *   content, so centring is the right answer.
   * "top" -> for the sidebar: it is tall and narrow, so the ratio is decided by
   *   the width and the height is necessarily left over. Centring splits that
   *   leftover height evenly above and below, leaving a large gap at the top.
   */
  align?: "center" | "top";
  /**
   * "width" scales by the width alone and sizes the container to the scaled
   * content's height, so whatever comes after the container in the page sits
   * right under the content. Without it the container keeps its own height
   * (the sidebar's full height) and pushes everything after it out of view.
   */
  fitBy?: "both" | "width";
  /**
   * Switch to the wide layout when there is room (see layoutTier.ts). From the
   * wide tier up the content stops being enlarged: it gets the container's own
   * width (the `is-wide` class on the content element says so, the stylesheet
   * does the sizing) and keeps its type size. Below the threshold nothing
   * changes.
   */
  tiers?: {
    /**
     * The element whose width decides the tier. Defaults to the container; the
     * sidebar passes the whole view, because in the side-by-side layout the
     * container is only the calendar's half and would flip the tier back.
     */
    source?: HTMLElement;
    onChange?: (tier: LayoutTier) => void;
  };
}

export interface FitScaleController {
  /** Recompute immediately (call this after a settings change) */
  update(): void;
  /** Stop observing and detach */
  destroy(): void;
}

/**
 * Scale the content proportionally to the container's visible size.
 *
 * - The content size is **measured** with offsetWidth/offsetHeight. When a
 *   hard-coded constant is larger than the real content, the difference turns
 *   into invisible padding that squeezes the calendar down. offset* is not
 *   affected by transform, so it stays safe to re-measure on every pass.
 * - The container's usable size has to have its padding subtracted.
 * - Take the smaller of the width and height ratios: keeps the aspect ratio and
 *   avoids clipping.
 * - The ResizeObserver watches the container *and* the content: switching
 *   between the month and year views changes the content's own height, and the
 *   ratio has to be recomputed when it does.
 *
 * WARNING: contentEl's width must be a fixed value, never max-content — a
 *   grid under max-content has no upper bound to settle on, and the measured
 *   ratio goes with it (the same note is on .otc-floating-scale in styles.css).
 */
export const fitScale = (
  containerEl: HTMLElement,
  contentEl: HTMLElement,
  options: FitScaleOptions = {}
): FitScaleController => {
  const alignTop = options.align === "top";
  /**
   * Alignment is set here in one place rather than being overridden by two
   * separate stylesheets.
   *
   * transform-origin has to change together with align. If the container alone
   * is switched to flex-start and the origin is left at center, scale() still
   * uses the element's centre as its reference, so after scaling the visual top
   * of the content drops by (1 - ratio) x contentHeight / 2 and the gap is
   * still there. That half-fixed state is the most common way this bug comes
   * back.
   */
  containerEl.style.alignItems = alignTop ? "flex-start" : "center";
  contentEl.style.transformOrigin = alignTop ? "top center" : "center center";

  let tier: LayoutTier = "narrow";
  const innerWidth = (el: HTMLElement): number => {
    const box = getComputedStyle(el);
    return el.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
  };

  const update = (): void => {
    if (options.tiers) {
      const width = innerWidth(options.tiers.source ?? containerEl);
      // A container that has not been laid out yet reports 0; stay where we are
      const next = width > 0 ? nextTier(tier, width) : tier;
      if (next !== tier) {
        tier = next;
        // Before the content is measured below: the class changes its width
        contentEl.classList.toggle("is-wide", tier !== "narrow");
        options.tiers.onChange?.(tier);
      }
    }
    const contentWidth = contentEl.offsetWidth;
    const contentHeight = contentEl.offsetHeight;
    if (contentWidth <= 0 || contentHeight <= 0) return;
    const style = getComputedStyle(containerEl);
    const paddingX =
      parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const paddingY =
      parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const availWidth = containerEl.clientWidth - paddingX;
    const byWidth = options.fitBy === "width";
    const availHeight = containerEl.clientHeight - paddingY;
    if (availWidth <= 0 || (!byWidth && availHeight <= 0)) return;
    const fitRatio = byWidth
      ? availWidth / contentWidth
      : Math.min(availWidth / contentWidth, availHeight / contentHeight);
    // Shrinking always applies (that is what guarantees no overflow); only
    // enlarging is gated by allowUpscale
    const ratio =
      options.allowUpscale && tier === "narrow" ? fitRatio : Math.min(1, fitRatio);
    contentEl.style.transform = `scale(${ratio})`;
    if (byWidth) {
      // Same value on a repeat call, so the observer this triggers settles
      const height = `${Math.ceil(contentHeight * ratio + paddingY)}px`;
      if (containerEl.style.height !== height) containerEl.style.height = height;
    }
  };

  // Updated on the next frame: resizing the container from inside the
  // callback (fitBy "width") would otherwise report a ResizeObserver loop
  let frame = 0;
  const observer = new ResizeObserver(() => {
    window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(update);
  });
  observer.observe(containerEl);
  observer.observe(contentEl);
  if (options.tiers?.source) observer.observe(options.tiers.source);
  update();

  return {
    update,
    destroy: () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    },
  };
};
