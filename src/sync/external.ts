/**
 * External calendars: read-only events that sit beside the user's own entries.
 *
 * They are never written into a note and never create one; they live in memory
 * (see externalStore.ts) and are drawn as their own layer. Pure types and
 * helpers only, so this module can be imported from any layer and asserted
 * under plain node.
 */

/** What a source reads from. */
export type ExternalKind = "file" | "macos";

/** One configured source, as stored in data.json. */
export interface ExternalCalendarSetting {
  id: string;
  kind: ExternalKind;
  name: string;
  /** `#rrggbb` */
  color: string;
  enabled: boolean;
  /** `file`: the vault path of the `.ics` file. */
  path?: string;
  /** `macos`: the names of the Calendar app calendars to show. */
  calendars?: string[];
}

/** One event of an external calendar. */
export interface ExternalEvent {
  sourceId: string;
  sourceName: string;
  /** Unique within its source; for a repeating event it includes the day. */
  uid: string;
  title: string;
  start: string;
  /** Inclusive. */
  end: string;
  /** `HH:mm` on the first day, when the event has a time. */
  startTime?: string;
  /** `HH:mm` on the last day. */
  endTime?: string;
  color: string;
}

/** The span a source is asked for, `YYYY-MM-DD` both ends inclusive. */
export interface ExternalRange {
  from: string;
  to: string;
}

/**
 * Something events can be read from. A source only reads: nothing here ever
 * writes back.
 */
export interface ExternalSource {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly enabled: boolean;
  load(range: ExternalRange): Promise<ExternalEvent[]>;
}

/** Why a source shows nothing, or that it shows something. */
export type ExternalState =
  | "loading"
  | "ok"
  /** The file is gone. */
  | "missing"
  /** The file or the app answered with something unusable. */
  | "unreadable"
  /** The system has not (or no longer) allowed the read. */
  | "unauthorized"
  /** The bridge cannot run here (no Calendar app, timed out). */
  | "unavailable";

export interface ExternalStatus {
  state: ExternalState;
  /** Events the source currently contributes. */
  count: number;
}

/** A load failure a source reports with the state it maps to. */
export class ExternalLoadError extends Error {
  constructor(readonly state: Exclude<ExternalState, "loading" | "ok">) {
    super(state);
  }
}

const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const NAME_MAX = 60;

/** The sources in data.json, or what is usable of them (it is arbitrary JSON). */
export const normalizeExternalCalendars = (value: unknown): ExternalCalendarSetting[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: ExternalCalendarSetting[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== "string" || r.id.length === 0 || r.id.length > 64 || seen.has(r.id)) continue;
    const kind: ExternalKind | null = r.kind === "file" || r.kind === "macos" ? r.kind : null;
    if (kind === null) continue;
    if (typeof r.color !== "string" || !COLOR_PATTERN.test(r.color)) continue;
    const name = typeof r.name === "string" ? r.name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : "";
    const base = { id: r.id, kind, name: name || r.id, color: r.color.toLowerCase(), enabled: r.enabled === true };
    if (kind === "file") {
      if (typeof r.path !== "string" || r.path.length === 0) continue;
      seen.add(r.id);
      result.push({ ...base, path: r.path });
    } else {
      seen.add(r.id);
      const calendars = Array.isArray(r.calendars)
        ? r.calendars.filter((c): c is string => typeof c === "string" && c.length > 0 && c.length <= 200)
        : [];
      result.push({ ...base, calendars: [...new Set(calendars)] });
    }
  }
  return result;
};

/** The events covering a day, in start-time order (all-day first). */
export const externalOnDay = (events: readonly ExternalEvent[], day: string): ExternalEvent[] =>
  events
    .filter((e) => e.start <= day && day <= e.end)
    .sort((a, b) => {
      const ka = a.start === day ? (a.startTime ?? "") : "";
      const kb = b.start === day ? (b.startTime ?? "") : "";
      return ka.localeCompare(kb) || a.title.localeCompare(b.title);
    });

/** A stable key for lists and memo comparisons. */
export const externalKey = (e: ExternalEvent): string => `${e.sourceId}|${e.uid}|${e.start}`;

/** How many weeks either side of the shown month a bridge source reads. */
export const RANGE_WEEKS = 6;

/**
 * The days a range-based source is asked for while a month is shown: the whole
 * month plus a few weeks either side, which covers every cell of the grid and
 * the next page turn in either direction.
 */
export const rangeAround = (anchor: string): ExternalRange => {
  const [y, m] = anchor.split("-").map(Number);
  const first = `${y}-${String(m).padStart(2, "0")}-01`;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const pad = RANGE_WEEKS * 7;
  const shift = (iso: string, days: number): string => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  return {
    from: shift(first, -pad),
    to: shift(`${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`, pad),
  };
};

/** Whether a loaded range already holds every day of the needed one. */
export const covers = (loaded: ExternalRange | undefined, needed: ExternalRange): boolean =>
  loaded !== undefined && loaded.from <= needed.from && needed.to <= loaded.to;
