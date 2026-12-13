import { App, Modal, Setting } from "obsidian";
import { toIsoDate } from "../event/sanitize";
import { t } from "../i18n";
import { styleModal } from "../util/uiStyle";

/** Which entries an export takes. */
export type ExportScope = "all" | "upcoming" | "range";

export interface ExportChoice {
  scope: ExportScope;
  /** `YYYY-MM-DD`, set for `range`. */
  from?: string;
  /** `YYYY-MM-DD`, set for `range`. */
  to?: string;
  /** Vault folder; empty is the vault root. */
  folder: string;
}

/**
 * "Export to .ics": which entries, and which vault folder the file goes in.
 *
 * The dialog only collects the choice; building the document and writing the
 * file happen in the caller, so this stays a plain form.
 */
export class ExportIcsModal extends Modal {
  private rangeScope: ExportScope = "all";
  private from = "";
  private to = "";
  private folder = "";

  constructor(
    app: App,
    private readonly onSubmit: (choice: ExportChoice) => void
  ) {
    super(app);
  }

  onOpen(): void {
    styleModal(this);
    this.setTitle(t("export.title"));

    let rangeRows: HTMLElement[] = [];
    const syncRange = (): void =>
      rangeRows.forEach((row) => row.toggle(this.rangeScope === "range"));

    new Setting(this.contentEl).setName(t("export.scope")).addDropdown((dropdown) =>
      dropdown
        .addOption("all", t("export.scopeAll"))
        .addOption("upcoming", t("export.scopeUpcoming"))
        .addOption("range", t("export.scopeRange"))
        .setValue(this.rangeScope)
        .onChange((value) => {
          this.rangeScope = value as ExportScope;
          syncRange();
        })
    );
    const dateRow = (name: string, set: (value: string) => void): HTMLElement =>
      new Setting(this.contentEl).setName(name).addText((text) => {
        text.inputEl.type = "date";
        text.inputEl.addClass("otc-date-input");
        text.onChange((value) => set(value.trim()));
      }).settingEl;
    rangeRows = [
      dateRow(t("export.from"), (v) => (this.from = v)),
      dateRow(t("export.to"), (v) => (this.to = v)),
    ];
    syncRange();

    new Setting(this.contentEl)
      .setName(t("export.folder"))
      .setDesc(t("export.folderDesc"))
      .addText((text) =>
        text.setPlaceholder("/").onChange((value) => {
          this.folder = value.trim();
        })
      );

    const error = this.contentEl.createDiv({
      cls: "otc-quick-add-error",
      attr: { role: "alert", "aria-live": "assertive" },
    });
    const submit = (): void => {
      const from = toIsoDate(this.from);
      const to = toIsoDate(this.to);
      if (this.rangeScope === "range" && (!from || !to || to < from)) {
        error.setText(t("export.rangeInvalid"));
        error.addClass("is-visible");
        return;
      }
      this.close();
      this.onSubmit({
        scope: this.rangeScope,
        ...(this.rangeScope === "range" && from && to ? { from, to } : {}),
        folder: this.folder,
      });
    };
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t("common.cancel")).onClick(() => this.close()))
      .addButton((button) => button.setButtonText(t("export.action")).setCta().onClick(submit));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
