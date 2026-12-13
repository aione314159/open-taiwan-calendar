import { diffDays } from "../event/dateMath";
import { sanitizeUid } from "../event/sanitize";
import type { CalendarEvent, ReminderRule } from "../event/types";
import { UID_DOMAIN } from "./icsExport";
import type { ParsedIcsEvent } from "./icsImport";

/**
 * What importing a parsed file would do, decided before anything is written.
 *
 * Pure: the parsed events and the entries already in the vault in, a list of
 * rows out (new / already there / to update / cannot import). The dialog shows
 * the rows; only the ones the user leaves ticked are written.
 */

export type ImportStatus = "new" | "exists" | "update" | "invalid";

/** Why a row cannot be imported. */
export type InvalidReason = "tooLong";

export interface ImportRow {
  parsed: ParsedIcsEvent;
  status: ImportStatus;
  /** The entry to write: the new entry, or the existing one with the file's changes applied. */
  event: CalendarEvent;
  /** The entry as it is now, for `update`. */
  previous?: CalendarEvent;
  reason?: InvalidReason;
}

export interface PlanOptions {
  /** Entries already in the vault. */
  existing: readonly CalendarEvent[];
  /** Colours for an entry the file gave none for. */
  reminderColor: string;
  eventColor: string;
  /** Title for an event with none. */
  untitled: string;
  /** The most days one entry may span. */
  maxDays: number;
  /** Source of ids for new entries; defaults to `crypto.randomUUID`. */
  makeId?: () => string;
  /** Used as `createdAt` of new entries. */
  now?: string;
  /** Compare and carry the start / end times of day (timed events). */
  withTimes?: boolean;
}

const OWN_UID = new RegExp(`^([A-Za-z0-9_-]{1,64})@${UID_DOMAIN}$`);

/** The entry id inside a UID this plugin made, or null for anyone else's UID. */
export const ownIdOf = (uid: string): string | null => OWN_UID.exec(uid)?.[1] ?? null;

const sameReminder = (a: ReminderRule | null, b: ReminderRule | null): boolean => {
  if (a === null || b === null) return a === b;
  const left = [...a.offsets].sort((x, y) => y - x).join(",");
  const right = [...b.offsets].sort((x, y) => y - x).join(",");
  return a.time === b.time && left === right;
};

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
  (a ?? []).join(",") === (b ?? []).join(",");

/** The existing entry a file's event stands for, by UID first and then by this plugin's own id scheme. */
const findExisting = (
  existing: readonly CalendarEvent[],
  uid: string
): CalendarEvent | undefined => {
  const byUid = existing.find((e) => e.uid !== undefined && sanitizeUid(e.uid) === uid);
  if (byUid) return byUid;
  const id = ownIdOf(uid);
  return id === null ? undefined : existing.find((e) => e.id === id);
};

/** The fields of `previous` the file changes, applied. Fields the file does not carry stay as they were. */
const applied = (
  previous: CalendarEvent,
  parsed: ParsedIcsEvent,
  title: string,
  options: PlanOptions
): CalendarEvent => {
  const next: CalendarEvent = { ...previous, title, start: parsed.start, end: parsed.end };
  if (options.withTimes) {
    if (parsed.startTime) next.startTime = parsed.startTime;
    else delete next.startTime;
    if (parsed.endTime) next.endTime = parsed.endTime;
    else delete next.endTime;
  }
  // No alarm in the file leaves the local reminder alone
  if (parsed.reminder) next.reminder = parsed.reminder;
  if (!parsed.repeatFirstOnly) {
    if (parsed.repeat) {
      next.repeat = parsed.repeat;
      const doneDates = parsed.doneDates ?? previous.doneDates;
      if (doneDates) next.doneDates = doneDates;
    } else {
      delete next.repeat;
      delete next.doneDates;
    }
  }
  if (parsed.done !== undefined && !next.repeat) next.done = parsed.done;
  if (parsed.color) next.color = parsed.color;
  if (parsed.category !== undefined) {
    if (parsed.category) next.category = parsed.category;
    else delete next.category;
  }
  return next;
};

const unchanged = (a: CalendarEvent, b: CalendarEvent, options: PlanOptions): boolean =>
  a.title === b.title &&
  a.start === b.start &&
  a.end === b.end &&
  (!options.withTimes || (a.startTime === b.startTime && a.endTime === b.endTime)) &&
  sameReminder(a.reminder, b.reminder) &&
  a.repeat?.freq === b.repeat?.freq &&
  a.repeat?.until === b.repeat?.until &&
  sameList(a.doneDates, b.doneDates) &&
  a.done === b.done &&
  a.color === b.color &&
  a.category === b.category;

export const planImport = (
  parsed: readonly ParsedIcsEvent[],
  options: PlanOptions
): ImportRow[] => {
  const makeId = options.makeId ?? (() => crypto.randomUUID());
  const now = options.now ?? new Date().toISOString();
  // Within one file the same UID is the same entry: the later copy is the newer
  const seen = new Set<string>();
  return parsed.map((event) => {
    const title = event.title || options.untitled;
    const previous = findExisting(options.existing, event.uid);
    const tooLong = diffDays(event.start, event.end) + 1 > options.maxDays;
    if (previous) {
      const next = applied(previous, event, title, options);
      if (tooLong) return { parsed: event, status: "invalid", event: next, previous, reason: "tooLong" };
      return {
        parsed: event,
        status: unchanged(previous, next, options) ? "exists" : "update",
        event: next,
        previous,
      };
    }
    const own = ownIdOf(event.uid);
    const id = own !== null && !seen.has(own) ? own : makeId();
    seen.add(id);
    const created: CalendarEvent = {
      id,
      title,
      start: event.start,
      end: event.end,
      ...(options.withTimes && event.startTime ? { startTime: event.startTime } : {}),
      ...(options.withTimes && event.endTime ? { endTime: event.endTime } : {}),
      color: event.color ?? (event.reminder ? options.reminderColor : options.eventColor),
      ...(event.category ? { category: event.category } : {}),
      // An entry this plugin exported keeps its own id and needs no separate UID
      ...(own === null ? { uid: event.uid } : {}),
      reminder: event.reminder,
      createdAt: now,
      done: event.repeat ? false : (event.done ?? false),
      ...(event.repeat ? { repeat: event.repeat } : {}),
      ...(event.repeat && event.doneDates ? { doneDates: event.doneDates } : {}),
    };
    return tooLong
      ? ({ parsed: event, status: "invalid", event: created, reason: "tooLong" })
      : ({ parsed: event, status: "new", event: created });
  });
};
