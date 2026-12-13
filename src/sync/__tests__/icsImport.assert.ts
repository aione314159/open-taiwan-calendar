import assert from "node:assert/strict";
import type { CalendarEvent } from "../../event/types";
import { serializeCalendar } from "../icsExport";
import { parseIcs, readRrule } from "../icsImport";
import { planImport } from "../icsPlan";
import type { PlanOptions } from "../icsPlan";
import { foldLine } from "../icsText";

const ZONE = "Asia/Taipei";
const NOW = new Date(Date.UTC(2026, 11, 14, 8, 0, 0));
const plan = (events: ReturnType<typeof parseIcs>["events"], existing: CalendarEvent[] = [], extra: Partial<PlanOptions> = {}) => {
  let n = 0;
  return planImport(events, {
    existing,
    reminderColor: "#e07a5f",
    eventColor: "#3d5a80",
    untitled: "(untitled)",
    maxDays: 62,
    makeId: () => `id-${(n += 1)}`,
    now: "2026-12-14T00:00:00.000Z",
    ...extra,
  });
};
const doc = (...events: string[]): string =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//example.com//EN", ...events, "END:VCALENDAR", ""].join("\r\n");
const vevent = (...lines: string[]): string => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");

// ---- three all-day events from an outside file: all new, then all "exists" ----
const three = doc(
  vevent("UID:a@example.com", "DTSTART;VALUE=DATE:20261229", "DTEND;VALUE=DATE:20261230", "SUMMARY:One"),
  vevent("UID:b@example.com", "DTSTART;VALUE=DATE:20261230", "DTEND;VALUE=DATE:20261231", "SUMMARY:Two"),
  vevent("UID:c@example.com", "DTSTART;VALUE=DATE:20261231", "SUMMARY:Three")
);
const parsed = parseIcs(three, { zone: ZONE });
assert.equal(parsed.fatal, undefined);
assert.equal(parsed.events.length, 3);
assert.deepEqual(parsed.events.map((e) => [e.start, e.end, e.allDay]), [
  ["2026-12-29", "2026-12-29", true],
  ["2026-12-30", "2026-12-30", true],
  ["2026-12-31", "2026-12-31", true], // no DTEND: one day
]);
const first = plan(parsed.events);
assert.deepEqual(first.map((r) => r.status), ["new", "new", "new"]);
assert.deepEqual(first.map((r) => r.event.uid), ["a@example.com", "b@example.com", "c@example.com"]);
const stored = first.map((r) => r.event);
assert.deepEqual(plan(parsed.events, stored).map((r) => r.status), ["exists", "exists", "exists"]);

// ---- a changed title is an update of the same entry, not a second one ----
const renamed = parseIcs(three.replace("SUMMARY:Two", "SUMMARY:Two renamed"), { zone: ZONE });
const again = plan(renamed.events, stored);
assert.deepEqual(again.map((r) => r.status), ["exists", "update", "exists"]);
assert.equal(again[1].event.id, stored[1].id);
assert.equal(again[1].event.title, "Two renamed");
assert.equal(again[1].previous?.title, "Two");

// ---- export then import: everything is "exists", and a fresh import reproduces the entries ----
const mine: CalendarEvent[] = [
  { id: "r1", title: "Dentist, 2nd; visit " + String.fromCharCode(92) + " bring card", start: "2026-12-29", end: "2026-12-29", color: "#e07a5f", createdAt: "x", done: true, reminder: { offsets: [1, 0], time: "09:00" }, category: "health" },
  { id: "t1", title: "Trip", start: "2026-12-20", end: "2026-12-28", color: "#3d5a80", createdAt: "x", done: false, reminder: null },
  { id: "w1", title: "Standup", start: "2026-12-14", end: "2026-12-14", color: "#3d5a80", createdAt: "x", done: false, reminder: { offsets: [0], time: "08:30" }, repeat: { freq: "weekly", until: "2027-03-01" }, doneDates: ["2026-12-14"] },
  { id: "m1", title: "Rent", start: "2026-12-31", end: "2026-12-31", color: "#3d5a80", createdAt: "x", done: false, reminder: null, repeat: { freq: "monthly" } },
  { id: "y1", title: "Birthday", start: "2027-02-28", end: "2027-02-28", color: "#3d5a80", createdAt: "x", done: false, reminder: { offsets: [7, 1, 0], time: "10:15" }, repeat: { freq: "yearly" } },
];
const exported = serializeCalendar(mine, { now: NOW });
const back = parseIcs(exported, { zone: ZONE });
assert.equal(back.fatal, undefined);
assert.equal(back.problems.length, 0);
assert.deepEqual(plan(back.events, mine).map((r) => r.status), ["exists", "exists", "exists", "exists", "exists"]);
const rebuilt = plan(back.events).map((r) => r.event);
for (const [i, original] of mine.entries()) {
  const { createdAt: _c, ...want } = original;
  const { createdAt: _d, ...got } = rebuilt[i];
  assert.deepEqual(got, want, `round trip of ${original.id}`);
}

// ---- time zones: TZID and UTC are converted to the local zone ----
const zoned = parseIcs(
  doc(
    vevent("UID:ny", "DTSTART;TZID=America/New_York:20261229T200000", "DTEND;TZID=America/New_York:20261229T210000", "SUMMARY:NY"),
    vevent("UID:utc", "DTSTART:20261229T020000Z", "DTEND:20261229T030000Z", "SUMMARY:UTC"),
    vevent("UID:float", "DTSTART:20261229T180000", "DTEND:20261229T200000", "SUMMARY:Floating"),
    vevent("UID:late", "DTSTART:20261229T230000", "DTEND:20261230T010000", "SUMMARY:Overnight")
  ),
  { zone: ZONE }
);
const byUid = Object.fromEntries(zoned.events.map((e) => [e.uid, e]));
// 20:00 in New York (UTC-5) is 01:00 UTC the next day, 09:00 in Taipei
assert.deepEqual([byUid.ny.start, byUid.ny.startTime, byUid.ny.endTime], ["2026-12-30", "09:00", "10:00"]);
assert.deepEqual([byUid.utc.start, byUid.utc.startTime, byUid.utc.endTime], ["2026-12-29", "10:00", "11:00"]);
assert.deepEqual([byUid.float.start, byUid.float.startTime, byUid.float.endTime], ["2026-12-29", "18:00", "20:00"]);
assert.deepEqual([byUid.late.start, byUid.late.end, byUid.late.startTime, byUid.late.endTime], ["2026-12-29", "2026-12-30", "23:00", "01:00"]);
// The same instant in a different local zone lands elsewhere
const inNy = parseIcs(doc(vevent("UID:utc", "DTSTART:20261229T020000Z", "SUMMARY:UTC")), { zone: "America/New_York" });
assert.deepEqual([inNy.events[0].start, inNy.events[0].startTime], ["2026-12-28", "21:00"]);
// A zone name the runtime does not know is read as local time, and says so
const unknown = parseIcs(doc(vevent("UID:u", "DTSTART;TZID=Nowhere/Land:20261229T100000", "SUMMARY:U")), { zone: ZONE });
assert.equal(unknown.events[0].startTime, "10:00");
assert.deepEqual(unknown.problems.map((p) => p.code), ["unknownTimeZone"]);

// ---- text: unfolding and unescaping ----
const long = "x".repeat(100);
const folded = foldLine(`SUMMARY:Lunch\\, then\\; talk\\nsecond ${long} 日曆`);
const text = parseIcs(doc(vevent("UID:t", "DTSTART;VALUE=DATE:20261229", folded)), { zone: ZONE });
assert.equal(text.events[0].title, `Lunch, then; talk second ${long} 日曆`);

// ---- alarms: relative, absolute and ones that cannot be a reminder rule ----
const alarmDoc = parseIcs(
  doc(
    ["BEGIN:VEVENT", "UID:al", "DTSTART;VALUE=DATE:20261229", "SUMMARY:A",
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15H", "END:VALARM",
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:PT9H", "END:VALARM",
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER;VALUE=DATE-TIME:20261227T010000Z", "END:VALARM",
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-P1DT1H", "END:VALARM",
      "END:VEVENT"].join("\r\n")
  ),
  { zone: ZONE }
);
// -PT15H and PT9H are 09:00 the day before and the day of; the absolute one is
// 09:00 Taipei two days before; -P1DT1H is 23:00 two days before (another time of day)
assert.deepEqual(alarmDoc.events[0].reminder, { offsets: [2, 1, 0], time: "09:00" });
assert.deepEqual(alarmDoc.problems.map((p) => p.code), ["extraAlarms"]);

// ---- repeat rules ----
assert.deepEqual(readRrule("FREQ=WEEKLY", "2026-12-14", ZONE), { freq: "weekly" });
assert.deepEqual(readRrule("FREQ=WEEKLY;UNTIL=20270301", "2026-12-14", ZONE), { freq: "weekly", until: "2027-03-01" });
assert.deepEqual(readRrule("FREQ=WEEKLY;BYDAY=MO", "2026-12-14", ZONE), { freq: "weekly" });
assert.deepEqual(readRrule("FREQ=MONTHLY;COUNT=3", "2026-12-14", ZONE), { freq: "monthly", until: "2027-02-14" });
assert.deepEqual(readRrule("FREQ=YEARLY;UNTIL=20300101T000000Z", "2026-12-14", ZONE), { freq: "yearly", until: "2030-01-01" });
assert.equal(readRrule("FREQ=WEEKLY;BYDAY=TU", "2026-12-14", ZONE), null, "Dec 14 2026 is a Monday");
assert.equal(readRrule("FREQ=WEEKLY;INTERVAL=2", "2026-12-14", ZONE), null);
assert.equal(readRrule("FREQ=DAILY", "2026-12-14", ZONE), null);
assert.equal(readRrule("FREQ=MONTHLY;BYDAY=1MO", "2026-12-14", ZONE), null);
const unsupported = parseIcs(doc(vevent("UID:rr", "DTSTART;VALUE=DATE:20261214", "RRULE:FREQ=DAILY;COUNT=5", "SUMMARY:Daily")), { zone: ZONE });
assert.equal(unsupported.events[0].repeatFirstOnly, true);
assert.equal(unsupported.events[0].repeat, undefined);
assert.deepEqual(unsupported.problems.map((p) => p.code), ["recurrenceFirstOnly"]);
// A changed occurrence of a series and a cancelled event are skipped
const skipped = parseIcs(
  doc(
    vevent("UID:s", "RECURRENCE-ID;VALUE=DATE:20261221", "DTSTART;VALUE=DATE:20261222", "SUMMARY:Moved"),
    vevent("UID:c", "STATUS:CANCELLED", "DTSTART;VALUE=DATE:20261222", "SUMMARY:Gone"),
    vevent("SUMMARY:No start"),
    vevent("UID:ok", "DTSTART;VALUE=DATE:20261222", "SUMMARY:Fine")
  ),
  { zone: ZONE }
);
assert.deepEqual(skipped.events.map((e) => e.uid), ["ok"]);
assert.deepEqual(skipped.problems.map((p) => p.code), ["exception", "cancelled", "missingStart"]);

// ---- span limit ----
const tooLong = plan(parseIcs(doc(vevent("UID:l", "DTSTART;VALUE=DATE:20261201", "DTEND;VALUE=DATE:20270601", "SUMMARY:Long")), { zone: ZONE }).events);
assert.equal(tooLong[0].status, "invalid");
assert.equal(tooLong[0].reason, "tooLong");

// ---- damaged files: an error, no events ----
assert.equal(parseIcs("hello world", { zone: ZONE }).fatal, "notCalendar");
assert.equal(parseIcs("", { zone: ZONE }).fatal, "notCalendar");
assert.equal(parseIcs("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART;VALUE=DATE:20261229\r\n", { zone: ZONE }).fatal, "truncated");
assert.equal(parseIcs("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n", { zone: ZONE }).fatal, "empty");
const badDate = parseIcs(doc(vevent("UID:b", "DTSTART;VALUE=DATE:20261399", "SUMMARY:Bad")), { zone: ZONE });
assert.equal(badDate.events.length, 0);
assert.deepEqual(badDate.problems.map((p) => p.code), ["badDate"]);

// ---- UIDs: only a well-formed own UID names a local id; anything else is external ----
const odd = plan(parseIcs(doc(vevent("UID:../../x@open-taiwan-calendar", "DTSTART;VALUE=DATE:20261229", "SUMMARY:Odd")), { zone: ZONE }).events);
assert.equal(odd[0].event.id, "id-1");
assert.equal(odd[0].event.uid, "../../x@open-taiwan-calendar");
const own = plan(parseIcs(doc(vevent("UID:abc-1@open-taiwan-calendar", "DTSTART;VALUE=DATE:20261229", "SUMMARY:Own")), { zone: ZONE }).events);
assert.equal(own[0].event.id, "abc-1");
assert.equal(own[0].event.uid, undefined);

console.log("icsImport.assert: ok");
