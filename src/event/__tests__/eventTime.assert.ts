import assert from "node:assert/strict";
import { formatEventTime, formatRowTime } from "../eventTime";
import { parseNaturalLanguage } from "../parseNaturalLanguage";
import { inspectEvent, readTimes, sanitizeEvent, sortEvents, toFrontmatterEntry } from "../sanitize";
import { sortForDay } from "../store";
import type { CalendarEvent } from "../types";

// crypto.randomUUID is a global in node >= 19; the sanitiser uses it for ids
const base = {
  id: "a",
  title: "Dinner",
  start: "2026-12-29",
  end: "2026-12-29",
  color: "#3d5a80",
  createdAt: "2026-12-14T00:00:00.000Z",
};

// ---- OLD format: reads back unchanged, and writes back the exact same keys ----
// Keys in the order the writer emits them
const { createdAt: baseCreated, ...baseNoCreated } = base;
const oldRaw = { ...baseNoCreated, remindDaysBefore: [1, 0], remindTime: "09:00", createdAt: baseCreated };
const oldEvent = sanitizeEvent(oldRaw) as CalendarEvent;
assert.equal(oldEvent.startTime, undefined);
assert.equal("startTime" in oldEvent, false);
assert.equal("endTime" in oldEvent, false);
assert.deepEqual(toFrontmatterEntry(oldEvent), oldRaw);
// A round trip of an old entry stays byte-identical in its keys and values
assert.equal(JSON.stringify(toFrontmatterEntry(oldEvent)), JSON.stringify(oldRaw));
// An untimed entry with no reminder, too
const plainRaw = { ...base };
assert.equal(
  JSON.stringify(toFrontmatterEntry(sanitizeEvent(plainRaw) as CalendarEvent)),
  JSON.stringify(plainRaw)
);
// Editing the title of an untimed entry adds no time fields
const edited = { ...oldEvent, title: "Dinner 2" };
assert.equal(Object.keys(toFrontmatterEntry(edited)).some((k) => /Time$/.test(k) && k !== "remindTime"), false);

// ---- NEW format: round trip ----
const timedRaw = { ...base, startTime: "18:00", endTime: "20:00" };
const timed = sanitizeEvent(timedRaw) as CalendarEvent;
assert.equal(timed.startTime, "18:00");
assert.equal(timed.endTime, "20:00");
const out = toFrontmatterEntry(timed);
assert.equal(out.startTime, "18:00");
assert.equal(out.endTime, "20:00");
assert.deepEqual(sanitizeEvent(out), timed);
assert.deepEqual(toFrontmatterEntry(sanitizeEvent(out) as CalendarEvent), out);

// ---- Invalid values are ignored and reported ----
let res = inspectEvent({ ...base, startTime: "25:99" });
assert.equal(res.event?.startTime, undefined);
assert.equal(res.timeIgnored, true);
assert.equal(res.event?.start, "2026-12-29");
// A wrong-typed value too (YAML may hand back a number)
assert.equal(inspectEvent({ ...base, startTime: 1080 }).timeIgnored, true);
// Absent / empty is not a problem
assert.equal(inspectEvent({ ...base }).timeIgnored, false);
assert.equal(inspectEvent({ ...base, startTime: "" }).timeIgnored, false);
// Single day: end before start drops the end only
res = inspectEvent({ ...base, startTime: "20:00", endTime: "18:00" });
assert.equal(res.event?.startTime, "20:00");
assert.equal(res.event?.endTime, undefined);
assert.equal(res.timeIgnored, true);
// Multi-day: the end time belongs to the last day, no comparison
assert.deepEqual(readTimes({ startTime: "20:00", endTime: "09:00" }, "2026-12-29", "2026-12-31"), {
  startTime: "20:00",
  endTime: "09:00",
  ignored: false,
});

// ---- Ordering: all-day first, then by start time; untimed order unchanged ----
const mk = (id: string, startTime: string | undefined, createdAt: string): CalendarEvent => ({
  ...(oldEvent as CalendarEvent),
  id,
  startTime,
  createdAt,
  ...(startTime === undefined ? {} : {}),
});
const e0900 = mk("t0900", "09:00", "2026-12-14T03:00:00Z");
const eAllDay = mk("allday", undefined, "2026-12-14T02:00:00Z");
const e1400 = mk("t1400", "14:00", "2026-12-14T01:00:00Z");
assert.deepEqual(sortEvents([e0900, eAllDay, e1400]).map((e) => e.id), ["allday", "t0900", "t1400"]);
assert.deepEqual(sortForDay([e1400, e0900, eAllDay], "2026-12-29").map((e) => e.id), ["allday", "t0900", "t1400"]);
// Untimed entries keep their incoming order exactly
const u1 = mk("u1", undefined, "2026-12-14T05:00:00Z");
const u2 = mk("u2", undefined, "2026-12-14T04:00:00Z");
assert.deepEqual(sortForDay([u1, u2], "2026-12-29").map((e) => e.id), ["u1", "u2"]);
// A timed multi-day entry counts as all-day on its later days
const multi = { ...e1400, id: "multi", start: "2026-12-28", end: "2026-12-30" };
assert.deepEqual(sortForDay([e0900, multi], "2026-12-29").map((e) => e.id), ["multi", "t0900"]);

// ---- Display ----
assert.equal(formatEventTime(timed), "18:00–20:00");
assert.equal(formatEventTime(oldEvent), "");
assert.equal(formatRowTime(oldEvent), "🔔 09:00");
assert.equal(formatRowTime({ ...timed, reminder: { offsets: [0], time: "17:00" } }), "18:00–20:00 🔔 17:00");
assert.equal(formatRowTime({ ...timed, reminder: { offsets: [0], time: "18:00" } }), "18:00–20:00 🔔");
assert.equal(formatRowTime({ ...timed, reminder: null }), "18:00–20:00");

// ---- The sentence: time is the start time, title is clean ----
const parsed = parseNaturalLanguage("12/29 晚上六點聚餐", "2026-12-14");
assert.equal(parsed.time, "18:00");
assert.equal(parsed.title, "聚餐");
assert.equal(parsed.start, "2026-12-29");

console.log("eventTime.assert: ok");
