import { addDays } from "../event/dateMath";
import { repeatsWithin } from "../event/recurrence";
import type { CalendarEvent } from "../event/types";
import { escapeText, foldLine, formatDuration } from "./icsText";
import { vtimezoneLines } from "./icsVtimezone";
import { localZone, zonedToEpoch } from "./icsZone";

/**
 * Entries to an iCalendar (RFC 5545) document.
 *
 * Pure: entries in, text out, no Obsidian API, no clock unless `now` is left
 * out. Every entry becomes one VEVENT. Nothing here touches the network.
 */

/** The part of a UID after the `@`; the part before it is the entry's id. */
export const UID_DOMAIN = "open-taiwan-calendar";

/** Product identifier written into the calendar header. */
const PRODID = "-//open-taiwan-calendar//Taiwan Calendar//EN";

/**
 * The UID of an entry. An entry that came in from a file keeps the UID it
 * arrived with; one made here gets `<id>@open-taiwan-calendar`. Either way it
 * never changes for the life of the entry, so re-exporting updates in place.
 */
export const eventUid = (event: Pick<CalendarEvent, "id" | "uid">): string =>
  event.uid ?? `${event.id}@${UID_DOMAIN}`;

const compactDate = (iso: string): string => iso.replace(/-/g, "");

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** `20261229T080000Z` for an instant. */
export const utcStamp = (date: Date): string =>
  `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}` +
  `T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;

/** `20261229T180000` for a date and `HH:mm`. */
const localStamp = (date: string, time: string): string => `${compactDate(date)}T${time.replace(":", "")}00`;

const minutesOfDay = (time: string): number => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

/**
 * The VALARMs of an entry, one per day offset.
 *
 * The trigger is relative to the entry's start: an all-day entry starts at
 * midnight, so a reminder at 09:00 the day before is `-PT15H`, and one at 09:00
 * on the day itself is `PT9H` (after the start). That is exact for every
 * calendar app, with no time zone involved.
 */
const alarmLines = (event: CalendarEvent, startMinutes: number): string[] => {
  const rule = event.reminder;
  if (!rule) return [];
  const at = minutesOfDay(rule.time);
  const lines: string[] = [];
  for (const offset of [...rule.offsets].sort((a, b) => b - a)) {
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeText(event.title)}`,
      `TRIGGER:${formatDuration(at - offset * 1440 - startMinutes)}`,
      "END:VALARM"
    );
  }
  return lines;
};

/** A timed entry's end: its own end time, else one hour later (never past the day's end), else the day's last minute. */
const endClock = (event: CalendarEvent, startTime: string): { time: string; implied: boolean } => {
  if (event.endTime) return { time: event.endTime, implied: false };
  if (event.start !== event.end) return { time: "23:59", implied: true };
  const later = minutesOfDay(startTime) + 60;
  const capped = Math.min(later, 23 * 60 + 59);
  return {
    time: `${pad2(Math.floor(capped / 60))}:${pad2(capped % 60)}`,
    implied: true,
  };
};

/**
 * The weekly / monthly / yearly rule of a series, with its end date when it has
 * one. A timed series ends at the last minute of its end date in the export
 * zone, written in UTC as RFC 5545 requires when the start carries a TZID.
 */
const recurrenceLine = (event: CalendarEvent, timed: boolean, zone: string): string | null => {
  const rule = event.repeat;
  if (!rule) return null;
  const freq = rule.freq.toUpperCase();
  if (!rule.until) return `RRULE:FREQ=${freq}`;
  if (!timed) return `RRULE:FREQ=${freq};UNTIL=${compactDate(rule.until)}`;
  const [y, m, d] = rule.until.split("-").map(Number);
  return `RRULE:FREQ=${freq};UNTIL=${utcStamp(new Date(zonedToEpoch(y, m, d, 23, 59, 59, zone)))}`;
};

const eventLines = (event: CalendarEvent, stamp: string, zone: string): string[] => {
  // An entry with only an end time has no start to anchor it, so it stays all-day
  const startTime = event.startTime;
  const lines = ["BEGIN:VEVENT", `UID:${eventUid(event)}`, `DTSTAMP:${stamp}`];
  let implicitEnd = false;
  if (startTime) {
    const end = endClock(event, startTime);
    implicitEnd = end.implied;
    lines.push(
      `DTSTART;TZID=${zone}:${localStamp(event.start, startTime)}`,
      `DTEND;TZID=${zone}:${localStamp(event.end, end.time)}`
    );
  } else {
    lines.push(
      `DTSTART;VALUE=DATE:${compactDate(event.start)}`,
      // An all-day DTEND is exclusive: the day after the last day
      `DTEND;VALUE=DATE:${compactDate(addDays(event.end, 1))}`
    );
  }
  lines.push(`SUMMARY:${escapeText(event.title)}`);
  const recurrence = recurrenceLine(event, startTime !== undefined, zone);
  if (recurrence) lines.push(recurrence);
  // The plugin's own fields, so exporting and importing again changes nothing.
  // Other calendar apps ignore X- properties.
  lines.push(`X-OTC-COLOR:${event.color}`);
  if (event.category) lines.push(`X-OTC-CATEGORY:${escapeText(event.category)}`);
  if (event.done) lines.push("X-OTC-DONE:TRUE");
  if (event.repeat && event.doneDates?.length) {
    lines.push(`X-OTC-DONE-DATES:${event.doneDates.join(",")}`);
  }
  // Marks an end this plugin made up, so importing does not turn it into a real end time
  if (implicitEnd) lines.push("X-OTC-DEFAULT-END:TRUE");
  lines.push(...alarmLines(event, startTime ? minutesOfDay(startTime) : 0));
  lines.push("END:VEVENT");
  return lines;
};

export interface ExportOptions {
  /** DTSTAMP of every entry; defaults to the current time. */
  now?: Date;
  /** The time zone timed entries are written in; defaults to this machine's. */
  zone?: string;
}

/** The document for a list of entries: CRLF line ends, folded at 75 octets. */
export const serializeCalendar = (
  events: readonly CalendarEvent[],
  options: ExportOptions = {}
): string => {
  const stamp = utcStamp(options.now ?? new Date());
  const zone = options.zone ?? localZone();
  const timed = events.filter((e) => e.startTime);
  // The zone definition is written once, for the year of the earliest timed entry
  const zoneLines =
    timed.length > 0
      ? vtimezoneLines(zone, Math.min(...timed.map((e) => Number(e.start.slice(0, 4)))))
      : [];
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${PRODID}`,
    "CALSCALE:GREGORIAN",
    ...zoneLines,
    ...events.flatMap((event) => eventLines(event, stamp, zone)),
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
};

/** Far enough ahead to stand for "no end" in a range test. */
const FAR_FUTURE = "9999-12-31";

/**
 * The entries touching `[from, to]`; either end may be left open. A series is
 * kept when any occurrence falls in the range.
 */
export const entriesInRange = (
  events: readonly CalendarEvent[],
  from?: string,
  to?: string
): CalendarEvent[] => {
  const lo = from ?? "0000-01-01";
  const hi = to ?? FAR_FUTURE;
  return events.filter((e) =>
    e.repeat ? repeatsWithin(e, lo, hi) : e.end >= lo && e.start <= hi
  );
};
