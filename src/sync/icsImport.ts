import { addDays, buildDate, diffDays, weekdayOf } from "../event/dateMath";
import { occurrenceStart } from "../event/recurrence";
import { sanitizeTitle, sanitizeUid, toIsoDate } from "../event/sanitize";
import type { RepeatFreq, RepeatRule, ReminderRule } from "../event/types";
import { contentLines, parseContentLine, parseDuration, unescapeText } from "./icsText";
import type { ContentLine } from "./icsText";
import { isKnownZone, localZone, wallClockAt, zonedToEpoch } from "./icsZone";

/**
 * An iCalendar (RFC 5545) document to entries.
 *
 * Pure: text in, parsed events and per-event problems out. Nothing is written
 * anywhere and no Obsidian API is used. Dates and times are converted to the
 * local zone with the runtime's own zone data (see icsZone.ts).
 *
 * What is understood: all-day and timed VEVENTs, TZID and UTC times, DTEND or
 * DURATION, VALARM triggers (relative and absolute), the weekly / monthly /
 * yearly RRULEs this plugin can show, and the plugin's own `X-OTC-*` fields.
 * What is not (attendees, location, attachments, exceptions to a series) is
 * ignored, and says so in `problems` where it changes what the user sees.
 */

/** Why an event was skipped, or kept with a caveat. */
export type IcsProblemCode =
  /** Skipped: no usable DTSTART. */
  | "missingStart"
  /** Skipped: a date or time that is not one. */
  | "badDate"
  /** Skipped: a cancelled event. */
  | "cancelled"
  /** Skipped: one changed occurrence of a series (RECURRENCE-ID). */
  | "exception"
  /** Kept, but only the first occurrence: the repeat rule is not weekly/monthly/yearly as plain as the plugin supports. */
  | "recurrenceFirstOnly"
  /** Kept; a TZID this runtime does not know was read as local time. */
  | "unknownTimeZone"
  /** Kept; alarms beyond the one reminder rule an entry can hold were dropped. */
  | "extraAlarms";

export interface IcsProblem {
  /** Position among the file's VEVENTs, from 0. */
  index: number;
  code: IcsProblemCode;
  uid?: string;
  title?: string;
}

export interface ParsedIcsEvent {
  /** As found in the file (cleaned like a title), or a stable one made from title and date when absent. */
  uid: string;
  /** Empty when the file gave none; the caller supplies a placeholder. */
  title: string;
  start: string;
  /** Inclusive. */
  end: string;
  allDay: boolean;
  /** `HH:mm` local, timed events only. */
  startTime?: string;
  /** `HH:mm` local, on the last day; timed events with a distinct end only. */
  endTime?: string;
  /** The file's end carried no information (this plugin wrote it as a default). */
  defaultEnd: boolean;
  reminder: ReminderRule | null;
  repeat?: RepeatRule;
  /** The file repeats, but in a way the plugin cannot show; only the first occurrence was kept. */
  repeatFirstOnly: boolean;
  /** `X-OTC-*` fields, present only when the file carried them. */
  done?: boolean;
  doneDates?: string[];
  color?: string;
  category?: string;
}

export interface IcsParseResult {
  events: ParsedIcsEvent[];
  problems: IcsProblem[];
  /** Set when the file as a whole is unusable; nothing should be written. */
  fatal?: "notCalendar" | "truncated" | "empty";
}

const EPOCH = "1970-01-01";
const TIME_RE = /^(\d{2}):(\d{2})$/;

const minutesOf = (time: string): number => {
  const m = TIME_RE.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Minutes on a wall clock that counts straight through midnights. */
const wallOf = (date: string, time: string): number => diffDays(EPOCH, date) * 1440 + minutesOf(time);

const fromWall = (minutes: number): { date: string; time: string } => {
  const day = Math.floor(minutes / 1440);
  const rest = minutes - day * 1440;
  return { date: addDays(EPOCH, day), time: `${pad2(Math.floor(rest / 60))}:${pad2(rest % 60)}` };
};

const DATE_RE = /^(\d{4})(\d{2})(\d{2})$/;
const DATE_TIME_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/;

/** A DTSTART / DTEND value reduced to a local date and, for a timed one, time. */
interface Instant {
  date: string;
  /** Absent for a DATE value. */
  time?: string;
  unknownZone?: boolean;
}

const readInstant = (line: ContentLine, zone: string): Instant | null => {
  const value = line.value.trim();
  const dateOnly = DATE_RE.exec(value);
  if (dateOnly) {
    const date = buildDate(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]));
    return date ? { date } : null;
  }
  const m = DATE_TIME_RE.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  if (!buildDate(y, mo, d) || h > 23 || mi > 59 || s > 60) return null;
  const utc = m[7] === "Z";
  const tzid = line.params.TZID;
  if (utc) {
    const wall = wallClockAt(Date.UTC(y, mo - 1, d, h, mi, s), zone);
    return { date: wall.date, time: wall.time };
  }
  if (tzid && tzid !== zone) {
    if (!isKnownZone(tzid)) {
      // Treated as the local clock; the caller reports it
      return { date: `${y}-${pad2(mo)}-${pad2(d)}`, time: `${pad2(h)}:${pad2(mi)}`, unknownZone: true };
    }
    const wall = wallClockAt(zonedToEpoch(y, mo, d, h, mi, s, tzid), zone);
    return { date: wall.date, time: wall.time };
  }
  // A floating time, or one already in the local zone, reads as written
  return { date: `${y}-${pad2(mo)}-${pad2(d)}`, time: `${pad2(h)}:${pad2(mi)}` };
};

/** A UNTIL value as a local `YYYY-MM-DD`. */
const readUntil = (value: string, zone: string): string | null => {
  const dateOnly = DATE_RE.exec(value);
  if (dateOnly) return buildDate(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]));
  const instant = readInstant({ name: "UNTIL", params: {}, value }, zone);
  return instant ? instant.date : null;
};

const FREQS: Record<string, RepeatFreq> = { WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" };
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/**
 * The repeat rule of an RRULE, when it is one this plugin can show exactly:
 * weekly / monthly / yearly, every period, on the start's own weekday, day of
 * month or month, ending by UNTIL or COUNT or never. Anything else is `null`.
 */
export const readRrule = (value: string, start: string, zone: string): RepeatRule | null => {
  const parts: Record<string, string> = {};
  for (const piece of value.split(";")) {
    const eq = piece.indexOf("=");
    if (eq > 0) parts[piece.slice(0, eq).toUpperCase()] = piece.slice(eq + 1);
  }
  const freq = FREQS[(parts.FREQ ?? "").toUpperCase()];
  if (!freq) return null;
  const allowed = new Set(["FREQ", "UNTIL", "COUNT", "INTERVAL", "WKST", "BYDAY", "BYMONTHDAY", "BYMONTH"]);
  if (Object.keys(parts).some((k) => !allowed.has(k))) return null;
  if (parts.INTERVAL !== undefined && Number(parts.INTERVAL) !== 1) return null;
  if (parts.UNTIL !== undefined && parts.COUNT !== undefined) return null;
  const [, startMonth, startDay] = start.split("-").map(Number);
  if (parts.BYDAY !== undefined && !(freq === "weekly" && parts.BYDAY.toUpperCase() === WEEKDAYS[weekdayOf(start)])) {
    return null;
  }
  if (parts.BYMONTHDAY !== undefined && !(freq !== "weekly" && Number(parts.BYMONTHDAY) === startDay)) return null;
  if (parts.BYMONTH !== undefined && !(freq === "yearly" && Number(parts.BYMONTH) === startMonth)) return null;
  let until: string | undefined;
  if (parts.UNTIL !== undefined) {
    const parsed = readUntil(parts.UNTIL, zone);
    if (!parsed) return null;
    until = parsed;
  } else if (parts.COUNT !== undefined) {
    const count = Number(parts.COUNT);
    if (!Number.isInteger(count) || count < 1 || count > 2000) return null;
    until = occurrenceStart(start, freq, count - 1);
  }
  // An end before the start would make an empty series
  if (until !== undefined && until < start) return null;
  return { freq, ...(until !== undefined ? { until } : {}) };
};

/** One VALARM's trigger, as the wall-clock minute it fires at, or null. */
const alarmWallMinutes = (
  trigger: ContentLine,
  startWall: number,
  endWall: number,
  zone: string
): number | null => {
  const value = trigger.value.trim();
  if (trigger.params.VALUE === "DATE-TIME" || DATE_TIME_RE.test(value)) {
    const at = readInstant({ name: "TRIGGER", params: {}, value }, zone);
    return at && at.time ? wallOf(at.date, at.time) : null;
  }
  const minutes = parseDuration(value);
  if (minutes === null) return null;
  return (trigger.params.RELATED === "END" ? endWall : startWall) + minutes;
};

const MAX_OFFSET_DAYS = 365;

/**
 * The reminder rule an entry can hold from a list of alarms: day offsets before
 * the start day, all at one time of day. Alarms at a different time of day, or
 * after the start day, are dropped (`extra`).
 */
const reminderFrom = (
  alarms: Array<number | null>,
  startDate: string
): { reminder: ReminderRule | null; extra: boolean } => {
  let time: string | undefined;
  const offsets = new Set<number>();
  let extra = false;
  for (const wall of alarms) {
    if (wall === null) {
      extra = true;
      continue;
    }
    const at = fromWall(wall);
    const offset = diffDays(at.date, startDate);
    if (offset < 0 || offset > MAX_OFFSET_DAYS) {
      extra = true;
      continue;
    }
    if (time === undefined) time = at.time;
    if (at.time !== time) {
      extra = true;
      continue;
    }
    offsets.add(offset);
  }
  if (time === undefined || offsets.size === 0) return { reminder: null, extra };
  return { reminder: { offsets: [...offsets].sort((a, b) => b - a), time }, extra };
};

/** A short stable key for a file's event that has no UID. */
const syntheticUid = (title: string, start: string): string => {
  let hash = 5381;
  const text = `${title}|${start}`;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return `no-uid-${(hash >>> 0).toString(36)}`;
};

interface RawEvent {
  props: ContentLine[];
  alarms: ContentLine[];
}

const first = (raw: RawEvent, name: string): ContentLine | undefined =>
  raw.props.find((p) => p.name === name);

const COLOR_RE = /^#[0-9a-f]{6}$/i;

const convert = (
  raw: RawEvent,
  index: number,
  zone: string,
  problems: IcsProblem[]
): ParsedIcsEvent | null => {
  const summary = first(raw, "SUMMARY");
  const title = summary ? sanitizeTitle(unescapeText(summary.value)).slice(0, 200) : "";
  const uidLine = first(raw, "UID");
  const note = (code: IcsProblemCode, uid?: string): void => {
    problems.push({ index, code, ...(uid ? { uid } : {}), ...(title ? { title } : {}) });
  };
  if (first(raw, "RECURRENCE-ID")) {
    note("exception", uidLine?.value);
    return null;
  }
  if (first(raw, "STATUS")?.value.trim().toUpperCase() === "CANCELLED") {
    note("cancelled", uidLine?.value);
    return null;
  }
  const dtstart = first(raw, "DTSTART");
  if (!dtstart) {
    note("missingStart", uidLine?.value);
    return null;
  }
  const from = readInstant(dtstart, zone);
  if (!from) {
    note("badDate", uidLine?.value);
    return null;
  }
  const dtend = first(raw, "DTEND");
  let to: Instant | null = null;
  if (dtend) {
    to = readInstant(dtend, zone);
    if (!to) {
      note("badDate", uidLine?.value);
      return null;
    }
  }
  const allDay = from.time === undefined;
  const timedStart = from.time ?? "00:00";
  const startWall = wallOf(from.date, timedStart);
  let endWall: number;
  if (to) {
    endWall = wallOf(to.date, to.time ?? "00:00");
  } else {
    const duration = parseDuration(first(raw, "DURATION")?.value ?? "");
    endWall = duration !== null ? startWall + duration : allDay ? startWall + 1440 : startWall;
  }
  if (endWall < startWall) endWall = allDay ? startWall + 1440 : startWall;

  const start = from.date;
  let end: string;
  let startTime: string | undefined;
  let endTime: string | undefined;
  if (allDay) {
    // An all-day DTEND is the day after the last day
    end = addDays(fromWall(endWall).date, -1);
    if (end < start) end = start;
  } else {
    startTime = from.time;
    const last = fromWall(endWall);
    end = last.date;
    if (endWall > startWall) endTime = last.time;
  }
  const defaultEnd = first(raw, "X-OTC-DEFAULT-END")?.value.trim().toUpperCase() === "TRUE";
  if (defaultEnd) endTime = undefined;
  const uid = sanitizeUid(uidLine?.value ?? "") || syntheticUid(title, start);
  if (from.unknownZone || to?.unknownZone) note("unknownTimeZone", uid);

  let repeat: RepeatRule | undefined;
  let repeatFirstOnly = false;
  const rrule = first(raw, "RRULE");
  const hasOther = raw.props.some((p) => p.name === "RDATE" || p.name === "EXDATE");
  if (rrule || hasOther) {
    const rule = rrule && !hasOther ? readRrule(rrule.value, start, zone) : null;
    if (rule) repeat = rule;
    else {
      repeatFirstOnly = true;
      note("recurrenceFirstOnly", uid);
    }
  }

  const alarms = raw.alarms.map((a) => alarmWallMinutes(a, startWall, endWall, zone));
  const { reminder, extra } = reminderFrom(alarms, start);
  if (extra) note("extraAlarms", uid);

  const done = first(raw, "X-OTC-DONE");
  const doneDatesLine = first(raw, "X-OTC-DONE-DATES");
  const colorLine = first(raw, "X-OTC-COLOR");
  const categoryLine = first(raw, "X-OTC-CATEGORY");
  const doneDates = doneDatesLine
    ? [...new Set(doneDatesLine.value.split(",").map((d) => toIsoDate(d.trim())).filter((d): d is string => d !== null))].sort()
    : undefined;
  return {
    uid,
    title,
    start,
    end,
    allDay,
    ...(startTime !== undefined ? { startTime } : {}),
    ...(endTime !== undefined ? { endTime } : {}),
    defaultEnd,
    reminder,
    ...(repeat ? { repeat } : {}),
    repeatFirstOnly,
    ...(done ? { done: done.value.trim().toUpperCase() === "TRUE" } : {}),
    ...(doneDates && doneDates.length > 0 && repeat ? { doneDates } : {}),
    ...(colorLine && COLOR_RE.test(colorLine.value.trim()) ? { color: colorLine.value.trim().toLowerCase() } : {}),
    ...(categoryLine ? { category: sanitizeTitle(unescapeText(categoryLine.value)).slice(0, 64) } : {}),
  };
};

export interface ParseOptions {
  /** The zone times are converted to; defaults to this machine's. */
  zone?: string;
}

/** Parse a whole `.ics` document. */
export const parseIcs = (text: string, options: ParseOptions = {}): IcsParseResult => {
  const zone = options.zone ?? localZone();
  const lines = contentLines(text.replace(/^\uFEFF/, ""));
  if (lines.length === 0 || lines[0].trim().toUpperCase() !== "BEGIN:VCALENDAR") {
    return { events: [], problems: [], fatal: "notCalendar" };
  }
  const raws: RawEvent[] = [];
  let current: RawEvent | null = null;
  let alarm: ContentLine[] | null = null;
  let skipDepth = 0;
  let closed = false;
  for (const line of lines.slice(1)) {
    const parsed = parseContentLine(line);
    if (!parsed) continue;
    const { name, value } = parsed;
    const upper = value.trim().toUpperCase();
    if (name === "BEGIN") {
      if (skipDepth > 0) skipDepth += 1;
      else if (upper === "VEVENT" && current === null) current = { props: [], alarms: [] };
      else if (upper === "VALARM" && current !== null) alarm = [];
      else skipDepth = 1;
      continue;
    }
    if (name === "END") {
      if (skipDepth > 0) skipDepth -= 1;
      else if (upper === "VALARM" && alarm !== null && current !== null) {
        const trigger = alarm.find((p) => p.name === "TRIGGER");
        if (trigger) current.alarms.push(trigger);
        alarm = null;
      } else if (upper === "VEVENT" && current !== null) {
        raws.push(current);
        current = null;
      } else if (upper === "VCALENDAR") closed = true;
      continue;
    }
    if (skipDepth > 0) continue;
    if (alarm !== null) alarm.push(parsed);
    else if (current !== null) current.props.push(parsed);
  }
  if (!closed || current !== null) return { events: [], problems: [], fatal: "truncated" };
  const problems: IcsProblem[] = [];
  const events: ParsedIcsEvent[] = [];
  raws.forEach((raw, index) => {
    const event = convert(raw, index, zone, problems);
    if (event) events.push(event);
  });
  if (events.length === 0 && problems.length === 0) return { events, problems, fatal: "empty" };
  return { events, problems };
};
