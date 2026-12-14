import { addDays } from "../event/dateMath";
import type { CalendarEvent, RepeatRule } from "../event/types";

/**
 * Pushing the plugin's own entries into the macOS Calendar app: the pure half.
 *
 * Only what is decided here without a Mac: which events carry the plugin's
 * marker, what each entry becomes, and what has to be created, updated or
 * removed. Running the push (macosWriter.ts) never touches an event that does
 * not carry the marker.
 */

/** Every event this plugin creates starts its notes with this, then the entry id and a closing bracket. */
export const MARKER_PREFIX = "[open-taiwan-calendar:";

export const markerFor = (id: string): string => `${MARKER_PREFIX}${id}]`;

/** The second line of a pushed event's notes. */
export const NOTE_BODY =
  "Managed by Open Taiwan Calendar. Changes made here are overwritten; edit the entry in Obsidian instead.";

/** The notes written into a pushed event. The first line is the marker. */
export const noteFor = (id: string): string => `${markerFor(id)}\n${NOTE_BODY}`;

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const NOTE_PATTERN = /^\[open-taiwan-calendar:([A-Za-z0-9_-]{1,64})\]/;

/** The entry id a notes field is marked with, or null when it carries no marker. */
export const idFromNote = (note: string): string | null => NOTE_PATTERN.exec(note)?.[1] ?? null;

/** One entry as it is sent to the Calendar app. Dates are ISO instants. */
export interface PushItem {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  /** An iCalendar rule the Calendar app understands, or "" for a single event. */
  recurrence: string;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

const localInstant = (day: string, clock: string): Date => {
  const [y, m, d] = day.split("-").map(Number);
  const [h, min] = clock.split(":").map(Number);
  return new Date(y, m - 1, d, h, min, 0, 0);
};

const utcStamp = (d: Date): string =>
  `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;

/** The Calendar app's repeat rule for one of this plugin's: the same three kinds, ending at the end of the last day. */
export const recurrenceFor = (repeat: RepeatRule | undefined): string => {
  if (!repeat) return "";
  const parts = [`FREQ=${repeat.freq.toUpperCase()}`, "INTERVAL=1"];
  if (repeat.until) parts.push(`UNTIL=${utcStamp(localInstant(repeat.until, "23:59"))}`);
  return parts.join(";");
};

/** What an entry becomes in the Calendar app; null for an id the marker cannot carry. */
export const pushItemFor = (event: CalendarEvent): PushItem | null => {
  if (!ID_PATTERN.test(event.id)) return null;
  const recurrence = recurrenceFor(event.repeat);
  if (!event.startTime) {
    // All day: from midnight of the first day to midnight after the last
    return {
      id: event.id,
      title: event.title,
      start: localInstant(event.start, "00:00").toISOString(),
      end: localInstant(addDays(event.end, 1), "00:00").toISOString(),
      allDay: true,
      recurrence,
    };
  }
  const start = localInstant(event.start, event.startTime);
  let end: Date;
  if (event.endTime) {
    end = localInstant(event.end, event.endTime);
    if (end <= start) end = new Date(start.getTime() + 60 * 60 * 1000);
  } else {
    // No end time: an hour, but never past the end of its own day
    end = new Date(start.getTime() + 60 * 60 * 1000);
    const lastMinute = localInstant(event.start, "23:59");
    if (event.end === event.start && end > lastMinute) end = lastMinute > start ? lastMinute : start;
    if (event.end !== event.start) end = localInstant(event.end, "23:59");
  }
  return { id: event.id, title: event.title, start: start.toISOString(), end: end.toISOString(), allDay: false, recurrence };
};

/** A short string that changes whenever anything sent to the Calendar app would. */
export const signature = (item: PushItem): string =>
  [item.title, item.start, item.end, item.allDay ? "1" : "0", item.recurrence].join("\u0001");

/** The local record of what was pushed: entry id, the Calendar app's own id for it, and what was sent. */
export interface PushedEntry {
  id: string;
  systemId: string;
  sig: string;
}

/** The mapping in data.json, or what is usable of it (it is arbitrary JSON). */
export const normalizePushed = (value: unknown): PushedEntry[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: PushedEntry[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || !ID_PATTERN.test(r.id) || seen.has(r.id)) continue;
    if (typeof r.systemId !== "string" || r.systemId.length === 0 || r.systemId.length > 255) continue;
    seen.add(r.id);
    result.push({ id: r.id, systemId: r.systemId, sig: typeof r.sig === "string" ? r.sig.slice(0, 2000) : "" });
  }
  return result;
};

/** The settings for pushing. Off, with no calendar chosen and nothing pushed, by default. */
export interface MacosPushSetting {
  enabled: boolean;
  /** The name of the one Calendar app calendar entries are pushed into. */
  calendar: string;
  /** Whether the user has confirmed the first push (and so seen what it would send). */
  confirmed: boolean;
  mapping: PushedEntry[];
}

export const normalizeMacosPush = (value: unknown): MacosPushSetting => {
  const r = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const calendar = typeof r.calendar === "string" ? r.calendar.slice(0, 200) : "";
  return {
    enabled: r.enabled === true && calendar !== "" && r.confirmed === true,
    calendar,
    confirmed: r.confirmed === true,
    mapping: normalizePushed(r.mapping),
  };
};

export interface PushPlan {
  create: PushItem[];
  update: Array<PushItem & { systemId: string }>;
  /** Entries already in the Calendar app exactly as they would be sent. */
  keep: PushedEntry[];
  /** Pushed events whose entry no longer exists. */
  remove: Array<{ id: string; systemId: string }>;
}

/**
 * What to do, given the entries, the local record, and what the Calendar app
 * really holds (`present`: entry id to its system id, from the marker scan).
 *
 * The scan is the truth about what exists: an event the user deleted in the
 * Calendar app is created again, and an event whose record was lost is paired
 * again by its marker and updated. `all` sends everything again.
 */
export const planPush = (
  events: readonly CalendarEvent[],
  mapping: readonly PushedEntry[],
  present: ReadonlyMap<string, string>,
  all = false
): PushPlan => {
  const known = new Map(mapping.map((m) => [m.id, m]));
  const plan: PushPlan = { create: [], update: [], keep: [], remove: [] };
  const wanted = new Set<string>();
  for (const event of events) {
    const item = pushItemFor(event);
    if (!item || wanted.has(item.id)) continue;
    wanted.add(item.id);
    const systemId = present.get(item.id);
    if (systemId === undefined) {
      plan.create.push(item);
      continue;
    }
    const sig = signature(item);
    const record = known.get(item.id);
    if (!all && record && record.systemId === systemId && record.sig === sig) {
      plan.keep.push(record);
    } else {
      plan.update.push({ ...item, systemId });
    }
  }
  for (const [id, systemId] of present) {
    if (!wanted.has(id)) plan.remove.push({ id, systemId });
  }
  return plan;
};
