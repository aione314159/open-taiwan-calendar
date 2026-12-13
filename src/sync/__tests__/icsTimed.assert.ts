import assert from "node:assert/strict";
import type { CalendarEvent } from "../../event/types";
import { serializeCalendar } from "../icsExport";
import { parseIcs } from "../icsImport";
import { planImport } from "../icsPlan";
import { unfold } from "../icsText";

const NOW = new Date(Date.UTC(2026, 11, 14, 8, 0, 0));
const base = { color: "#3d5a80", createdAt: "x", done: false };
const lines = (text: string): string[] => unfold(text).split("\r\n").filter(Boolean);
/** The lines outside the VTIMEZONE block, so zone DTSTARTs are not mistaken for events'. */
const outsideZone = (text: string): string[] => {
  const all = lines(text);
  const from = all.indexOf("BEGIN:VTIMEZONE");
  return from < 0 ? all : [...all.slice(0, from), ...all.slice(all.indexOf("END:VTIMEZONE") + 1)];
};
const prop = (text: string, name: string): string[] =>
  outsideZone(text).filter((l) => l.startsWith(`${name}:`) || l.startsWith(`${name};`));
const plan = (events: ReturnType<typeof parseIcs>["events"], existing: CalendarEvent[] = []) => {
  let n = 0;
  return planImport(events, {
    existing,
    reminderColor: "#e07a5f",
    eventColor: "#3d5a80",
    untitled: "(untitled)",
    maxDays: 62,
    makeId: () => `id-${(n += 1)}`,
    now: "x",
    withTimes: true,
  });
};

// ---- 12/29 18:00-20:00 in Taipei: TZID on both ends, and the zone is defined ----
const dinner: CalendarEvent = { ...base, id: "d1", title: "Dinner", start: "2026-12-29", end: "2026-12-29", startTime: "18:00", endTime: "20:00", reminder: null };
const taipei = serializeCalendar([dinner], { now: NOW, zone: "Asia/Taipei" });
assert.deepEqual(prop(taipei, "DTSTART"), ["DTSTART;TZID=Asia/Taipei:20261229T180000"]);
assert.deepEqual(prop(taipei, "DTEND"), ["DTEND;TZID=Asia/Taipei:20261229T200000"]);
assert.equal(prop(taipei, "X-OTC-DEFAULT-END").length, 0);
const tzLines = lines(taipei);
const tzStart = tzLines.indexOf("BEGIN:VTIMEZONE");
assert.ok(tzStart > 0 && tzStart < tzLines.indexOf("BEGIN:VEVENT"), "the zone is defined before it is used");
assert.deepEqual(tzLines.slice(tzStart, tzLines.indexOf("END:VTIMEZONE") + 1).filter((l) => /^(TZID|TZOFFSET)/.test(l)), [
  "TZID:Asia/Taipei",
  "TZOFFSETFROM:+0800",
  "TZOFFSETTO:+0800",
]);

// ---- only a start time: one hour long, never past midnight; the made-up end is marked ----
const startOnly = serializeCalendar(
  [
    { ...dinner, id: "s1", endTime: undefined },
    { ...dinner, id: "s2", startTime: "23:30", endTime: undefined },
    { ...dinner, id: "s3", end: "2026-12-31", endTime: undefined },
  ],
  { now: NOW, zone: "Asia/Taipei" }
);
assert.deepEqual(prop(startOnly, "DTEND"), [
  "DTEND;TZID=Asia/Taipei:20261229T190000",
  "DTEND;TZID=Asia/Taipei:20261229T235900",
  "DTEND;TZID=Asia/Taipei:20261231T235900",
]);
assert.equal(prop(startOnly, "X-OTC-DEFAULT-END").length, 3);

// ---- reminders on a timed entry are relative to its start ----
const remind: CalendarEvent = { ...dinner, id: "r1", reminder: { offsets: [1, 0], time: "09:00" } };
assert.deepEqual(prop(serializeCalendar([remind], { now: NOW, zone: "Asia/Taipei" }), "TRIGGER"), [
  "TRIGGER:-P1DT9H", // 09:00 the day before, an 18:00 start: 33 hours earlier
  "TRIGGER:-PT9H",
]);

// ---- daylight saving: a zone with it gets both observances, yearly on the nth weekday ----
const summer: CalendarEvent = { ...dinner, id: "ny", start: "2026-07-04", end: "2026-07-04" };
const ny = serializeCalendar([summer], { now: NOW, zone: "America/New_York" });
const nyBlock = lines(ny).slice(lines(ny).indexOf("BEGIN:VTIMEZONE"), lines(ny).indexOf("END:VTIMEZONE") + 1);
assert.ok(nyBlock.includes("BEGIN:DAYLIGHT") && nyBlock.includes("BEGIN:STANDARD"));
assert.ok(nyBlock.includes("DTSTART:20260308T020000"));
assert.ok(nyBlock.includes("RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU"));
assert.ok(nyBlock.includes("RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU"));
assert.ok(nyBlock.includes("TZOFFSETFROM:-0500") && nyBlock.includes("TZOFFSETTO:-0400"));
const eu = lines(serializeCalendar([{ ...summer, id: "eu" }], { now: NOW, zone: "Europe/London" }));
assert.ok(eu.includes("RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU"), "the last Sunday of March");
assert.ok(eu.includes("RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU"));

// ---- a timed series ends by UTC UNTIL when the start has a TZID ----
const weekly: CalendarEvent = { ...dinner, id: "w1", repeat: { freq: "weekly", until: "2027-03-01" } };
assert.deepEqual(prop(serializeCalendar([weekly], { now: NOW, zone: "Asia/Taipei" }), "RRULE"), [
  "RRULE:FREQ=WEEKLY;UNTIL=20270301T155959Z", // 23:59:59 in UTC+8
]);

// ---- all-day and timed together keep the all-day form for entries with no time ----
const mixed = serializeCalendar([{ ...dinner, id: "a", startTime: undefined, endTime: undefined }, dinner], { now: NOW, zone: "Asia/Taipei" });
assert.equal(prop(mixed, "DTSTART;VALUE=DATE").length, 1);
assert.equal(prop(mixed, "DTSTART;TZID=Asia/Taipei").length, 1);

// ---- round trip: three all-day and three timed entries, in zones with and without daylight saving ----
const entries: CalendarEvent[] = [
  { ...base, id: "a1", title: "Holiday", start: "2026-12-24", end: "2026-12-25", reminder: null },
  { ...base, id: "a2", title: "Trip", start: "2027-03-01", end: "2027-03-03", reminder: { offsets: [2, 0], time: "08:15" } },
  { ...base, id: "a3", title: "Bills", start: "2027-04-01", end: "2027-04-01", reminder: null, repeat: { freq: "monthly" } },
  { ...base, id: "t1", title: "Dinner", start: "2026-12-29", end: "2026-12-29", startTime: "18:00", endTime: "20:00", reminder: { offsets: [1, 0], time: "09:00" } },
  { ...base, id: "t2", title: "Call", start: "2027-07-04", end: "2027-07-04", startTime: "07:30", reminder: null },
  { ...base, id: "t3", title: "Night shift", start: "2027-03-14", end: "2027-03-15", startTime: "23:00", endTime: "01:00", reminder: null },
  { ...base, id: "t4", title: "Standup", start: "2026-12-14", end: "2026-12-14", startTime: "09:30", endTime: "09:45", reminder: { offsets: [0], time: "09:15" }, repeat: { freq: "weekly", until: "2027-06-30" } },
];
for (const zone of ["Asia/Taipei", "America/New_York", "Europe/London", "Australia/Sydney"]) {
  const text = serializeCalendar(entries, { now: NOW, zone });
  const back = parseIcs(text, { zone });
  assert.equal(back.fatal, undefined);
  assert.equal(back.problems.length, 0, zone);
  assert.deepEqual(plan(back.events, entries).map((r) => r.status), entries.map(() => "exists"), zone);
  const rebuilt = plan(back.events).map((r) => r.event);
  for (const [i, original] of entries.entries()) {
    const { createdAt: _a, ...want } = original;
    const { createdAt: _b, ...got } = rebuilt[i];
    assert.deepEqual(got, want, `${zone}: ${original.id}`);
  }
}

// ---- the same file read on a machine in another zone lands on that zone's clock ----
const fromTaipei = serializeCalendar([dinner], { now: NOW, zone: "Asia/Taipei" });
const inNy = parseIcs(fromTaipei, { zone: "America/New_York" }).events[0];
assert.deepEqual([inNy.start, inNy.startTime, inNy.endTime], ["2026-12-29", "05:00", "07:00"]);

// ---- UTC 10:00-11:00 read in UTC+8: 18:00-19:00; 23:00 to 01:00 next day: a two-day entry ----
const utc = parseIcs(
  ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:u", "DTSTART:20261229T100000Z", "DTEND:20261229T110000Z", "SUMMARY:U", "END:VEVENT", "END:VCALENDAR"].join("\r\n"),
  { zone: "Asia/Taipei" }
).events[0];
assert.deepEqual([utc.start, utc.startTime, utc.endTime], ["2026-12-29", "18:00", "19:00"]);
const night = plan(parseIcs(["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:n", "DTSTART:20261229T230000", "DTEND:20261230T010000", "SUMMARY:N", "END:VEVENT", "END:VCALENDAR"].join("\r\n"), { zone: "Asia/Taipei" }).events)[0].event;
assert.deepEqual([night.start, night.end, night.startTime, night.endTime], ["2026-12-29", "2026-12-30", "23:00", "01:00"]);

console.log("icsTimed.assert: ok");
