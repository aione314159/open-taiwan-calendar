import { App, ColorComponent, DropdownComponent, Modal, Setting, TextComponent, ToggleComponent } from "obsidian";
import { addDays, diffDays } from "../event/dateMath";
import { dailyNoteExists, MAX_EVENT_DAYS } from "../event/noteStore";
import { formatOffsets, parseOffsets } from "../event/offsets";
import { parseNaturalLanguage } from "../event/parseNaturalLanguage";
import { findDuplicates } from "../event/duplicates";
import { inlineRemindersStore } from "../event/inlineReminders";
import { REPEAT_FREQS } from "../event/types";
import type { CalendarEvent, RepeatFreq } from "../event/types";
import { t } from "../i18n";
import { settingsStore } from "../state/settings";
import { buildOffsetPicker } from "./offsetPicker";
import type { OffsetPicker } from "./offsetPicker";
import { markSettingRowShapes } from "./settingRowShape";
import { moment } from "../util/moment";
import { formatUi } from "../util/uiMoment";
import { styleModal } from "../util/uiStyle";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Turn a text field into a date field.
 *
 * Obsidian's TextComponent only builds `input[type="text"]`, so the type is
 * switched on the element it already made. `input[type="date"]` stores and
 * reports `YYYY-MM-DD` — exactly the stored format — so nothing is converted in
 * either direction, and typing is still allowed and still validated.
 */
const asDateInput = (text: TextComponent): TextComponent => {
  text.inputEl.type = "date";
  text.inputEl.addClass("otc-date-input");
  return text;
};

/**
 * The calendar button beside a date field.
 *
 * The browser draws its own picker button, but Chromium lays it out to the left
 * of the date here and will not be moved: `position` has no effect on
 * `::-webkit-calendar-picker-indicator` in this layout. So the native one is
 * hidden in styles.css and this stands in — an Obsidian icon button, which
 * lands to the right of the field, follows the theme, and opens the very same
 * picker through `showPicker()`.
 */
const addDatePickerButton = (setting: Setting, input: HTMLInputElement): void => {
  setting.addExtraButton((button) =>
    button
      .setIcon("calendar")
      .setTooltip(t("quickAdd.pickDate"))
      .onClick(() => {
        // Not in every embedding, and it throws if the element is not visible
        try {
          input.showPicker();
        } catch {
          input.focus();
        }
      })
  );
};

/** What the caller already knows when the dialog opens. */
export interface QuickAddPreset {
  /** From a right-click on a calendar cell. */
  date?: string;
  /** From text selected in the editor. */
  sentence?: string;
  /**
   * The day to use when `sentence` names no date (the day panel's selected
   * day). Without it a sentence with no date reads as today, with a warning.
   */
  fallbackDate?: string;
  /**
   * From the two separate editor-menu items ("add a reminder" / "add an
   * event"), so the choice the user already made is not one they make twice.
   */
  remind?: boolean;
  /** From an `obsidian://` link, which can fill every field. */
  title?: string;
  /** `YYYY-MM-DD`, inclusive. Defaults to the start date. */
  end?: string;
  /** `#rrggbb` */
  color?: string;
  /** Days before the start to fire on. */
  offsets?: number[];
  /** `HH:mm`. The reminder's time of day. */
  time?: string;
  /** `HH:mm`. When the entry itself starts; independent of `time`. */
  startTime?: string;
  /** `HH:mm`. When the entry itself ends. */
  endTime?: string;
  /** Start a repeating series. */
  repeat?: RepeatFreq;
  /** `YYYY-MM-DD`, the last day a series may start an occurrence on. */
  repeatUntil?: string;
  /** When editing: removes the entry. Shown as a Delete button in the dialog. */
  onDelete?: () => void;
  /**
   * The inline reminder this entry is being converted from. It is the same
   * thing by design, so the duplicate warning leaves it out.
   */
  fromInline?: { path: string; line: number };
  /**
   * When set, the dialog edits this entry rather than creating one. Every
   * field starts at its current value and the id is carried through, which is
   * what makes the settings list's rows editable without a second dialog.
   */
  existing?: CalendarEvent;
}

/** Everything the dialog holds while the user is still editing it. */
interface Draft {
  title: string;
  start: string;
  end: string;
  color: string;
  /** The entry's own start and end time, `HH:mm`; empty means none (all day). */
  startTime: string;
  endTime: string;
  /** Empty means the entry does not repeat. */
  repeat: "" | RepeatFreq;
  repeatUntil: string;
  /** A category id, or empty for "custom colour" (the entry's own colour). */
  category: string;
  remind: boolean;
  /** Kept as the raw text so a half-typed "1, " is not thrown away mid-keystroke. */
  offsets: string;
  time: string;
}

/**
 * One sentence in, one event out.
 *
 * The natural-language box is the headline, but the fields below it are not a
 * fallback for when parsing fails — they are the point. The parser is a set of
 * regular expressions over the handful of ways a date is normally written, and
 * showing what it read, editable, is what lets it stay that small: a sentence
 * it gets wrong costs one correction rather than a wrong entry in the vault.
 *
 * Typing in the sentence box overwrites the fields; typing in a field does not
 * touch the sentence. That is the only ordering that does not fight the user —
 * the alternative re-parses over an edit that was made precisely because the
 * parse was wrong.
 */
export class QuickAddEventModal extends Modal {
  private draft: Draft;
  private error: HTMLElement | null = null;
  private titleField: TextComponent | null = null;
  private startField: TextComponent | null = null;
  private endField: TextComponent | null = null;
  private remindToggle: ToggleComponent | null = null;
  private offsetsPicker: OffsetPicker | null = null;
  private timeField: TextComponent | null = null;
  private repeatUntilField: TextComponent | null = null;
  private repeatDropdown: DropdownComponent | null = null;
  private startTimeField: TextComponent | null = null;
  private endTimeField: TextComponent | null = null;
  /** The reminder time was edited by hand, so a new start time no longer drags it along. */
  private reminderTimeTouched = false;
  private notesInfo: HTMLElement | null = null;
  private colorPicker: ColorComponent | null = null;
  private offsetsRow: Setting | null = null;
  private timeRow: Setting | null = null;
  private repeatUntilRow: Setting | null = null;
  /** The colour the entry had before a category took over, put back on "custom colour". */
  private customColor = "";
  /** The colour was chosen by hand (or belongs to an existing entry) and stays put. */
  private colorTouched = false;
  /** Set while the dialog itself changes the colour, so that is not taken as the user's choice. */
  private settingColor = false;
  private parseSummary: HTMLElement | null = null;
  /** Whether the sentence box has text; with none the summary stays empty. */
  private hasSentence = false;
  /** Whether the last sentence named a date. */
  private sentenceMatchedDate = true;
  /** Set once the duplicate warning has been shown; the next Add goes through. */
  private duplicateAcknowledged = false;

  constructor(
    app: App,
    private readonly onSubmit: (event: CalendarEvent) => void,
    private readonly preset: QuickAddPreset = {}
  ) {
    super(app);
    const { reminder, eventDefaults } = settingsStore.read();
    const existing = preset.existing;
    // An existing entry's colour, or one passed in, is kept whatever the switch does
    this.colorTouched = existing !== undefined || preset.color !== undefined;
    const today = existing?.start ?? preset.date ?? moment().format("YYYY-MM-DD");
    this.draft = {
      title: existing?.title ?? preset.title ?? "",
      start: today,
      end: existing?.end ?? preset.end ?? today,
      // The colour follows the kind of entry it is, unless the user has already
      // chosen one for this entry
      color:
        existing?.color ??
        preset.color ??
        ((preset.remind ?? reminder.enabled)
          ? eventDefaults.reminderColor
          : eventDefaults.eventColor),
      startTime: existing?.startTime ?? preset.startTime ?? "",
      endTime: existing?.endTime ?? preset.endTime ?? "",
      // A category that no longer exists is the same as none: the entry's own colour is used
      category:
        existing?.category && settingsStore.read().categories.some((c) => c.id === existing.category)
          ? existing.category
          : "",
      repeat: existing?.repeat?.freq ?? preset.repeat ?? "",
      repeatUntil: existing?.repeat?.until ?? preset.repeatUntil ?? "",
      remind: existing
        ? existing.reminder !== null
        : (preset.remind ?? reminder.enabled),
      offsets: formatOffsets(
        existing?.reminder?.offsets ?? preset.offsets ?? reminder.defaultOffsets
      ),
      time: existing?.reminder?.time ?? preset.time ?? reminder.defaultTime,
    };
  }

  onOpen(): void {
    styleModal(this);
    this.setTitle(
      this.preset.existing ? t("quickAdd.editTitle") : t("quickAdd.title")
    );
    this.modalEl.addClass("otc-quick-add-modal");

    new Setting(this.contentEl)
      .setName(t("quickAdd.inputLabel"))
      .setDesc(t("quickAdd.inputHint"))
      .setClass("otc-quick-add-sentence")
      .addText((text) => {
        text
          .setPlaceholder(t("quickAdd.inputPlaceholder"))
          .onChange((value) => {
            this.applySentence(value);
            this.hasSentence = value.trim().length > 0;
            this.updateSummary();
          });
        // Text selected in the editor arrives as the sentence, already parsed,
        // so "select the line, right-click, add" is one gesture
        if (this.preset.sentence) {
          text.setValue(this.preset.sentence);
          this.applySentence(this.preset.sentence, this.preset.fallbackDate);
        }
        // The sentence box is what the dialog is for, so it starts focused and
        // the user can type straight after the command without reaching for the
        // mouse
        window.setTimeout(() => text.inputEl.focus(), 0);
      });

    // What the sentence was read as, under the box. Always present with a
    // fixed height, so it appearing never moves the fields below
    this.parseSummary = this.contentEl.createDiv({
      cls: "otc-quick-add-summary",
      attr: { "aria-live": "polite" },
    });
    if (this.preset.sentence) {
      this.hasSentence = true;
      this.updateSummary();
    }

    new Setting(this.contentEl)
      .setName(t("quickAdd.fieldTitle"))
      .addText((text) => {
        this.titleField = text;
        text.setValue(this.draft.title).onChange((value) => {
          this.draft.title = value;
        });
      });

    const startRow = new Setting(this.contentEl)
      .setName(t("quickAdd.fieldStart"))
      .addText((text) => {
        this.startField = asDateInput(text);
        text.setValue(this.draft.start).onChange((value) => {
          this.moveStart(value.trim());
        });
      });
    if (this.startField) addDatePickerButton(startRow, this.startField.inputEl);

    const endRow = new Setting(this.contentEl)
      .setName(t("quickAdd.fieldEnd"))
      .addText((text) => {
        this.endField = asDateInput(text);
        text.setValue(this.draft.end).onChange((value) => {
          // Clamped rather than rejected: the picker's `min` already stops the
          // calendar from offering an earlier day, so anything that reaches
          // here was typed, and snapping it to the start is a smaller
          // interruption than an error the user has to read and undo
          const next = value.trim();
          this.draft.end =
            ISO_DATE_PATTERN.test(next) && next < this.draft.start
              ? this.draft.start
              : next;
          if (this.draft.end !== next) this.endField?.setValue(this.draft.end);
          this.sentenceMatchedDate = true;
          this.updateNotesInfo();
        });
      });
    if (this.endField) {
      addDatePickerButton(endRow, this.endField.inputEl);
      this.endField.inputEl.min = this.draft.start;
    }

    // Which daily notes this entry lands in, and which of them do not exist
    // yet: a nine-day trip silently creating six template-only notes is what
    // the user only found out about afterwards
    this.notesInfo = this.contentEl.createDiv({ cls: "otc-quick-add-notes" });
    this.updateNotesInfo();

    // The entry's own time of day. Optional: empty is an all-day entry, which
    // is what every entry written before this field existed is. Separate from
    // the reminder's time further down
    const timeRow = new Setting(this.contentEl)
      .setName(t("quickAdd.fieldEventTime"))
      .setDesc(t("quickAdd.fieldEventTimeDesc"));
    const addClock = (
      label: string,
      value: string,
      onChange: (next: string) => void
    ): TextComponent => {
      let field: TextComponent | null = null;
      timeRow.addText((text) => {
        field = text;
        text.inputEl.type = "time";
        text.inputEl.setAttr("aria-label", label);
        text.setValue(value).onChange((next) => onChange(next.trim()));
      });
      return field as unknown as TextComponent;
    };
    this.startTimeField = addClock(t("quickAdd.eventStartTime"), this.draft.startTime, (next) => {
      this.draft.startTime = next;
      // A new entry's reminder defaults to its start time, until set by hand
      if (next && !this.reminderTimeTouched && !this.preset.existing) {
        this.draft.time = next;
        this.timeField?.setValue(next);
      }
    });
    this.endTimeField = addClock(t("quickAdd.eventEndTime"), this.draft.endTime, (next) => {
      this.draft.endTime = next;
    });

    // Repeating: only the entry that starts a series is stored; the later
    // occurrences are worked out when read. Editing one edits the series
    const repeatRow = new Setting(this.contentEl).setName(t("quickAdd.fieldRepeat"));
    if (this.preset.existing?.repeat) repeatRow.setDesc(t("quickAdd.repeatSeriesNote"));
    repeatRow.addDropdown((dropdown) => {
      this.repeatDropdown = dropdown;
      dropdown.addOption("", t("repeat.none"));
      for (const freq of REPEAT_FREQS) dropdown.addOption(freq, t(`repeat.${freq}`));
      dropdown.setValue(this.draft.repeat).onChange((value) => {
        this.draft.repeat = (REPEAT_FREQS as readonly string[]).includes(value) ? (value as RepeatFreq) : "";
        this.syncRepeatFields();
      });
    });
    this.repeatUntilRow = new Setting(this.contentEl)
      .setName(t("quickAdd.fieldRepeatUntil"))
      .setDesc(t("quickAdd.fieldRepeatUntilDesc"))
      .addText((text) => {
        this.repeatUntilField = asDateInput(text);
        text.setValue(this.draft.repeatUntil).onChange((value) => {
          this.draft.repeatUntil = value.trim();
        });
      });
    this.syncRepeatFields();

    // A category, when any exist: the entry follows its colour. "Custom
    // colour" keeps the per-entry colour picker below in charge
    const categories = settingsStore.read().categories;
    if (categories.length > 0) {
      new Setting(this.contentEl)
        .setName(t("quickAdd.fieldCategory"))
        .addDropdown((dropdown) => {
          dropdown.addOption("", t("quickAdd.categoryCustom"));
          for (const category of categories) dropdown.addOption(category.id, category.name);
          dropdown.setValue(this.draft.category).onChange((value) => {
            this.draft.category = value;
            this.syncCategory();
          });
        });
    }

    new Setting(this.contentEl)
      .setName(t("quickAdd.fieldColor"))
      .addColorPicker((picker) => {
        this.colorPicker = picker;
        picker.setValue(this.draft.color).onChange((value) => {
          // A colour set from here on is the user's, not the default's
          if (!this.settingColor) this.colorTouched = true;
          this.draft.color = value;
        });
      });

    new Setting(this.contentEl)
      .setName(t("quickAdd.fieldReminder"))
      .addToggle((toggle) => {
        this.remindToggle = toggle;
        toggle.setValue(this.draft.remind).onChange((value) => {
          this.draft.remind = value;
          this.syncReminderFields();
        });
      });

    this.offsetsRow = new Setting(this.contentEl)
      .setName(t("quickAdd.fieldOffsets"))
      .setDesc(t("quickAdd.fieldOffsetsDesc"))
      .then((setting) => {
        this.offsetsPicker = buildOffsetPicker(
          setting.controlEl,
          parseOffsets(this.draft.offsets) ?? [],
          (offsets) => {
            // An unreadable custom field is kept as text, so submit reports it
            this.draft.offsets = offsets ? formatOffsets(offsets) : "x";
          }
        );
      });

    this.timeRow = new Setting(this.contentEl)
      .setName(t("quickAdd.fieldTime"))
      .addText((text) => {
        this.timeField = text;
        // A native time input: it cannot hold 25:00, and it reports HH:mm
        text.inputEl.type = "time";
        text
          .setPlaceholder(t("quickAdd.timePlaceholder"))
          .setValue(this.draft.time)
          .onChange((value) => {
            this.reminderTimeTouched = true;
            this.draft.time = value.trim();
          });
      });

    this.syncReminderFields();
    this.syncCategory();

    // Created empty and filled on failure, rather than created on demand: a row
    // that appears between two fields shifts everything below it, and the
    // button the user was about to press moves out from under the pointer
    this.error = this.contentEl.createDiv({
      cls: "otc-quick-add-error",
      // Read out by screen readers as soon as it changes
      attr: { role: "alert", "aria-live": "assertive" },
    });

    // Enter in any single-line field submits; Ctrl/Cmd+Enter anywhere does.
    // An Enter that picks a candidate in an input method is not a submit.
    this.contentEl.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      const target = event.target as HTMLElement;
      const singleLine =
        target.instanceOf(HTMLInputElement) &&
        ["text", "date", "time", "search", "number"].includes(target.type);
      if (event.ctrlKey || event.metaKey || singleLine) {
        event.preventDefault();
        this.submit();
      }
    });

    const buttons = new Setting(this.contentEl);
    const onDelete = this.preset.onDelete;
    if (this.preset.existing && onDelete) {
      buttons.addButton((button) =>
        button
          .setButtonText(t("settings.eventDeleteAction"))
          .setDestructive()
          .onClick(() => {
            this.close();
            onDelete();
          })
      );
    }
    buttons
      .addButton((button) =>
        button.setButtonText(t("common.cancel")).onClick(() => this.close())
      )
      .addButton((button) =>
        button
          .setButtonText(
            this.preset.existing ? t("quickAdd.save") : t("quickAdd.submit")
          )
          .setCta()
          .onClick(() => this.submit())
      );

    // The rows are built once and never change shape, so one pass here is the
    // whole of what `:has()` used to do continuously. See settingRowShape.ts.
    markSettingRowShapes(this.contentEl);
  }

  /**
   * Move the start date, taking the end date with it.
   *
   * The length of an entry is what the user set; the start is what they are
   * moving. Dragging a three-day trip from Monday to Wednesday should still be
   * three days, so the end shifts by the same amount rather than staying put
   * and silently shortening the entry — or worse, ending up before the start.
   */
  private moveStart(next: string): void {
    // A date set by hand is not the parser's guess any more
    this.sentenceMatchedDate = true;
    const previous = this.draft.start;
    this.draft.start = next;
    if (this.endField) this.endField.inputEl.min = next;
    if (!ISO_DATE_PATTERN.test(next) || !ISO_DATE_PATTERN.test(previous)) return;

    const span = ISO_DATE_PATTERN.test(this.draft.end)
      ? Math.max(0, diffDays(previous, this.draft.end))
      : 0;
    this.draft.end = addDays(next, span);
    this.endField?.setValue(this.draft.end);
    this.updateNotesInfo();
  }

  /**
   * Follow the category choice: a category's colour replaces the picker's (and
   * the picker is disabled); "custom colour" gives the entry's own back.
   */
  private syncCategory(): void {
    const picker = this.colorPicker;
    if (!picker) return;
    const category = settingsStore.read().categories.find((c) => c.id === this.draft.category);
    if (category) {
      if (!this.customColor) this.customColor = this.draft.color;
      this.settingColor = true;
      picker.setValue(category.color);
      this.settingColor = false;
      this.draft.color = category.color;
    } else if (this.customColor) {
      this.settingColor = true;
      picker.setValue(this.customColor);
      this.settingColor = false;
      this.draft.color = this.customColor;
      this.customColor = "";
    }
    picker.setDisabled(category !== undefined);
  }

  /** The end-date row only matters while the entry repeats. */
  private syncRepeatFields(): void {
    const on = this.draft.repeat !== "";
    this.repeatUntilRow?.settingEl.toggleClass("is-disabled", !on);
    if (this.repeatUntilField) this.repeatUntilField.inputEl.disabled = !on;
  }

  /**
   * Follow the reminder switch: the days-before and time rows are disabled
   * (not hidden, so nothing below moves under the pointer) while it is off,
   * and the colour follows the kind of entry unless it was chosen by hand.
   */
  private syncReminderFields(): void {
    const on = this.draft.remind;
    for (const row of [this.offsetsRow, this.timeRow]) {
      if (!row) continue;
      row.settingEl.toggleClass("is-disabled", !on);
      row.controlEl
        .querySelectorAll<HTMLInputElement>("input")
        .forEach((input) => (input.disabled = !on));
    }
    // A category owns the colour while one is chosen
    if (this.colorTouched || this.draft.category || !this.colorPicker) return;
    const { eventDefaults } = settingsStore.read();
    const color = on ? eventDefaults.reminderColor : eventDefaults.eventColor;
    this.settingColor = true;
    this.colorPicker.setValue(color);
    this.settingColor = false;
    this.draft.color = color;
  }

  /**
   * One line on what the dates are now: the parsed or edited start, its
   * weekday and distance, or the range and its length; a warning when the
   * sentence named no date and today was used.
   */
  private updateSummary(): void {
    const el = this.parseSummary;
    if (!el) return;
    if (!this.hasSentence) {
      el.setText("");
      el.removeClass("is-warning");
      return;
    }
    const { start, end } = this.draft;
    if (!ISO_DATE_PATTERN.test(start) || !ISO_DATE_PATTERN.test(end)) {
      el.setText("");
      return;
    }
    const day = moment(start, "YYYY-MM-DD");
    const today = moment().format("YYYY-MM-DD");
    const away = diffDays(today, start);
    const distance =
      away === 0
        ? t("reminder.dueToday")
        : away > 0
          ? t("upcoming.inDays", { count: away })
          : t("quickAdd.daysAgo", { count: -away });
    const text =
      start === end
        ? t("quickAdd.summaryDay", { date: start, weekday: formatUi(day, "dddd"), distance })
        : t("quickAdd.summaryRange", { start, end, days: diffDays(start, end) + 1 });
    el.setText(
      this.sentenceMatchedDate
        ? text
        : t("quickAdd.summaryNoDate", { date: start, weekday: formatUi(day, "dddd") })
    );
    el.toggleClass("is-warning", !this.sentenceMatchedDate);
  }

  /**
   * Say how many daily notes the entry covers and which ones saving creates.
   *
   * Reads the note index only; nothing is created until the user saves.
   */
  private updateNotesInfo(): void {
    // Edited dates are reflected in the summary too
    this.updateSummary();
    const el = this.notesInfo;
    if (!el) return;
    const { start, end } = this.draft;
    if (!ISO_DATE_PATTERN.test(start) || !ISO_DATE_PATTERN.test(end) || end < start) {
      el.setText("");
      el.removeClass("is-warning");
      return;
    }
    const span = Math.min(diffDays(start, end) + 1, MAX_EVENT_DAYS);
    const missing = Array.from({ length: span }, (_, i) => addDays(start, i)).filter(
      (day) => !dailyNoteExists(day)
    );
    const listed = missing.slice(0, 3).join(t("event.offsetSeparator"));
    const more = missing.length > 3 ? t("quickAdd.notesMore", { count: missing.length - 3 }) : "";
    let text =
      missing.length === 0
        ? t("quickAdd.notesNoneNew", { days: span })
        : t("quickAdd.notesNew", { days: span, count: missing.length, dates: listed + more });
    const existing = this.preset.existing;
    if (existing && (existing.start !== start || existing.end !== end)) {
      text += t("quickAdd.notesOldRange");
    }
    el.setText(text);
    el.toggleClass("is-warning", missing.length > 7);
  }

  /**
   * Re-read the sentence and push what it found into the fields.
   *
   * Safe to call before the fields exist, which is what the preset path does:
   * the draft is updated either way, and each field below is built from the
   * draft, so the optional chaining is the mechanism rather than a precaution.
   */
  private applySentence(sentence: string, fallbackDate?: string): void {
    if (sentence.trim().length === 0) return;
    const parsed = parseNaturalLanguage(
      sentence,
      moment().format("YYYY-MM-DD")
    );
    // A sentence with no date lands on the caller's day, keeping any length it gave
    const useFallback = !parsed.matchedDate && fallbackDate !== undefined;
    this.sentenceMatchedDate = parsed.matchedDate || useFallback;
    this.draft.title = parsed.title;
    this.draft.start = useFallback ? fallbackDate : parsed.start;
    this.draft.end = useFallback
      ? addDays(fallbackDate, diffDays(parsed.start, parsed.end))
      : parsed.end;
    // A sentence that opened with "remind me" says so; one that did not leaves
    // the toggle wherever the caller or the default put it
    if (parsed.isReminder) this.draft.remind = true;
    // A time or lead time the sentence named replaces the default; one it did
    // not name leaves the field as it is
    if (parsed.time) {
      // The time in a sentence is when the entry happens; the reminder time
      // starts out the same and can then be changed on its own
      this.draft.startTime = parsed.time;
      this.startTimeField?.setValue(parsed.time);
      this.draft.time = parsed.time;
      this.timeField?.setValue(parsed.time);
    }
    if (parsed.repeat) {
      this.draft.repeat = parsed.repeat;
      this.repeatDropdown?.setValue(parsed.repeat);
      this.syncRepeatFields();
    }
    if (parsed.offsets) {
      this.draft.offsets = formatOffsets(parsed.offsets);
      this.offsetsPicker?.setValue(parsed.offsets);
    }

    this.titleField?.setValue(parsed.title);
    this.startField?.setValue(parsed.start);
    this.endField?.setValue(parsed.end);
    if (this.endField) this.endField.inputEl.min = parsed.start;
    this.updateNotesInfo();
    this.remindToggle?.setValue(this.draft.remind);
    this.syncReminderFields();
    this.showError("");
  }

  private showError(message: string, field?: HTMLElement | null): void {
    // The first field with the problem gets the focus
    field?.focus();
    if (!this.error) return;
    this.error.setText(message);
    this.error.toggleClass("is-visible", message.length > 0);
  }

  private submit(): void {
    const { title, start, end, color, remind, offsets, time, startTime, endTime, repeat, repeatUntil, category } = this.draft;
    const cleanTitle = title.trim();
    if (cleanTitle.length === 0) {
      this.showError(t("quickAdd.errorEmptyTitle"), this.titleField?.inputEl);
      return;
    }
    if (!ISO_DATE_PATTERN.test(start) || !ISO_DATE_PATTERN.test(end)) {
      this.showError(
        t("quickAdd.errorBadDate"),
        ISO_DATE_PATTERN.test(start) ? this.endField?.inputEl : this.startField?.inputEl
      );
      return;
    }
    if (end < start) {
      this.showError(t("quickAdd.errorEndBeforeStart"), this.endField?.inputEl);
      return;
    }
    // The store writes at most this many notes; a longer entry would be cut
    // short without a word, so it is refused here instead
    if (diffDays(start, end) + 1 > MAX_EVENT_DAYS) {
      this.showError(t("quickAdd.errorTooLong", { max: MAX_EVENT_DAYS }), this.endField?.inputEl);
      return;
    }

    for (const clock of [startTime, endTime]) {
      if (clock && !TIME_PATTERN.test(clock)) {
        this.showError(t("quickAdd.errorBadEventTime"), this.startTimeField?.inputEl);
        return;
      }
    }
    if (startTime && endTime && start === end && endTime < startTime) {
      this.showError(t("quickAdd.errorEndTimeBeforeStart"), this.endTimeField?.inputEl);
      return;
    }

    if (repeat && repeatUntil) {
      if (!ISO_DATE_PATTERN.test(repeatUntil) || repeatUntil < start) {
        this.showError(t("quickAdd.errorRepeatUntilBeforeStart"), this.repeatUntilField?.inputEl);
        return;
      }
    }

    let reminder: CalendarEvent["reminder"] = null;
    if (remind) {
      if (!TIME_PATTERN.test(time)) {
        this.showError(t("quickAdd.errorBadTime"), this.timeField?.inputEl);
        return;
      }
      const parsedOffsets = parseOffsets(offsets);
      if (!parsedOffsets) {
        this.showError(
          t("quickAdd.errorNoOffset"),
          this.contentEl.querySelector<HTMLElement>(".otc-offset-chip input")
        );
        return;
      }
      reminder = { offsets: parsedOffsets, time };
    }

    const candidate = {
      id: this.preset.existing?.id ?? "",
      title: cleanTitle,
      start,
      end,
      reminder,
    };
    const settings = settingsStore.read();
    const duplicates = settings.appearance.inlineReminders
      ? findDuplicates(candidate, inlineRemindersStore.read(), settings.ignoredDuplicates).filter(
          (item) =>
            !(item.path === this.preset.fromInline?.path && item.line === this.preset.fromInline?.line)
        )
      : [];
    if (duplicates.length > 0 && !this.duplicateAcknowledged) {
      this.duplicateAcknowledged = true;
      this.showError(
        t("duplicate.beforeSave", { items: duplicates.map((d) => d.text).join(t("event.offsetSeparator")) })
      );
      return;
    }

    this.onSubmit({
      // The id is carried through when editing, so the entry keeps its place
      // in the list and its already-fired reminder record
      id: this.preset.existing?.id ?? crypto.randomUUID(),
      title: cleanTitle,
      start,
      end,
      // Only when set: an entry without a time stays exactly as it was stored
      ...(startTime ? { startTime } : {}),
      ...(endTime ? { endTime } : {}),
      color,
      ...(category ? { category } : {}),
      // An imported entry keeps the UID it came in with, so a later import still matches it
      ...(this.preset.existing?.uid ? { uid: this.preset.existing.uid } : {}),
      reminder,
      createdAt: this.preset.existing?.createdAt ?? new Date().toISOString(),
      // A series is never done as a whole; its done occurrences travel with it
      done: repeat ? false : (this.preset.existing?.done ?? false),
      ...(repeat
        ? {
            repeat: { freq: repeat, ...(repeatUntil ? { until: repeatUntil } : {}) },
            ...(this.preset.existing?.doneDates ? { doneDates: this.preset.existing.doneDates } : {}),
          }
        : {}),
    });
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
