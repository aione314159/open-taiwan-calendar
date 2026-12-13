import assert from "node:assert/strict";
import { collectDue, reminderCandidates } from "../../reminder/due";
import { parseNaturalLanguage } from "../parseNaturalLanguage";
import {
  expandEvents,
  occurrenceStart,
  occurrenceStarts,
  occurrencesOn,
  reminderKey,
} from "../recurrence";
import { inspectEvent, sanitizeEvent, toFrontmatterEntry } from "../sanitize";
import { eventsOnDate, hasEventInMonth } from "../store";
import { selectUpcoming } from "../upcoming";
import type { CalendarEvent, RepeatFreq } from "../types";

const make = (
  id: string,
  start: string,
  freq: RepeatFreq,
  extra: Partial<CalendarEvent> = {}
): CalendarEvent => ({
  id,
  title: id,
  start,
  end: start,
  color: "#3d5a80",
  reminder: null,
  createdAt: "2026-12-14T00:00:00.000Z",
  done: false,
  repeat: { freq },
  ...extra,
});

// ---- occurrence dates ----
const weekly = make("w", "2026-12-16", "weekly");
assert.deepEqual(occurrenceStarts(weekly, "2026-12-16", "2027-01-06"), [
  "2026-12-16", "2026-12-23", "2026-12-30", "2027-01-06",
]);
// 12/23 and 12/30 are on the calendar, nothing earlier than the start
assert.deepEqual(occurrenceStarts(weekly, "2026-12-01", "2026-12-15"), []);
assert.equal(eventsOnDate([weekly], "2026-12-23").length, 1);
assert.equal(eventsOnDate([weekly], "2026-12-24").length, 0);

// Monthly on the 31st: short months land on their last day, long months recover
const monthly = make("m", "2027-01-31", "monthly");
assert.equal(occurrenceStart("2027-01-31", "monthly", 1), "2027-02-28");
assert.equal(occurrenceStart("2027-01-31", "monthly", 2), "2027-03-31");
assert.equal(occurrenceStart("2027-01-31", "monthly", 3), "2027-04-30");
assert.equal(occurrenceStart("2027-01-31", "monthly", 13), "2028-02-29");
assert.deepEqual(occurrenceStarts(monthly, "2027-02-01", "2027-03-31"), ["2027-02-28", "2027-03-31"]);
assert.equal(eventsOnDate([monthly], "2027-02-28").length, 1);
assert.equal(eventsOnDate([monthly], "2027-02-27").length, 0);
// December rolls into the next year
assert.equal(occurrenceStart("2026-11-15", "monthly", 2), "2027-01-15");

// Yearly Feb 29 lands on Feb 28 in a common year and Feb 29 in a leap year
assert.equal(occurrenceStart("2028-02-29", "yearly", 1), "2029-02-28");
assert.equal(occurrenceStart("2028-02-29", "yearly", 4), "2032-02-29");

// `until` stops a series (inclusive of a start on that day)
const bounded = make("u", "2026-12-16", "weekly", { repeat: { freq: "weekly", until: "2027-01-15" } });
assert.equal(eventsOnDate([bounded], "2027-01-13").length, 1);
assert.equal(eventsOnDate([bounded], "2027-01-20").length, 0);
assert.deepEqual(occurrenceStarts(bounded, "2027-01-01", "2027-02-28"), ["2027-01-06", "2027-01-13"]);

// A multi-day series: an occurrence that began before the range still shows
const trip = make("t", "2026-12-14", "weekly", { end: "2026-12-16" });
assert.deepEqual(occurrenceStarts(trip, "2026-12-22", "2026-12-22"), ["2026-12-21"]);
assert.equal(occurrencesOn(trip, "2026-12-22")[0].end, "2026-12-23");
// Far from the start the jump-ahead still finds the right ones
assert.deepEqual(occurrenceStarts(weekly, "2030-01-01", "2030-01-09"), ["2030-01-02", "2030-01-09"]);
assert.equal(hasEventInMonth([monthly], "2027-02"), true);
assert.equal(hasEventInMonth([monthly], "2027-01"), true);
assert.equal(hasEventInMonth([monthly], "2026-12"), false);

// Ordinary entries pass through expandEvents untouched
const plain: CalendarEvent = { ...weekly, id: "p", repeat: undefined };
assert.deepEqual(expandEvents([plain], "2026-12-01", "2026-12-31"), [plain]);
assert.deepEqual(expandEvents([plain], "2027-01-01", "2027-01-31"), []);

// ---- done is per occurrence ----
const withDone = make("d", "2026-12-16", "weekly", { doneDates: ["2026-12-23"] });
assert.equal(occurrencesOn(withDone, "2026-12-23")[0].done, true);
assert.equal(occurrencesOn(withDone, "2026-12-30")[0].done, false);

// ---- storage: OLD entries unchanged, NEW entries round-trip ----
const oldRaw = {
  id: "o", title: "old", start: "2026-12-21", end: "2026-12-21", color: "#3d5a80",
  remindDaysBefore: [1, 0], remindTime: "09:00", createdAt: "2026-12-01T00:00:00.000Z",
};
const oldEvent = sanitizeEvent(oldRaw) as CalendarEvent;
assert.equal(oldEvent.repeat, undefined);
assert.equal("repeat" in oldEvent, false);
assert.equal(JSON.stringify(toFrontmatterEntry(oldEvent)), JSON.stringify(oldRaw));

const raw = {
  id: "n", title: "weekly", start: "2026-12-16", end: "2026-12-16", color: "#3d5a80",
  createdAt: "2026-12-01T00:00:00.000Z", repeat: "weekly", repeatUntil: "2027-01-15",
  doneDates: ["2026-12-23"],
};
const parsed = sanitizeEvent(raw) as CalendarEvent;
assert.deepEqual(parsed.repeat, { freq: "weekly", until: "2027-01-15" });
assert.deepEqual(parsed.doneDates, ["2026-12-23"]);
assert.equal(parsed.done, false);
const written = toFrontmatterEntry(parsed);
assert.equal(written.repeat, "weekly");
assert.equal(written.repeatUntil, "2027-01-15");
assert.deepEqual(written.doneDates, ["2026-12-23"]);
assert.deepEqual(sanitizeEvent(written), parsed);
assert.equal(JSON.stringify(toFrontmatterEntry(sanitizeEvent(written) as CalendarEvent)), JSON.stringify(written));
// No repeat fields leak onto an entry that has none
assert.equal(Object.keys(toFrontmatterEntry(oldEvent)).some((k) => /repeat|doneDates/.test(k)), false);
// Open-ended series writes no repeatUntil
assert.equal("repeatUntil" in toFrontmatterEntry(sanitizeEvent({ ...raw, repeatUntil: undefined, doneDates: undefined }) as CalendarEvent), false);

// ---- bad input is ignored, not fatal ----
let res = inspectEvent({ ...raw, repeat: "daily" });
assert.equal(res.event?.repeat, undefined);
assert.equal(res.repeatIgnored, true);
res = inspectEvent({ ...raw, repeatUntil: "2026-01-01" });
assert.equal(res.event?.repeat, undefined);
assert.equal(res.repeatIgnored, true);
res = inspectEvent({ ...raw, doneDates: ["2026-12-23", "garbage"] });
assert.deepEqual(res.event?.doneDates, ["2026-12-23"]);
assert.equal(res.repeatIgnored, true);
assert.equal(inspectEvent({ ...oldRaw }).repeatIgnored, false);

// ---- reminders: a yearly 09:00 reminder rings once next year, not twice ----
const birthday = make("b", "2026-12-20", "yearly", {
  reminder: { offsets: [0], time: "09:00" },
});
const state: Record<string, string> = {};
const noSnooze = () => false;
// Year one, 09:01 on the day: fires and is recorded
let day = "2026-12-20";
let due = collectDue(reminderCandidates([birthday], day), state, day, "09:01", noSnooze);
assert.equal(due.length, 1);
assert.equal(due[0].key, "b@2026-12-20#0");
state[due[0].key] = day;
// Same day again: nothing
assert.equal(collectDue(reminderCandidates([birthday], day), state, day, "09:30", noSnooze).length, 0);
// Before 09:00 next year: nothing yet
day = "2027-12-20";
assert.equal(collectDue(reminderCandidates([birthday], day), state, day, "08:59", noSnooze).length, 0);
// 09:01 next year: fires exactly once, under a key that carries the date
due = collectDue(reminderCandidates([birthday], day), state, day, "09:01", noSnooze);
assert.equal(due.length, 1);
assert.equal(due[0].key, "b@2027-12-20#0");
state[due[0].key] = day;
assert.equal(collectDue(reminderCandidates([birthday], day), state, day, "09:02", noSnooze).length, 0);
// The same series with the OLD id-only key would have been silenced; this shows why
assert.notEqual(reminderKey(birthday, 0), `b#0`);
// An ordinary entry keeps the key it always had
assert.equal(reminderKey(plain, 1), "p#1");
// Lead time: a reminder 3 days before an occurrence
const lead = make("l", "2026-12-30", "monthly", { reminder: { offsets: [3], time: "08:00" } });
assert.equal(collectDue(reminderCandidates([lead], "2027-01-27"), {}, "2027-01-27", "08:00", noSnooze).length, 1);
assert.equal(collectDue(reminderCandidates([lead], "2027-01-26"), {}, "2027-01-26", "23:59", noSnooze).length, 0);
// A done occurrence does not fire; the next one does
const doneFirst = make("df", "2026-12-20", "weekly", {
  reminder: { offsets: [0], time: "09:00" },
  doneDates: ["2026-12-20"],
});
assert.equal(collectDue(reminderCandidates([doneFirst], "2026-12-20"), {}, "2026-12-20", "10:00", noSnooze).length, 0);
assert.equal(collectDue(reminderCandidates([doneFirst], "2026-12-27"), {}, "2026-12-27", "10:00", noSnooze).length, 1);
// An ordinary one-off behaves as before
const oneOff: CalendarEvent = { ...plain, reminder: { offsets: [1, 0], time: "09:00" }, start: "2026-12-21", end: "2026-12-21" };
assert.equal(collectDue([oneOff], {}, "2026-12-20", "09:00", noSnooze).length, 1);
assert.equal(collectDue([oneOff], { "p#1": "2026-12-20" }, "2026-12-20", "09:00", noSnooze).length, 0);

// ---- the coming-up list sees the occurrences ----
const sel = selectUpcoming([weekly], { today: "2026-12-14", gridYear: 2026, range: "30d", limit: 0 });
assert.deepEqual(sel.ahead.map((e) => e.start), ["2026-12-16", "2026-12-23", "2026-12-30", "2027-01-06"]);
assert.equal(sel.past.length, 0);

// ---- sentences ----
let p = parseNaturalLanguage("每週三 開會", "2026-12-14");
assert.equal(p.repeat, "weekly");
assert.equal(p.start, "2026-12-16");
assert.equal(p.title, "開會");
p = parseNaturalLanguage("每月 5 號 繳費", "2026-12-14");
assert.equal(p.repeat, "monthly");
assert.equal(p.start, "2027-01-05");
assert.equal(p.title, "繳費");
p = parseNaturalLanguage("每年 3/5 生日", "2026-12-14");
assert.equal(p.repeat, "yearly");
assert.equal(p.start, "2027-03-05");
assert.equal(p.title, "生日");
p = parseNaturalLanguage("每年 結婚紀念日", "2026-12-14");
assert.equal(p.repeat, "yearly");
assert.equal(p.title, "結婚紀念日");
p = parseNaturalLanguage("every Monday standup", "2026-12-14");
assert.equal(p.repeat, "weekly");
assert.equal(p.start, "2026-12-14");
assert.equal(parseNaturalLanguage("週三開會", "2026-12-14").repeat, undefined);

console.log("recurrence.assert: ok");
