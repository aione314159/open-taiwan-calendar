import type { CalendarEvent } from "./types";

/**
 * How an entry's time of day reads in a list.
 *
 * Kept apart from the reminder time on purpose: an entry at 18:00 whose
 * reminder fires at 17:00 used to show only the 17:00, which read as the
 * event's time. The event's own time is shown plainly, and the reminder is
 * marked with a bell.
 *
 * Imports no Obsidian API, so it can be asserted under plain node.
 */

const BELL = "🔔";
const DASH = "–";

/** "18:00", "18:00–20:00", "–20:00" (ends only) or "" for an all-day entry. */
export const formatEventTime = (event: Pick<CalendarEvent, "startTime" | "endTime">): string => {
  const { startTime, endTime } = event;
  if (startTime && endTime) return `${startTime}${DASH}${endTime}`;
  if (startTime) return startTime;
  return endTime ? `${DASH}${endTime}` : "";
};

/**
 * The time column of a list row: the event time first, then the reminder as a
 * bell, with its time only when it differs from the event's start. An entry
 * with no event time shows its reminder time after the bell, as it always showed
 * it.
 */
export const formatRowTime = (event: Pick<CalendarEvent, "startTime" | "endTime" | "reminder">): string => {
  const time = formatEventTime(event);
  const remind = event.reminder;
  if (!remind) return time;
  const bell = remind.time === event.startTime ? BELL : `${BELL} ${remind.time}`;
  return time ? `${time} ${bell}` : bell;
};
