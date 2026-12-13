import { formatOffset, offsetMinutesAt, transitionsInYear, zoneAbbreviation } from "./icsZone";
import type { ZoneTransition } from "./icsZone";

/**
 * A VTIMEZONE component for a zone, built from the runtime's own zone data.
 *
 * No time zone database ships with the plugin: the offsets and the dates they
 * change on are read from `Intl` for the given year. A zone that never changes
 * offset gets one STANDARD observance; one with daylight saving gets a STANDARD
 * and a DAYLIGHT observance that repeat yearly on the same nth (or last)
 * weekday of the month as that year's change did. That is exactly how calendar
 * apps write them, and it is right for any zone whose rule has been stable, which
 * covers the zones in use today; a year before a rule changed is approximated.
 */

const pad2 = (n: number): string => String(n).padStart(2, "0");

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** `19700101T000000` style local stamp from UTC fields of an already-shifted epoch. */
const localStamp = (shifted: Date): string =>
  `${shifted.getUTCFullYear()}${pad2(shifted.getUTCMonth() + 1)}${pad2(shifted.getUTCDate())}` +
  `T${pad2(shifted.getUTCHours())}${pad2(shifted.getUTCMinutes())}${pad2(shifted.getUTCSeconds())}`;

const observance = (t: ZoneTransition, zone: string): string[] => {
  // The change is written in the wall clock that was running just before it
  const local = new Date(t.at + t.from * 60_000);
  const day = local.getUTCDate();
  const month = local.getUTCMonth() + 1;
  const weekday = WEEKDAYS[local.getUTCDay()];
  const daysInMonth = new Date(Date.UTC(local.getUTCFullYear(), month, 0)).getUTCDate();
  const nth = day + 7 > daysInMonth ? -1 : Math.ceil(day / 7);
  return [
    t.to > t.from ? "BEGIN:DAYLIGHT" : "BEGIN:STANDARD",
    `DTSTART:${localStamp(local)}`,
    `TZOFFSETFROM:${formatOffset(t.from)}`,
    `TZOFFSETTO:${formatOffset(t.to)}`,
    `TZNAME:${zoneAbbreviation(t.at, zone)}`,
    `RRULE:FREQ=YEARLY;BYMONTH=${month};BYDAY=${nth}${weekday}`,
    t.to > t.from ? "END:DAYLIGHT" : "END:STANDARD",
  ];
};

/** The lines of the VTIMEZONE for `zone`, using `year`'s offsets. */
export const vtimezoneLines = (zone: string, year: number): string[] => {
  const transitions = transitionsInYear(year, zone);
  const body: string[] = [];
  if (transitions.length === 0) {
    const offset = offsetMinutesAt(Date.UTC(year, 5, 1), zone);
    body.push(
      "BEGIN:STANDARD",
      "DTSTART:19700101T000000",
      `TZOFFSETFROM:${formatOffset(offset)}`,
      `TZOFFSETTO:${formatOffset(offset)}`,
      `TZNAME:${zoneAbbreviation(Date.UTC(year, 5, 1), zone)}`,
      "END:STANDARD"
    );
  } else {
    for (const t of transitions) body.push(...observance(t, zone));
  }
  return ["BEGIN:VTIMEZONE", `TZID:${zone}`, ...body, "END:VTIMEZONE"];
};
