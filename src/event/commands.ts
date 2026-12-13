import { App, Notice, TFile } from "obsidian";
import { getDateFromFile } from "obsidian-daily-notes-interface";
import { GRANULARITY, NoteType } from "../enum";
import { t } from "../i18n";
import { EventListModal } from "../view/EventListModal";
import { ExportIcsModal } from "../view/ExportIcsModal";
import { IcsFilePicker, ImportIcsModal } from "../view/ImportIcsModal";
import { MoveEventModal } from "../view/MoveEventModal";
import { QuickAddEventModal } from "../view/QuickAddEventModal";
import type { QuickAddPreset } from "../view/QuickAddEventModal";
import { diffDays, shortDate } from "./dateMath";
import { placeSentence } from "./sentencePlacement";
import { MAX_EVENT_DAYS } from "./noteStore";
import { shiftedTo } from "./moveEvent";
import { sanitizeEvent } from "./sanitize";
import { settingsStore } from "../state/settings";
import { entriesInRange, serializeCalendar } from "../sync/icsExport";
import { showInFolder, writeExportFile } from "../sync/icsFiles";
import { parseIcs } from "../sync/icsImport";
import type { IcsProblemCode } from "../sync/icsImport";
import { planImport } from "../sync/icsPlan";
import { moment } from "../util/moment";
import { readEvents } from "./store";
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
  event: CalendarEvent,
  /** What the saved notice calls the entry, when more than its title helps. */
  label?: string
): Promise<void> => {
  const result = await upsertEvent(app, event);
  settle(app);
  savedNotice(label ?? event.title, result);
};

/**
 * Add an entry from one typed sentence, for the day panel's quick-add row.
 *
 * The sentence goes through the same parser as the dialog. Its date wins when
 * it names one; otherwise the entry lands on `day`, the selected day (relative
 * words like "tomorrow" still count from the real today). A time, a lead time
 * or a reminder verb makes it a reminder; anything else is a plain event. A
 * date other than `day` is named in the saved notice so a surprise is visible.
 *
 * Returns whether something was written, so the caller knows to clear its box.
 */
export const addEventFromSentence = async (
  app: App,
  sentence: string,
  day: string
): Promise<boolean> => {
  const text = sentence.trim();
  if (text.length === 0) return false;
  const { parsed, start, end } = placeSentence(text, moment().format("YYYY-MM-DD"), day);
  if (diffDays(start, end) + 1 > MAX_EVENT_DAYS) {
    new Notice(t("protocol.tooLong", { max: MAX_EVENT_DAYS }));
    return false;
  }
  const { reminder, eventDefaults } = settingsStore.read();
  const remind = parsed.isReminder;
  // The frontmatter shape on purpose: sanitizeEvent is the one gate every
  // entry passes, whichever way it arrives
  const event = sanitizeEvent({
    id: crypto.randomUUID(),
    title: parsed.title,
    start,
    end,
    ...(parsed.time ? { startTime: parsed.time } : {}),
    ...(parsed.repeat ? { repeat: parsed.repeat } : {}),
    color: remind ? eventDefaults.reminderColor : eventDefaults.eventColor,
    ...(remind
      ? {
          remindDaysBefore: parsed.offsets ?? reminder.defaultOffsets,
          remindTime: parsed.time ?? reminder.defaultTime,
        }
      : {}),
    createdAt: new Date().toISOString(),
  });
  if (!event) {
    new Notice(t("quickAdd.errorEmptyTitle"));
    return false;
  }
  await commitNewEvent(
    app,
    event,
    start === day ? undefined : t("notice.titleOnDate", { title: event.title, date: shortDate(start) })
  );
  return true;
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
  // A series is not moved by dropping one occurrence: that would be a
  // single-occurrence exception, which series do not support
  if (!previous || previous.repeat || previous.start === start) return;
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
  const series = event.repeat ? findEvent(event.id) : undefined;
  if (series?.repeat) {
    // One occurrence of a series: recorded by its date on the series entry, so
    // the others stay as they were
    const dates = new Set(series.doneDates ?? []);
    if (done) dates.add(event.start);
    else dates.delete(event.start);
    const { doneDates: _before, ...rest } = series;
    await upsertEvent(app, { ...rest, ...(dates.size > 0 ? { doneDates: [...dates].sort() } : {}) }, series);
  } else {
    // The stored entry, not the one handed in: a row hands over a copy drawn in
    // its category's colour, and that colour must not be written into the note
    const stored = findEvent(event.id) ?? event;
    await upsertEvent(app, { ...stored, done }, stored);
  }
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
export const openEditEvent = (app: App, occurrence: CalendarEvent): void => {
  // An occurrence of a series edits the series: the dialog opens on the entry
  // that starts it, which is the one stored in the notes
  const event = findEvent(occurrence.id) ?? occurrence;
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

/** Problems that drop an event from the file altogether, as opposed to caveats on a kept one. */
const SKIPPING: readonly IcsProblemCode[] = ["missingStart", "badDate", "cancelled", "exception"];

/** The largest `.ics` file read, in bytes: a calendar of any size a person keeps is far below it. */
const MAX_ICS_BYTES = 5_000_000;

/**
 * Read a calendar file's text, show what importing it would do, and write what
 * the user confirms through the same path a new entry takes. A damaged file
 * explains itself and writes nothing.
 */
export const previewIcsImport = (app: App, name: string, text: string): void => {
  const result = parseIcs(text);
  if (result.fatal) {
    new Notice(t(`import.fatal.${result.fatal}`), 10_000);
    return;
  }
  const { eventDefaults } = settingsStore.read();
  const rows = planImport(result.events, {
    existing: readEvents(),
    reminderColor: eventDefaults.reminderColor,
    eventColor: eventDefaults.eventColor,
    untitled: t("import.untitled"),
    maxDays: MAX_EVENT_DAYS,
    withTimes: true,
  });
  new ImportIcsModal(
    app,
    name,
    rows,
    result.problems,
    result.problems.filter((p) => SKIPPING.includes(p.code)),
    (chosen) => void writeImported(app, chosen)
  ).open();
};

/** Write the confirmed rows: new entries are added, changed ones replace their previous copy. */
const writeImported = async (
  app: App,
  rows: Array<{ event: CalendarEvent; previous?: CalendarEvent }>
): Promise<void> => {
  let created = 0;
  let failed = 0;
  for (const row of rows) {
    const result = await upsertEvent(app, row.event, row.previous);
    created += createdCount(result.touched);
    failed += result.failed.length;
  }
  settle(app);
  new Notice(
    failed > 0
      ? t("import.donePartial", { count: rows.length, failed })
      : t("import.done", { count: rows.length, created }),
    failed > 0 ? 10_000 : undefined
  );
};

/** An `.ics` file dropped onto the calendar: read it here and preview its import. */
export const importDroppedIcs = (app: App, file: File): void => {
  if (file.size > MAX_ICS_BYTES) {
    new Notice(t("import.tooBig"));
    return;
  }
  void file.text().then(
    (text) => previewIcsImport(app, file.name, text),
    () => new Notice(t("import.readFailed"))
  );
};

/** Pick an `.ics` file in the vault and preview its import. */
export const openImportIcs = (app: App): void => {
  const files = app.vault.getFiles().filter((f) => f.extension.toLowerCase() === "ics");
  if (files.length === 0) {
    new Notice(t("import.noFiles"));
    return;
  }
  new IcsFilePicker(app, files, (file) => {
    if (file.stat.size > MAX_ICS_BYTES) {
      new Notice(t("import.tooBig"));
      return;
    }
    void app.vault.cachedRead(file).then(
      (text) => previewIcsImport(app, file.name, text),
      () => new Notice(t("import.readFailed"))
    );
  }).open();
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
    (event) => setEventDone(app, event, !event.done),
    () => openExportIcs(app)
  ).open();
};

/**
 * Ask which entries and which folder, then write them as one `.ics` file in the
 * vault. Nothing leaves the machine: the user takes the file to another calendar
 * app themselves.
 */
export const openExportIcs = (app: App): void => {
  new ExportIcsModal(app, (choice) => {
    const today = moment().format("YYYY-MM-DD");
    const entries = entriesInRange(
      readEvents(),
      choice.scope === "upcoming" ? today : choice.from,
      choice.scope === "range" ? choice.to : undefined
    );
    if (entries.length === 0) {
      new Notice(t("export.none"));
      return;
    }
    void writeExportFile(app, serializeCalendar(entries), choice.folder, today).then(
      (path) => {
        const fragment = createFragment();
        fragment.append(t("export.done", { count: entries.length, path }), " ");
        const reveal = fragment.createEl("a", { text: t("export.reveal") });
        const notice = new Notice(fragment, 10_000);
        reveal.addEventListener("click", () => {
          notice.hide();
          showInFolder(app, path);
        });
      },
      () => new Notice(t("export.failed"), 10_000)
    );
  }).open();
};

/** The entries that follow a category, as stored (not as drawn). */
export const entriesInCategory = (id: string): CalendarEvent[] =>
  readEvents().filter((e) => e.category === id);

/**
 * Take a category's entries off it before the category is deleted.
 *
 * Each keeps the colour the category had at this moment and loses the category
 * id, so it looks exactly as it did a second ago. This is the one place a
 * category's colour is written into notes, and only for the notes of the
 * entries that used it. Returns whether every write succeeded; the caller
 * deletes the category only then, so a failed write never leaves an entry
 * pointing at a category that is gone while showing a stale colour.
 */
export const releaseCategoryEntries = async (
  app: App,
  category: { id: string; color: string }
): Promise<boolean> => {
  let ok = true;
  for (const event of entriesInCategory(category.id)) {
    const { category: _gone, ...rest } = event;
    const result = await upsertEvent(app, { ...rest, color: category.color }, event);
    if (result.failed.length > 0) {
      ok = false;
      savedNotice(event.title, result);
    }
  }
  settle(app);
  return ok;
};
