import assert from "node:assert/strict";
import { beginEventDrag, dropRange, endEventDrag, EVENT_DRAG_TYPE, isEventDrag } from "../eventDrag";
import type { CalendarEvent } from "../../event/types";

const trip = {
  id: "trip",
  title: "trip",
  start: "2026-10-24",
  end: "2026-11-01",
} as CalendarEvent;

// Only this plugin's own drag type is accepted: external text and files are ignored
assert.equal(isEventDrag(["text/plain"]), false);
assert.equal(isEventDrag(["Files"]), false);
assert.equal(isEventDrag(undefined), false);
assert.equal(isEventDrag(["text/plain", EVENT_DRAG_TYPE]), true);

// The drag carries only the id
const data = new Map<string, string>();
const transfer = {
  setData: (type: string, value: string) => data.set(type, value),
  effectAllowed: "",
} as unknown as DataTransfer;
beginEventDrag(trip, transfer);
assert.deepEqual([...data.entries()], [[EVENT_DRAG_TYPE, "trip"]]);

// A nine-day entry hints nine days from the hovered cell; a drop elsewhere shifts the range
assert.equal(dropRange("2026-10-26").length, 9);
assert.equal(dropRange("2026-10-26")[8], "2026-11-03");
endEventDrag();
assert.deepEqual(dropRange("2026-10-26"), ["2026-10-26"]);

console.log("eventDrag.assert: ok");
