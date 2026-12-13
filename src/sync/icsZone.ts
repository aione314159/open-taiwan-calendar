/**
 * Time zone arithmetic from the runtime's own zone data (`Intl`).
 *
 * No time zone database is bundled: an offset is whatever the engine says for
 * that zone at that instant, so daylight-saving rules stay correct without this
 * plugin shipping or updating any. Pure; runs under plain node.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

const formatterFor = (zone: string): Intl.DateTimeFormat => {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, f);
  }
  return f;
};

/** The zone this machine runs in, e.g. `Asia/Taipei`. */
export const localZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Whether the runtime knows a zone name. */
export const isKnownZone = (zone: string): boolean => {
  try {
    formatterFor(zone);
    return true;
  } catch {
    return false;
  }
};

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The wall-clock reading of an instant in a zone. */
export interface WallClock {
  /** `YYYY-MM-DD` */
  date: string;
  /** `HH:mm` */
  time: string;
}

const partsAt = (ms: number, zone: string): number[] => {
  const map: Record<string, number> = {};
  for (const part of formatterFor(zone).formatToParts(new Date(ms))) {
    if (part.type !== "literal") map[part.type] = Number(part.value);
  }
  // Some engines print midnight as hour 24 with hour12:false
  return [map.year, map.month, map.day, map.hour % 24, map.minute, map.second];
};

/** Minutes the zone is ahead of UTC at an instant (+480 for Taipei). */
export const offsetMinutesAt = (ms: number, zone: string): number => {
  const [y, mo, d, h, mi, s] = partsAt(ms, zone);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
};

/** The wall clock a zone shows at an instant. */
export const wallClockAt = (ms: number, zone: string): WallClock => {
  const [y, mo, d, h, mi] = partsAt(ms, zone);
  return { date: `${y}-${pad2(mo)}-${pad2(d)}`, time: `${pad2(h)}:${pad2(mi)}` };
};

/**
 * The instant at which a zone's wall clock reads the given time. A time the
 * zone skips (the hour lost to daylight saving) resolves to the instant just
 * after the gap; a repeated hour resolves to its first occurrence.
 */
export const zonedToEpoch = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  zone: string
): number => {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = guess - offsetMinutesAt(guess, zone) * 60000;
  const refined = guess - offsetMinutesAt(first, zone) * 60000;
  return refined;
};

/** `+0800` / `-0430` for an offset in minutes. */
export const formatOffset = (minutes: number): string => {
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `${sign}${pad2(Math.floor(abs / 60))}${pad2(abs % 60)}`;
};

/** A zone's abbreviation at an instant (`CST`, `EDT`, or `GMT+8` where the runtime has no short name). */
export const zoneAbbreviation = (ms: number, zone: string): string => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(new Date(ms));
  return parts.find((p) => p.type === "timeZoneName")?.value ?? zone;
};

/** One change of UTC offset: the instant, and the offsets either side of it. */
export interface ZoneTransition {
  /** Epoch ms of the first instant on the new offset. */
  at: number;
  from: number;
  to: number;
}

const DAY_MS = 86_400_000;

/**
 * The offset changes of a zone during one calendar year (UTC days), found by
 * sampling the offset once a day and bisecting to the minute where it moves.
 */
export const transitionsInYear = (year: number, zone: string): ZoneTransition[] => {
  const result: ZoneTransition[] = [];
  let day = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  let before = offsetMinutesAt(day, zone);
  for (; day < end; day += DAY_MS) {
    const next = day + DAY_MS;
    const after = offsetMinutesAt(next, zone);
    if (after !== before) {
      let lo = day;
      let hi = next;
      while (hi - lo > 60_000) {
        const mid = Math.floor((lo + hi) / 120_000) * 60_000;
        if (offsetMinutesAt(mid, zone) === before) lo = mid;
        else hi = mid;
      }
      result.push({ at: hi, from: before, to: after });
      before = after;
    }
  }
  return result;
};
