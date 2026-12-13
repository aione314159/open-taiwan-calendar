import assert from "node:assert/strict";
import { diffDays } from "../../event/dateMath";
import type { CalendarEvent } from "../../event/types";
import { entriesInRange, eventUid, serializeCalendar } from "../icsExport";
import { escapeText, foldLine, formatDuration, unescapeText, unfold } from "../icsText";

const NOW = new Date(Date.UTC(2026, 11, 14, 8, 0, 0));
const base = { color: "#3d5a80", createdAt: "2026-12-14T00:00:00.000Z", done: false };
const reminder: CalendarEvent = {
  ...base,
  id: "rem-1",
  title: "Dentist",
  start: "2026-12-29",
  end: "2026-12-29",
  reminder: { offsets: [1, 0], time: "09:00" },
};
const trip: CalendarEvent = {
  ...base,
  id: "trip-1",
  title: "Trip",
  start: "2026-12-20",
  end: "2026-12-28",
  reminder: null,
};

const lines = (text: string): string[] => unfold(text).split("\r\n").filter(Boolean);
const prop = (text: string, name: string): string[] =>
  lines(text).filter((l) => l.startsWith(`${name}:`) || l.startsWith(`${name};`));

// ---- structure: two VEVENTs, two VALARMs, CRLF, begins with VCALENDAR ----
const doc = serializeCalendar([reminder, trip], { now: NOW });
assert.ok(doc.startsWith("BEGIN:VCALENDAR\r\n"));
assert.ok(doc.endsWith("END:VCALENDAR\r\n"));
assert.equal(doc.split("\n").every((l, i, a) => i === a.length - 1 || l.endsWith("\r")), true);
assert.equal(prop(doc, "BEGIN").filter((l) => l === "BEGIN:VEVENT").length, 2);
assert.equal(prop(doc, "BEGIN").filter((l) => l === "BEGIN:VALARM").length, 2);
assert.equal(prop(doc, "DTSTAMP")[0], "DTSTAMP:20261214T080000Z");

// ---- all-day dates: DTEND is the day after the last day ----
const starts = prop(doc, "DTSTART;VALUE=DATE");
const ends = prop(doc, "DTEND;VALUE=DATE");
assert.deepEqual(starts, ["DTSTART;VALUE=DATE:20261229", "DTSTART;VALUE=DATE:20261220"]);
assert.deepEqual(ends, ["DTEND;VALUE=DATE:20261230", "DTEND;VALUE=DATE:20261229"]);
const iso = (v: string): string => `${v.slice(-8, -4)}-${v.slice(-4, -2)}-${v.slice(-2)}`;
assert.equal(diffDays(iso(starts[1]), iso(ends[1])), 9);

// ---- reminders: day before 09:00 is -PT15H, same day 09:00 is PT9H ----
assert.deepEqual(prop(doc, "TRIGGER"), ["TRIGGER:-PT15H", "TRIGGER:PT9H"]);
assert.equal(formatDuration(-1440), "-P1D");
assert.equal(formatDuration(-1500), "-P1DT1H");
assert.equal(formatDuration(0), "PT0S");

// ---- UID is stable and does not depend on when the export ran ----
const again = serializeCalendar([reminder, trip], { now: new Date(Date.UTC(2027, 0, 1)) });
assert.deepEqual(prop(doc, "UID"), prop(again, "UID"));
assert.deepEqual(prop(doc, "UID"), ["UID:rem-1@open-taiwan-calendar", "UID:trip-1@open-taiwan-calendar"]);
// An imported entry exports under the UID it came in with
assert.equal(eventUid({ id: "x", uid: "abc@example.com" }), "abc@example.com");

// ---- escaping and folding ----
const hard: CalendarEvent = {
  ...trip,
  id: "hard",
  title: "Lunch, then; talk\nsecond line \\ end 臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆臺灣日曆",
};
assert.equal([...hard.title.matchAll(/臺灣日曆/g)].length * 4 >= 40, true);
const hardDoc = serializeCalendar([hard], { now: NOW });
const rawLines = hardDoc.split("\r\n");
for (const line of rawLines) {
  assert.ok(Buffer.byteLength(line, "utf8") <= 75, `line over 75 octets: ${line}`);
  assert.equal(line.includes("�"), false);
}
assert.ok(rawLines.some((l) => l.startsWith(" ")), "a long title must fold");
const summary = prop(hardDoc, "SUMMARY")[0];
assert.ok(summary.includes("Lunch\\, then\\; talk\\nsecond line \\\\ end"));
assert.equal(unescapeText(summary.slice("SUMMARY:".length)), hard.title);
assert.equal(escapeText("a\r\nb"), "a\\nb");
assert.equal(unescapeText("a\\nb\\N\\,\\;\\\\"), "a\nb\n,;\\");
// Folding a short line changes nothing; unfolding restores a long one exactly
assert.equal(foldLine("SUMMARY:short"), "SUMMARY:short");
const long = "X:" + "龍".repeat(60);
assert.equal(unfold(foldLine(long)), long);
assert.ok(foldLine(long).split("\r\n").every((l) => Buffer.byteLength(l) <= 75));

// ---- repeat rules (issue 0076): weekly, monthly, yearly, with and without UNTIL ----
const rule = (r: CalendarEvent["repeat"]): string[] =>
  prop(serializeCalendar([{ ...reminder, repeat: r }], { now: NOW }), "RRULE");
assert.deepEqual(rule({ freq: "weekly" }), ["RRULE:FREQ=WEEKLY"]);
assert.deepEqual(rule({ freq: "monthly", until: "2027-06-30" }), ["RRULE:FREQ=MONTHLY;UNTIL=20270630"]);
assert.deepEqual(rule({ freq: "yearly" }), ["RRULE:FREQ=YEARLY"]);
assert.deepEqual(rule(undefined), []);

// ---- the plugin's own fields travel as X- properties ----
const rich = serializeCalendar(
  [{ ...reminder, done: true, category: "work", repeat: { freq: "weekly" }, doneDates: ["2026-12-29", "2027-01-05"] }],
  { now: NOW }
);
assert.deepEqual(prop(rich, "X-OTC-COLOR"), ["X-OTC-COLOR:#3d5a80"]);
assert.deepEqual(prop(rich, "X-OTC-CATEGORY"), ["X-OTC-CATEGORY:work"]);
assert.deepEqual(prop(rich, "X-OTC-DONE"), ["X-OTC-DONE:TRUE"]);
assert.deepEqual(prop(rich, "X-OTC-DONE-DATES"), ["X-OTC-DONE-DATES:2026-12-29,2027-01-05"]);

// ---- range selection ----
const all = [reminder, trip, { ...reminder, id: "w", repeat: { freq: "weekly" as const } }];
// The trip ends 12-28, before 12-29; a series is in range once an occurrence is
assert.deepEqual(entriesInRange(all, "2026-12-29").map((e) => e.id), ["rem-1", "w"]);
assert.deepEqual(entriesInRange(all, "2026-12-01", "2026-12-21").map((e) => e.id), ["trip-1"]);
assert.deepEqual(entriesInRange(all, "2027-01-05", "2027-01-05").map((e) => e.id), ["w"]);
assert.equal(entriesInRange(all).length, 3);

console.log("icsExport.assert: ok");
