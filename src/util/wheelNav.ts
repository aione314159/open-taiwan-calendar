/**
 * Turns a stream of wheel events over the month grid into "go one page".
 *
 * A trackpad swipe is not one event but dozens, followed by a tail of inertia
 * that can run for a second, so reacting to each event would fly through half a
 * year. The navigator adds up the movement of one gesture, steps once when it
 * passes a threshold, and then ignores the rest of that gesture: it stays locked
 * until both the cooldown has passed and the stream has gone quiet.
 *
 * Pure and free of the DOM, so the timing rules can be checked under node.
 */

/** Accumulated movement, in pixels, that counts as "turn the page". */
export const WHEEL_STEP_THRESHOLD = 60;
/** After a page turn, the least time before another can start. */
export const WHEEL_COOLDOWN_MS = 250;
/** A pause this long between events means the gesture has ended. */
export const WHEEL_GESTURE_GAP_MS = 150;

const LINE_HEIGHT_PX = 16;
const PAGE_HEIGHT_PX = 100;

export interface WheelSample {
  deltaX: number;
  deltaY: number;
  /** `WheelEvent.deltaMode`: 0 pixels, 1 lines, 2 pages. */
  deltaMode: number;
  shiftKey: boolean;
  /** Milliseconds, any monotonic clock; only differences are used. */
  time: number;
}

export interface WheelResult {
  /** The event belongs to this feature, so its default (scrolling) should be cancelled. */
  consumed: boolean;
  /** +1 next page, -1 previous page, 0 stay. */
  step: -1 | 0 | 1;
}

const IGNORED: WheelResult = { consumed: false, step: 0 };

export interface WheelNavigator {
  feed: (sample: WheelSample) => WheelResult;
  reset: () => void;
}

/**
 * @param verticalEnabled whether a plain vertical wheel (no Shift) turns pages.
 *   Read on every event so a settings change applies at once.
 */
export const createWheelNavigator = (verticalEnabled: () => boolean): WheelNavigator => {
  let accumulated = 0;
  let lastEventAt = -Infinity;
  let lockedUntil = -Infinity;
  let locked = false;

  const reset = (): void => {
    accumulated = 0;
    lastEventAt = -Infinity;
    lockedUntil = -Infinity;
    locked = false;
  };

  const feed = (sample: WheelSample): WheelResult => {
    const unit = sample.deltaMode === 1 ? LINE_HEIGHT_PX : sample.deltaMode === 2 ? PAGE_HEIGHT_PX : 1;
    const dx = sample.deltaX * unit;
    const dy = sample.deltaY * unit;

    // Which part of the movement drives the page: sideways always does; the
    // vertical part only with Shift held or the setting on. A mostly-vertical
    // event with neither is plain scrolling and is left completely alone.
    let delta: number;
    if (Math.abs(dx) > Math.abs(dy)) delta = dx;
    else if (sample.shiftKey || verticalEnabled()) delta = dy;
    else return IGNORED;
    if (delta === 0) return IGNORED;

    const sinceLast = sample.time - lastEventAt;
    lastEventAt = sample.time;

    if (locked) {
      // Still the same gesture (or its inertia) until the stream pauses and the
      // cooldown is over; swallow it so the page underneath does not scroll
      if (sample.time < lockedUntil || sinceLast <= WHEEL_GESTURE_GAP_MS) {
        return { consumed: true, step: 0 };
      }
      locked = false;
      accumulated = 0;
    } else if (sinceLast > WHEEL_GESTURE_GAP_MS || Math.sign(delta) !== Math.sign(accumulated)) {
      // A new gesture, or one that reversed direction: start counting afresh
      accumulated = 0;
    }

    accumulated += delta;
    if (Math.abs(accumulated) < WHEEL_STEP_THRESHOLD) return { consumed: true, step: 0 };

    const step = accumulated > 0 ? 1 : -1;
    accumulated = 0;
    locked = true;
    lockedUntil = sample.time + WHEEL_COOLDOWN_MS;
    return { consumed: true, step };
  };

  return { feed, reset };
};
