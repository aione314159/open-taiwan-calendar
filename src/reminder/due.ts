import { addDays, diffDays } from "../event/dateMath";
import { expandEvents, reminderKey } from "../event/recurrence";
import type { CalendarEvent } from "../event/types";

/**
 * Which reminders are due, as a pure function of the entries and what has
 * already fired. Split out of the scheduler so a repeating entry's second year
 * can be exercised without Obsidian or a clock.
 *
 * Imports nothing from Obsidian.
 */

/** One reminder occurrence that should fire now. */
export interface DueItem {
  event: CalendarEvent;
  daysUntil: number;
  offset: number;
  /** The key to record in the fired state. */
  key: string;
}

/**
 * The entries a sweep has to look at: ordinary entries as stored, and for a
 * series the occurrences that could fire today (those starting from today up to
 * its largest lead time; one that has begun never fires). A series with no
 * reminder contributes nothing.
 */
export const reminderCandidates = (stored: readonly CalendarEvent[], today: string): CalendarEvent[] =>
  stored.flatMap((event) => {
    if (!event.repeat) return [event];
    if (!event.reminder) return [];
    return expandEvents([event], today, addDays(today, Math.max(...event.reminder.offsets)));
  });

/**
 * The reminders due at `today` / `nowTime` (`HH:mm`).
 *
 * `fired` holds the keys already announced and `snoozed` says whether a key is
 * currently pushed back. A done entry, a reminder not yet due, and one whose
 * entry has already begun (a missed "3 days before" is noise by then) are left
 * out, exactly as the scheduler always did.
 */
export const collectDue = (
  candidates: readonly CalendarEvent[],
  fired: Readonly<Record<string, string>>,
  today: string,
  nowTime: string,
  snoozed: (key: string) => boolean
): DueItem[] => {
  const due: DueItem[] = [];
  for (const event of candidates) {
    const rule = event.reminder;
    if (!rule || event.done) continue;
    for (const offset of rule.offsets) {
      const key = reminderKey(event, offset);
      if (fired[key]) continue;
      if (snoozed(key)) continue;
      const fireDate = addDays(event.start, -offset);
      if (fireDate > today) continue;
      if (fireDate === today && nowTime < rule.time) continue;
      if (today > event.start) continue;
      due.push({ event, daysUntil: diffDays(today, event.start), offset, key });
    }
  }
  return due;
};
