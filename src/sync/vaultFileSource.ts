import { App, TFile } from "obsidian";
import { t } from "../i18n";
import { ExternalLoadError } from "./external";
import type { ExternalCalendarSetting, ExternalEvent, ExternalRange, ExternalSource } from "./external";
import { parseIcs } from "./icsImport";

/** A calendar file is a few hundred kilobytes at most; anything past this is not one. */
const MAX_BYTES = 5_000_000;

/**
 * A `.ics` file inside the vault, read-only.
 *
 * The file is read whole and parsed with the same parser the import uses. Events
 * that repeat show only the occurrence the file spells out (the first), as the
 * issue scopes it; nothing is expanded and nothing is written anywhere.
 */
export class VaultFileSource implements ExternalSource {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly enabled: boolean;
  private readonly path: string;

  constructor(
    private readonly app: App,
    config: ExternalCalendarSetting
  ) {
    this.id = config.id;
    this.name = config.name;
    this.color = config.color;
    this.enabled = config.enabled;
    this.path = config.path ?? "";
  }

  async load(_range: ExternalRange): Promise<ExternalEvent[]> {
    const file = this.app.vault.getAbstractFileByPath(this.path);
    if (!(file instanceof TFile)) throw new ExternalLoadError("missing");
    if (file.stat.size > MAX_BYTES) throw new ExternalLoadError("unreadable");
    let text: string;
    try {
      text = await this.app.vault.read(file);
    } catch {
      throw new ExternalLoadError("unreadable");
    }
    const parsed = parseIcs(text);
    if (parsed.fatal === "notCalendar" || parsed.fatal === "truncated") {
      throw new ExternalLoadError("unreadable");
    }
    return parsed.events.map((event) => ({
      sourceId: this.id,
      sourceName: this.name,
      uid: event.uid,
      title: event.title || t("import.untitled"),
      start: event.start,
      end: event.end,
      ...(event.startTime ? { startTime: event.startTime } : {}),
      ...(event.endTime ? { endTime: event.endTime } : {}),
      color: this.color,
    }));
  }
}
