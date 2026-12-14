import { addDays, diffDays } from "../event/dateMath";
import { occurrenceStarts } from "../event/recurrence";
import type { CalendarEvent } from "../event/types";
import { BridgeError, runProcess } from "./bridgeProcess";
import type { ExecFile, RunLimits } from "./bridgeProcess";
import type { ExternalEvent, ExternalRange } from "./external";
import { readRrule } from "./icsImport";
import { localZone } from "./icsZone";
import { ARG_MARK, READ_SCRIPT } from "./macosScripts";

/**
 * Reading the macOS Calendar app through the system's own `osascript`.
 *
 * The program is a fixed constant (macosScripts.ts); calendar names and the date
 * range travel as separate arguments, each behind a fixed marker, and are never
 * part of the program text. The process is started with an argument array, never
 * through a shell, with a time limit and an output size limit.
 *
 * Everything that is pure (building the arguments, reading the answer, expanding
 * repeating events) is here and asserted without a Mac; `fetchExecFile` is the
 * only part that touches Node, and it is only called on a Mac desktop.
 */

/** The system's script runner. An absolute path, so nothing on PATH can stand in for it. */
export const OSASCRIPT = "/usr/bin/osascript";

/** How long one read may take: the first one waits for the permission prompt. */
export const READ_LIMITS: RunLimits = { timeoutMs: 30_000, maxBytes: 4_000_000 };

/**
 * The argument array for running `script` with `args`: the language and the
 * program, then each argument behind the marker. The marker is why a calendar
 * called `-e` or `--help` cannot be taken for an option.
 */
export const buildOsascriptArgs = (script: string, args: readonly string[]): string[] => [
  "-l",
  "JavaScript",
  "-e",
  script,
  ...args.map((arg) => `${ARG_MARK}${arg}`),
];

/**
 * Fetch Node's `execFile`. Only called on a Mac desktop; elsewhere Node is not
 * there to load, which is why this is a call-time `require` and not an import at
 * the top of a module (that would be evaluated, and fail, when the plugin loads
 * on a phone). esbuild leaves `require("child_process")` alone because Node's
 * built-in modules are listed as external in esbuild.config.mjs, and Obsidian's
 * desktop runtime supplies `require`.
 */
export const fetchExecFile = (): Promise<ExecFile> =>
  new Promise((resolve, reject) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- see the comment above
      const cp: typeof import("child_process") = require("child_process");
      resolve(cp.execFile);
    } catch {
      reject(new BridgeError("unavailable"));
    }
  });

const run = (exec: ExecFile, args: string[]): Promise<string> =>
  runProcess(exec, OSASCRIPT, buildOsascriptArgs(READ_SCRIPT, args), READ_LIMITS);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text.trim());
  } catch {
    throw new BridgeError("unreadable");
  }
};

/** The calendar names in an answer: strings only, each once. */
export const parseCalendarNames = (stdout: string): string[] => {
  const value = parseJson(stdout);
  if (!Array.isArray(value)) throw new BridgeError("unreadable");
  return [...new Set(value.filter((v): v is string => typeof v === "string" && v.length > 0))];
};

/** One event as the script prints it. */
export interface RawMacEvent {
  calendar: string;
  uid: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  recurrence: string;
  /** Pushed by this plugin: not shown back. */
  ours: boolean;
}

export const parseMacEvents = (stdout: string): RawMacEvent[] => {
  const value = parseJson(stdout);
  if (!Array.isArray(value)) throw new BridgeError("unreadable");
  const result: RawMacEvent[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.uid !== "string" || typeof r.start !== "string" || typeof r.end !== "string") continue;
    if (Number.isNaN(Date.parse(r.start)) || Number.isNaN(Date.parse(r.end))) continue;
    result.push({
      calendar: typeof r.calendar === "string" ? r.calendar : "",
      uid: r.uid.slice(0, 255),
      title: typeof r.title === "string" ? r.title.replace(/\s+/g, " ").trim().slice(0, 200) : "",
      start: r.start,
      end: r.end,
      allDay: r.allDay === true,
      recurrence: typeof r.recurrence === "string" ? r.recurrence : "",
      ours: r.ours === true,
    });
  }
  return result;
};

const pad2 = (n: number): string => String(n).padStart(2, "0");
const localDate = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const localTime = (d: Date): string => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/**
 * The events of an answer, with repeating ones expanded to their occurrences
 * inside `range`. A repeat rule this plugin cannot express (see `readRrule`)
 * shows only the event's own first occurrence. Times are the machine's local
 * clock, which is what the Calendar app shows.
 */
export const expandMacEvents = (
  raw: readonly RawMacEvent[],
  range: ExternalRange,
  source: { id: string; name: string; color: string }
): ExternalEvent[] => {
  const out: ExternalEvent[] = [];
  for (const event of raw) {
    // What this plugin pushed is its own entry already; showing it again would double it
    if (event.ours) continue;
    const startAt = new Date(event.start);
    const endAt = new Date(event.end);
    const start = localDate(startAt);
    // An all-day event ends at the start of the day after (or the last second of its own day):
    // a second back lands on its last day either way
    const lastInstant = event.allDay ? new Date(endAt.getTime() - 1000) : endAt;
    let end = localDate(lastInstant);
    if (end < start) end = start;
    const startTime = event.allDay ? undefined : localTime(startAt);
    const endTime = event.allDay || end === start && localTime(endAt) === startTime ? undefined : localTime(endAt);
    const base = { sourceId: source.id, sourceName: source.name, color: source.color, title: event.title };
    const timeFields = {
      ...(startTime !== undefined ? { startTime } : {}),
      ...(endTime !== undefined ? { endTime } : {}),
    };
    const rule = event.recurrence ? readRrule(event.recurrence.replace(/^RRULE:/i, ""), start, localZone()) : null;
    if (!rule) {
      if (end >= range.from && start <= range.to) {
        out.push({ ...base, ...timeFields, uid: `${event.uid}@${start}`, start, end });
      }
      continue;
    }
    const series = { start, end, repeat: rule } as CalendarEvent;
    const span = diffDays(start, end);
    for (const day of occurrenceStarts(series, range.from, range.to)) {
      out.push({ ...base, ...timeFields, uid: `${event.uid}@${day}`, start: day, end: addDays(day, span) });
    }
  }
  return out;
};

/** The calendars in the Calendar app. The first call is where the system asks for permission. */
export const listCalendars = async (exec: ExecFile): Promise<string[]> =>
  parseCalendarNames(await run(exec, ["list"]));

/** The events of the named calendars in a range, expanded. */
export const readCalendarEvents = async (
  exec: ExecFile,
  names: readonly string[],
  range: ExternalRange,
  source: { id: string; name: string; color: string }
): Promise<ExternalEvent[]> => {
  if (names.length === 0) return [];
  // The range is widened by a day each side: the script compares instants, and the
  // range here is local days
  const from = `${addDays(range.from, -1)}T00:00:00.000Z`;
  const to = `${addDays(range.to, 2)}T00:00:00.000Z`;
  // One run per calendar, so the time limit applies to each calendar and not to
  // their sum: a single holiday calendar takes about 12 s (measured)
  const raw: RawMacEvent[] = [];
  for (const name of names) {
    raw.push(...parseMacEvents(await run(exec, ["events", from, to, JSON.stringify([name])])));
  }
  return expandMacEvents(raw, range, source);
};
