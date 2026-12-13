import { addDays, diffDays } from "./dateMath";
import type { CalendarEvent } from "./types";

/**
 * Moving an entry to another start day, without ever leaving it half moved.
 *
 * An entry lives in the frontmatter of every daily note its range covers, so a
 * move is several note writes. The old `upsertEvent` clears the old days first
 * and writes the new ones after, which means a failure in the middle can leave
 * the entry in neither place. This module does it the other way round (write
 * the new days, only then clear the days no longer covered) and rolls back to
 * the original if any step fails.
 *
 * It is pure over a small note-access interface so the failure paths can be
 * asserted under plain node; noteStore.ts provides the Obsidian implementation.
 * It imports nothing from Obsidian.
 */

/** The note-level operations a move needs. Entries are the whole list of one day's note. */
export interface MoveIo {
  /** Make sure the day's note exists; false when it cannot be created. */
  ensure(day: string): Promise<boolean>;
  /** The day's entries, or null when the note does not exist. */
  read(day: string): CalendarEvent[] | null;
  /** Replace the day's entries. May throw. */
  write(day: string, entries: CalendarEvent[]): Promise<void>;
}

/** The entry shifted so it starts on `start`, keeping its length. */
export const shiftedTo = (event: CalendarEvent, start: string): CalendarEvent => ({
  ...event,
  start,
  end: addDays(start, diffDays(event.start, event.end)),
});

/** Every day a range covers, inclusive. */
export const daysBetween = (start: string, end: string): string[] =>
  Array.from({ length: diffDays(start, end) + 1 }, (_, i) => addDays(start, i));

const without = (entries: CalendarEvent[], id: string): CalendarEvent[] =>
  entries.filter((e) => e.id !== id);

export interface MoveResult {
  ok: boolean;
  /** Days that could not be written; empty when ok. */
  failed: string[];
  /** Days whose note this move created. */
  created: string[];
}

/**
 * Write `edited` in place of `previous`.
 *
 * Order: new days first (replacing the entry by id), then the days that the new
 * range no longer covers. On any failure every day touched so far is put back:
 * days of the old range get `previous` again, days only the new range covers
 * lose the entry. The rollback is best-effort per day, since the thing that
 * failed may be failing again.
 */
export const moveEntry = async (
  io: MoveIo,
  previous: CalendarEvent,
  edited: CalendarEvent,
  sort: (events: CalendarEvent[]) => CalendarEvent[] = (e) => e
): Promise<MoveResult> => {
  const oldDays = daysBetween(previous.start, previous.end);
  const newDays = daysBetween(edited.start, edited.end);
  const oldSet = new Set(oldDays);
  const newSet = new Set(newDays);
  const written: string[] = [];
  const created: string[] = [];

  const rollback = async (): Promise<void> => {
    for (const day of written) {
      try {
        const entries = io.read(day) ?? [];
        await io.write(day, oldSet.has(day) ? sort([...without(entries, previous.id), previous]) : without(entries, previous.id));
      } catch {
        // Best effort: the failure that got us here may still be in force
      }
    }
  };

  for (const day of newDays) {
    let ok = false;
    try {
      const existed = io.read(day) !== null;
      ok = await io.ensure(day);
      if (ok) {
        if (!existed) created.push(day);
        const entries = io.read(day) ?? [];
        await io.write(day, sort([...without(entries, edited.id), edited]));
        written.push(day);
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      await rollback();
      return { ok: false, failed: [day], created: [] };
    }
  }

  // Stale days are cleared last, so a failure above never loses the entry
  const stale = oldDays.filter((day) => !newSet.has(day));
  const cleared: string[] = [];
  for (const day of stale) {
    const entries = io.read(day);
    if (!entries) continue;
    try {
      await io.write(day, without(entries, previous.id));
      cleared.push(day);
    } catch {
      // Put back the days cleared so far, then undo the new range
      for (const back of cleared) {
        try {
          await io.write(back, sort([...without(io.read(back) ?? [], previous.id), previous]));
        } catch {
          // best effort
        }
      }
      await rollback();
      return { ok: false, failed: [day], created: [] };
    }
  }
  return { ok: true, failed: [], created };
};
