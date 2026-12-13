import { App, normalizePath } from "obsidian";

/**
 * Writing and reading `.ics` files inside the vault. Local files only.
 */

/** The undocumented app method Obsidian's own "Show in system explorer" calls. */
interface ShowInFolder {
  showInFolder?: (path: string) => void;
}

/** Reveal a vault file in the system file manager; a no-op where the app cannot. */
export const showInFolder = (app: App, path: string): void =>
  (app as unknown as ShowInFolder).showInFolder?.(path);

/**
 * Create `taiwan-calendar-<date>.ics` in a vault folder and return its path.
 * A name already taken gets `-2`, `-3`, … so an earlier export is never
 * overwritten. The folder is created when missing.
 */
export const writeExportFile = async (
  app: App,
  text: string,
  folder: string,
  date: string
): Promise<string> => {
  const dir = folder.trim() === "" ? "" : normalizePath(folder.trim());
  if (dir !== "" && dir !== "/" && !app.vault.getAbstractFileByPath(dir)) {
    await app.vault.createFolder(dir);
  }
  const prefix = dir === "" || dir === "/" ? "" : `${dir}/`;
  let path = normalizePath(`${prefix}taiwan-calendar-${date}.ics`);
  for (let n = 2; app.vault.getAbstractFileByPath(path); n += 1) {
    path = normalizePath(`${prefix}taiwan-calendar-${date}-${n}.ics`);
  }
  await app.vault.create(path, text);
  return path;
};
