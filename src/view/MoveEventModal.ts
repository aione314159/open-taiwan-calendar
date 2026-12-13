import { App, Modal, Setting } from "obsidian";
import { toIsoDate } from "../event/sanitize";
import { t } from "../i18n";
import { styleModal } from "../util/uiStyle";

/**
 * "Move to…": pick a new start day for an entry with the keyboard.
 *
 * The keyboard counterpart of dragging a row onto a date. The date field is the
 * native date input (typing is allowed and validated through `toIsoDate`), and
 * Enter submits, so the whole thing is reachable without a pointer.
 */
export class MoveEventModal extends Modal {
  private value: string;

  constructor(
    app: App,
    private readonly title: string,
    start: string,
    private readonly onSubmit: (start: string) => void
  ) {
    super(app);
    this.value = start;
  }

  onOpen(): void {
    styleModal(this);
    this.setTitle(t("popover.move"));
    this.contentEl.createEl("p", { text: this.title });

    let input: HTMLInputElement | null = null;
    new Setting(this.contentEl).setName(t("quickAdd.fieldStart")).addText((text) => {
      input = text.inputEl;
      text.inputEl.type = "date";
      text.inputEl.addClass("otc-date-input");
      text.setValue(this.value).onChange((value) => {
        this.value = value.trim();
      });
      window.setTimeout(() => text.inputEl.focus(), 0);
    });

    const submit = (): void => {
      const day = toIsoDate(this.value);
      if (!day) {
        input?.focus();
        return;
      }
      this.close();
      this.onSubmit(day);
    };
    this.contentEl.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    });
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t("common.cancel")).onClick(() => this.close()))
      .addButton((button) =>
        button.setButtonText(t("quickAdd.moveAction")).setCta().onClick(submit)
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
