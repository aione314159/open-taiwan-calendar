import { App, FuzzySuggestModal, Modal, Setting, TFile } from "obsidian";
import { formatEventTime } from "../event/eventTime";
import { MAX_EVENT_DAYS, dailyNoteExists, daysOf } from "../event/noteStore";
import { t } from "../i18n";
import type { TranslationKey } from "../i18n";
import type { IcsProblem, IcsProblemCode } from "../sync/icsImport";
import type { ImportRow, ImportStatus } from "../sync/icsPlan";
import { styleModal } from "../util/uiStyle";

/** Choose one `.ics` file among the vault's files. */
export class IcsFilePicker extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private readonly files: TFile[],
    private readonly onChoose: (file: TFile) => void
  ) {
    super(app);
    this.setPlaceholder(t("import.pickPlaceholder"));
  }

  getItems(): TFile[] {
    return this.files;
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    this.onChoose(file);
  }
}

const STATUS_KEY: Record<ImportStatus, TranslationKey> = {
  new: "import.statusNew",
  exists: "import.statusExists",
  update: "import.statusUpdate",
  invalid: "import.statusInvalid",
};

const PROBLEM_KEY: Record<IcsProblemCode, TranslationKey> = {
  missingStart: "import.problemMissingStart",
  badDate: "import.problemBadDate",
  cancelled: "import.problemCancelled",
  exception: "import.problemException",
  recurrenceFirstOnly: "import.problemRecurrenceFirstOnly",
  unknownTimeZone: "import.problemUnknownTimeZone",
  extraAlarms: "import.problemExtraAlarms",
};

/** What a row's problems say, for the line under its title. */
const notesOf = (row: ImportRow, problems: readonly IcsProblem[]): string[] => {
  const notes = problems
    .filter((p) => p.uid === row.parsed.uid)
    .map((p) => t(PROBLEM_KEY[p.code]));
  if (row.reason === "tooLong") notes.push(t("import.reasonTooLong", { max: MAX_EVENT_DAYS }));
  return notes;
};

/**
 * The preview an import shows before anything is written: one row per event
 * with its status, a tick to leave it out, and how many daily notes the write
 * would create. Only "new" and "will update" rows can be ticked.
 */
export class ImportIcsModal extends Modal {
  private readonly selected = new Set<number>();
  private summaryEl: HTMLElement | null = null;
  private importButton: HTMLButtonElement | null = null;

  constructor(
    app: App,
    private readonly fileName: string,
    private readonly rows: ImportRow[],
    private readonly problems: IcsProblem[],
    /** Events the file held that were skipped outright (cancelled, malformed). */
    private readonly skipped: IcsProblem[],
    private readonly onConfirm: (rows: ImportRow[]) => void
  ) {
    super(app);
    this.rows.forEach((row, i) => {
      if (row.status === "new" || row.status === "update") this.selected.add(i);
    });
  }

  onOpen(): void {
    styleModal(this);
    this.setTitle(t("import.title"));
    this.contentEl.createEl("p", {
      text: t("import.summary", { count: this.rows.length, name: this.fileName }),
    });

    const list = this.contentEl.createDiv({ cls: "otc-import-list" });
    this.rows.forEach((row, i) => {
      const selectable = row.status === "new" || row.status === "update";
      const el = list.createDiv({ cls: `otc-import-row is-${row.status}` });
      const box = el.createEl("input", { type: "checkbox" });
      box.checked = this.selected.has(i);
      box.disabled = !selectable;
      box.addEventListener("change", () => {
        if (box.checked) this.selected.add(i);
        else this.selected.delete(i);
        this.refresh();
      });
      const body = el.createDiv({ cls: "otc-import-body" });
      body.createDiv({ cls: "otc-import-title", text: row.event.title });
      const range =
        row.event.start === row.event.end ? row.event.start : `${row.event.start} – ${row.event.end}`;
      const clock = formatEventTime(row.event);
      const when = clock ? `${range} ${clock}` : range;
      body.createDiv({
        cls: "otc-import-meta",
        text: row.event.reminder ? `${when} · ${t("import.hasReminder")}` : when,
      });
      for (const note of notesOf(row, this.problems)) {
        body.createDiv({ cls: "otc-import-note", text: note });
      }
      el.createDiv({ cls: "otc-import-status", text: t(STATUS_KEY[row.status]) });
    });
    if (this.skipped.length > 0) {
      const details = this.contentEl.createEl("details", { cls: "otc-import-skipped" });
      details.createEl("summary", { text: t("import.skippedSummary", { count: this.skipped.length }) });
      for (const p of this.skipped) {
        details.createDiv({
          text: `${p.title ?? p.uid ?? `#${p.index + 1}`}: ${t(PROBLEM_KEY[p.code])}`,
        });
      }
    }

    this.summaryEl = this.contentEl.createDiv({ cls: "otc-import-summary" });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t("common.cancel")).onClick(() => this.close()))
      .addButton((button) => {
        this.importButton = button.buttonEl;
        button.setCta().onClick(() => {
          const chosen = this.rows.filter((_row, i) => this.selected.has(i));
          this.close();
          this.onConfirm(chosen);
        });
      });
    this.refresh();
  }

  /** The count on the button and the "notes to create" line follow the ticks. */
  private refresh(): void {
    const chosen = this.rows.filter((_row, i) => this.selected.has(i));
    const days = new Set<string>();
    for (const row of chosen) for (const day of daysOf(row.event)) days.add(day);
    const missing = [...days].filter((day) => !dailyNoteExists(day)).length;
    this.summaryEl?.setText(missing > 0 ? t("import.notesToCreate", { count: missing }) : "");
    if (this.importButton) {
      this.importButton.setText(t("import.action", { count: chosen.length }));
      this.importButton.disabled = chosen.length === 0;
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
