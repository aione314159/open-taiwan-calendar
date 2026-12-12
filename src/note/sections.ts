import { Plugin, TFile } from "obsidian";
import { isDailyNote } from "../event/noteStore";
import { FRONTMATTER_KEY } from "../event/types";
import { Store, useStoreValue } from "../state/store";

/**
 * The section a line of a daily note sits under, shown as a tag on its row.
 *
 * A daily note split into `# Work`, `# Home`, `# Side project` says which part
 * of life a to-do belongs to, and a list of reminders across many days loses
 * that unless it is carried along. The tag is the text of the nearest heading
 * above the line at the note's top heading level, so a `### sub-project` under
 * `# Work` still reads "Work".
 *
 * An entry's section comes from the to-do line in its own note whose text
 * matches the entry's title. Nothing is stored: rename the heading or move the
 * line and the tag follows.
 */

const HEADING = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/;
const FENCE = /^\s*(```|~~~)/;
const LIST_ITEM = /^\s*[-*+]\s+(?:\[.\]\s+)?(.*)$/;

/** For each line, the top-level section it is under, or null above the first one. */
export const sectionsByLine = (lines: string[]): Array<string | null> => {
  // Skip the frontmatter: its `#` lines are YAML comments, not headings
  let start = 0;
  if (lines[0]?.trim() === "---") {
    const close = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (close > 0) start = close + 1;
  }
  const headings = new Map<number, { level: number; text: string }>();
  let inFence = false;
  for (let index = start; index < lines.length; index++) {
    if (FENCE.test(lines[index])) inFence = !inFence;
    if (inFence) continue;
    const match = HEADING.exec(lines[index]);
    if (match) headings.set(index, { level: match[1].length, text: match[2] });
  }
  const top = Math.min(...[...headings.values()].map((h) => h.level));
  const result: Array<string | null> = [];
  let current: string | null = null;
  lines.forEach((_, index) => {
    const heading = headings.get(index);
    if (heading && heading.level === top) current = heading.text;
    result.push(current);
  });
  return result;
};

/** Entry id to section, from the notes the entries are stored in. */
export const eventSectionsStore = new Store<Record<string, string>>({});

/** Per file, so a change to one note re-reads only that note. */
const byPath = new Map<string, Record<string, string>>();

const publish = (): void => {
  const merged: Record<string, string> = {};
  // Earliest note first: a multi-day entry takes the section of its first day
  for (const path of [...byPath.keys()].sort()) {
    for (const [id, section] of Object.entries(byPath.get(path) ?? {})) {
      merged[id] ??= section;
    }
  }
  eventSectionsStore.write(merged);
};

const readFile = async (plugin: Plugin, file: TFile): Promise<Record<string, string>> => {
  const raw = plugin.app.metadataCache.getFileCache(file)?.frontmatter?.[FRONTMATTER_KEY] as unknown;
  if (!Array.isArray(raw) || raw.length === 0) return {};
  const lines = (await plugin.app.vault.cachedRead(file)).split("\n");
  const sections = sectionsByLine(lines);
  const items = lines.map((line) => LIST_ITEM.exec(line)?.[1].trim() ?? null);
  const found: Record<string, string> = {};
  for (const entry of raw as Array<{ id?: unknown; title?: unknown }>) {
    if (typeof entry?.id !== "string" || typeof entry.title !== "string") continue;
    const title = entry.title.trim();
    if (!title) continue;
    // The exact line first; a line that only contains the title is a fallback
    let index = items.findIndex((text) => text === title);
    if (index < 0) index = items.findIndex((text) => text?.includes(title) ?? false);
    const section = index < 0 ? null : sections[index];
    if (section) found[entry.id] = section;
  }
  return found;
};

const refreshFile = async (plugin: Plugin, file: TFile): Promise<void> => {
  const found = await readFile(plugin, file);
  if (Object.keys(found).length > 0) byPath.set(file.path, found);
  else if (!byPath.delete(file.path)) return;
  publish();
};

const scanAll = async (plugin: Plugin): Promise<void> => {
  byPath.clear();
  for (const file of plugin.app.vault.getMarkdownFiles()) {
    if (!isDailyNote(file)) continue;
    const found = await readFile(plugin, file);
    if (Object.keys(found).length > 0) byPath.set(file.path, found);
  }
  publish();
};

/** Fill the store now and keep it current, one note at a time. */
export const startEventSections = (plugin: Plugin): void => {
  void scanAll(plugin);
  plugin.registerEvent(
    plugin.app.metadataCache.on("changed", (file) => {
      if (isDailyNote(file)) void refreshFile(plugin, file);
    })
  );
  plugin.registerEvent(
    plugin.app.vault.on("delete", (file) => {
      if (byPath.delete(file.path)) publish();
    })
  );
  plugin.registerEvent(
    plugin.app.vault.on("rename", (file, oldPath) => {
      byPath.delete(oldPath);
      if (file instanceof TFile && isDailyNote(file)) void refreshFile(plugin, file);
      else publish();
    })
  );
};

export const useEventSections = <S>(select: (sections: Record<string, string>) => S): S =>
  useStoreValue(eventSectionsStore, select);
