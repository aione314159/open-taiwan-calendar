// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/util/__tests__/wheelNav.assert.ts
import assert from "node:assert/strict";
import { createWheelNavigator, WHEEL_COOLDOWN_MS } from "../wheelNav";
import type { WheelSample } from "../wheelNav";

const sample = (over: Partial<WheelSample>): WheelSample => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  shiftKey: false,
  time: 0,
  ...over,
});

/** Feed `count` events of `delta` on one axis, `every` ms apart, from `start`; returns the steps taken. */
const swipe = (
  nav: ReturnType<typeof createWheelNavigator>,
  axis: "deltaX" | "deltaY",
  delta: number,
  count: number,
  start: number,
  every = 16,
  extra: Partial<WheelSample> = {}
): number[] =>
  Array.from({ length: count }, (_, i) =>
    nav.feed(sample({ [axis]: delta, time: start + i * every, ...extra })).step
  ).filter((step) => step !== 0);

// One swipe of 300px total (30 events of 10) turns exactly one page, forward
assert.deepEqual(swipe(createWheelNavigator(() => false), "deltaX", 10, 30, 1000), [1]);
// The same swipe the other way goes back one page
assert.deepEqual(swipe(createWheelNavigator(() => false), "deltaX", -10, 30, 1000), [-1]);
// All 30 events arriving in the same millisecond is still one page
assert.deepEqual(swipe(createWheelNavigator(() => false), "deltaX", 10, 30, 1000, 0), [1]);
// A long inertia tail (1.6 s of events) is still one gesture
assert.deepEqual(swipe(createWheelNavigator(() => false), "deltaX", 6, 100, 1000), [1]);
// A second swipe after a pause is a second page
{
  const nav = createWheelNavigator(() => false);
  assert.deepEqual(swipe(nav, "deltaX", 10, 30, 1000), [1]);
  assert.deepEqual(swipe(nav, "deltaX", 10, 30, 3000), [1]);
}
// Too small a movement does nothing, and does not carry over a pause
{
  const nav = createWheelNavigator(() => false);
  assert.deepEqual(swipe(nav, "deltaX", 10, 4, 1000), []);
  assert.deepEqual(swipe(nav, "deltaX", 10, 4, 2000), []);
}
// Reversing direction mid-gesture starts over instead of cancelling out into a step
{
  const nav = createWheelNavigator(() => false);
  assert.deepEqual(swipe(nav, "deltaX", 10, 5, 1000), []);
  assert.deepEqual(swipe(nav, "deltaX", -10, 5, 1080), []);
}

// A plain vertical wheel is left alone by default: not consumed, so the sidebar scrolls
{
  const nav = createWheelNavigator(() => false);
  const results = Array.from({ length: 30 }, (_, i) => nav.feed(sample({ deltaY: 40, time: 1000 + i * 16 })));
  assert.equal(results.every((r) => !r.consumed && r.step === 0), true);
}
// With the setting on, the same events turn one page
assert.deepEqual(swipe(createWheelNavigator(() => true), "deltaY", 40, 30, 1000), [1]);
// The setting is read live
{
  let enabled = false;
  const nav = createWheelNavigator(() => enabled);
  assert.deepEqual(swipe(nav, "deltaY", 40, 5, 1000), []);
  enabled = true;
  assert.deepEqual(swipe(nav, "deltaY", 40, 5, 5000), [1]);
}
// Shift plus a vertical wheel works without the setting
assert.deepEqual(swipe(createWheelNavigator(() => false), "deltaY", 40, 30, 1000, 16, { shiftKey: true }), [1]);
// Scrolling down moves forward and scrolling up moves back
assert.deepEqual(swipe(createWheelNavigator(() => true), "deltaY", -40, 30, 1000), [-1]);
// A mostly sideways event is a swipe even with a little vertical drift
{
  const nav = createWheelNavigator(() => false);
  const result = nav.feed(sample({ deltaX: 80, deltaY: 5, time: 1000 }));
  assert.deepEqual(result, { consumed: true, step: 1 });
}
// A mostly vertical event with sideways drift is plain scrolling
{
  const nav = createWheelNavigator(() => false);
  assert.deepEqual(nav.feed(sample({ deltaX: 5, deltaY: 80, time: 1000 })), { consumed: false, step: 0 });
}
// Line-based wheels (deltaMode 1) are scaled so one notch is enough
assert.deepEqual(swipe(createWheelNavigator(() => true), "deltaY", 4, 1, 1000, 16, { deltaMode: 1 }), [1]);
// Discrete notches further apart than the cooldown each turn a page
{
  const nav = createWheelNavigator(() => true);
  const first = nav.feed(sample({ deltaY: 100, time: 1000 })).step;
  const tooSoon = nav.feed(sample({ deltaY: 100, time: 1000 + WHEEL_COOLDOWN_MS / 2 })).step;
  const later = nav.feed(sample({ deltaY: 100, time: 1000 + WHEEL_COOLDOWN_MS + 400 })).step;
  assert.deepEqual([first, tooSoon, later], [1, 0, 1]);
}

console.log("wheelNav: all assertions passed");
