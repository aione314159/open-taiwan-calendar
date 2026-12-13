import { App, Notice, TFile } from "obsidian";
import { getDateFromFile } from "obsidian-daily-notes-interface";
import { GRANULARITY, NoteType } from "../enum";
import { t } from "../i18n";
import { EventListModal } from "../view/EventListModal";
import { MoveEventModal } from "../view/MoveEventModal";
import { QuickAddEventModal } from "../view/QuickAddEventModal";
import type { QuickAddPreset } from "../view/QuickAddEventModal";
import { shiftedTo } from "./moveEvent";
import {
  deleteEvent,
  findEvent,
  moveEvent,
  refreshEvents,
  upsertEvent,
} from "./noteStore";
import type { TouchedNote, WriteResult } from "./noteStore";
import type { CalendarEvent } from "./types";

/**
 * The one door every event write goes through.
 *
 * Writing an entry has three consequences — the frontmatter of every daily note
 * its range covers, the generated checklist at the top of those notes, and the
 * calendar — and the last two are the easy ones to forget at a call site.
 * Routing the dialog, the context menu and the settings page through here is
 * what stops the three from disagreeing.
 */

/**
 * Re-read the vault after a write.
 *
 * Nothing else has to happen to the notes: the frontmatter *is* the display.
 * There was a generated checklist under the properties for a while, and it was
 * removed as a duplicate — Obsidian's property panel already shows every entry
 * at the top of the note, which is where they were asked to be.
 */
const settle = (app: App): void => refreshEvents(app);

/** How many notes a write created, for the saved notice. */
const createdCount = (touched: TouchedNote[]): number =>
  touched.filter((note) => note.created).length;

/**
 * One notice for a whole write: saved (with how many notes were created), or
 * which days failed. Never "saved" when any day failed.
 */
const savedNotice = (title: string, result: WriteResult): void => {
  if (result.failed.length > 0) {
    new Notice(
      t("notice.eventSavePartial", {
        title,
        ok: result.touched.length,
        failed: result.failed.length,
        first: [...result.failed].sort()[0],
      }),
      10_000
    );
    return;
  }
  const created = createdCount(result.touched);
  new Notice(
    created > 0
      ? t("notice.eventSavedCreated", { title, count: created })
      : t("notice.eventSaved", { title })
  );
};

/** Persist a new entry into the notes of its range, creating them as needed. */
export const commitNewEvent = async (
  app: App,
  event: CalendarEvent
): Promise<void> => {
  const result = await upsertEvent(app, event);
  settle(app);
  savedNotice(event.title, result);
};

/**
 * Persist an edit.
 *
 * The entry as it was is passed down so that a change of dates clears the notes
 * it used to live in — otherwise moving an entry leaves a copy behind in every
 * note of its old range.
 */
export const commitEventEdit = async (
  app: App,
  previous: CalendarEvent,
  edited: CalendarEvent
): Promise<void> => {
  const result = await upsertEvent(app, edited, previous);
  settle(app);
  savedNotice(edited.title, result);
};

/** How long the "deleted — undo" notice stays. */
const UNDO_NOTICE_MS = 8000;

/**
 * Move an entry to start on another day, keeping its length and its reminder
 * rule: what dropping a row on a date, or "Move to…", does.
 *
 * All or nothing (see `moveEvent`). The notice offers Undo, which is the same
 * move back to the original dates.
 */
export const moveEventToDate = async (
  app: App,
  id: string,
  start: string
): Promise<void> => {
  const previous = findEvent(id);
  if (!previous || previous.start === start) return;
  const edited = shiftedTo(previous, start);
  const result = await moveEvent(app, previous, edited);
  settle(app);
  if (!result.ok) {
    new Notice(t("notice.eventMoveFailed", { title: previous.title, date: result.failed[0] ?? start }), 10_000);
    return;
  }
  const fragment = createFragment();
  fragment.append(
    t("notice.eventMoved", { title: previous.title, date: edited.start }),
    " "
  );
  const undo = fragment.createEl("a", { text: t("notice.undo") });
  const notice = new Notice(fragment, UNDO_NOTICE_MS);
  undo.addEventListener("click", () => {
    notice.hide();
    void moveEvent(app, edited, previous).then((back) => {
      settle(app);
      new Notice(
        back.ok
          ? t("notice.eventRestored", { title: previous.title })
          : t("notice.eventMoveFailed", { title: previous.title, date: back.failed[0] ?? previous.start }),
        back.ok ? undefined : 10_000
      );
    });
  });
};

/**
 * Mark an entry handled, or not.
 *
 * Goes through the same write as an edit, so every copy of a multi-day entry
 * is updated together.
 */
export const setEventDone = async (
  app: App,
  event: CalendarEvent,
  done: boolean
): Promise<void> => {
  await upsertEvent(app, { ...event, done }, event);
  settle(app);
  new Notice(
    t(done ? "notice.eventDone" : "notice.eventUndone", { title: event.title })
  );
};

/**
 * Remove an entry from every note of its range. The notes themselves stay.
 *
 * The notice offers Undo for as long as it is up: the entry is written back
 * with the same id and fields into every note of its range, through the same
 * write as any other save.
 */
export const removeEvent = async (app: App, id: string): Promise<void> => {
  const doomed = findEvent(id);
  if (!doomed) return;
  await deleteEvent(app, doomed);
  settle(app);
  const fragment = createFragment();
  fragment.append(t("notice.eventDeleted", { title: doomed.title }), " ");
  const undo = fragment.createEl("a", { text: t("notice.undo") });
  const notice = new Notice(fragment, UNDO_NOTICE_MS);
  undo.addEventListener("click", () => {
    notice.hide();
    void upsertEvent(app, doomed).then(() => {
      settle(app);
      new Notice(t("notice.eventRestored", { title: doomed.title }));
    });
  });
};

/**
 * The date of the daily note currently open, if one is.
 *
 * Working inside 27 October's journal and reaching for "add a reminder" almost
 * always means a reminder about that day, not about today — so the note in
 * front of the user is a better default than the clock. `getDateFromFile` reads
 * the date back out of the filename using the configured format, and returns
 * null for anything that is not a daily note, which is the "fall back to today"
 * case.
 */
const activeNoteDate = (app: App): string | undefined => {
  const file = app.workspace.getActiveFile();
  if (!(file instanceof TFile)) return undefined;
  try {
    return (
      getDateFromFile(file, GRANULARITY[NoteType.DAILY])?.format("YYYY-MM-DD") ??
      undefined
    );
  } catch {
    // The reader throws when no daily-note provider is configured at all
    return undefined;
  }
};

/**
 * Open the quick-add dialog to create an entry.
 *
 * The preset carries whatever the entry point already knows: the date from a
 * right-click on a calendar cell, the selected text from a right-click in the
 * editor, and whether the user picked "reminder" or "event" from the two
 * separate menu items. The active journal's date is spread in *first*, so a
 * right-click on a calendar cell still wins — that click names a date outright.
 */
export const openQuickAddEvent = (
  app: App,
  preset: QuickAddPreset = {},
  /** Runs once the entry is written, e.g. to mark the line it came from. */
  afterSave?: (event: CalendarEvent) => void
): void => {
  new QuickAddEventModal(
    app,
    (event) =>
      void commitNewEvent(app, event).then(() => afterSave?.(event)),
    { date: activeNoteDate(app), ...preset }
  ).open();
};

/**
 * Open the same dialog to edit an existing entry.
 *
 * The same dialog rather than a second one built out of settings rows: every
 * field is identical, and the natural-language box is as useful for changing a
 * date as for setting one.
 */
export const openEditEvent = (app: App, event: CalendarEvent): void => {
  new QuickAddEventModal(
    app,
    (edited) => void commitEventEdit(app, event, edited),
    { existing: event, onDelete: () => void removeEvent(app, event.id) }
  ).open();
};

/** Ask for a day and move the entry there: the keyboard route to what dragging does. */
export const openMoveEvent = (app: App, event: CalendarEvent): void => {
  new MoveEventModal(
    app,
    event.title,
    event.start,
    (start) => void moveEventToDate(app, event.id, start)
  ).open();
};

/**
 * Open the list of everything the user has entered.
 *
 * The calendar answers "what is on this day"; this answers "what have I got",
 * which a month view cannot without knowing which month to look in.
 */
export const openEventList = (app: App): void => {
  new EventListModal(
    app,
    (event) => openEditEvent(app, event),
    (event) => void removeEvent(app, event.id),
    () => openQuickAddEvent(app),
    (event) => setEventDone(app, event, !event.done)
  ).open();
};
