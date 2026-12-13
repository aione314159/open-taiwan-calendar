import { App, Notice, TFile } from "obsidian";
import { t } from "../i18n";
import { findTaskLine, setTaskMark } from "./taskMark";

/** How long the "done — undo" notice stays. */
const UNDO_NOTICE_MS = 8000;

/** Change one line's mark through `vault.process`, which reads and writes atomically. */
const writeMark = async (
  app: App,
  file: TFile,
  text: string,
  line: number,
  from: string,
  to: string,
  /** Look the line up by content when it has moved (used for undo). */
  relocate: boolean
): Promise<boolean> => {
  // Checked before the write so a stale panel never touches the file at all
  const current = await app.vault.read(file);
  const probe = (content: string): string | null => {
    const direct = setTaskMark(content, line, text, from, to);
    if (direct !== null || !relocate) return direct;
    const moved = findTaskLine(content, text, from);
    return moved === null ? null : setTaskMark(content, moved, text, from, to);
  };
  if (probe(current) === null) return false;
  let written = false;
  await app.vault.process(file, (content) => {
    // The note can change between the read above and this callback; the check
    // is repeated on the content actually being replaced
    const next = probe(content);
    if (next === null) return content;
    written = true;
    return next;
  });
  return written;
};

/**
 * Tick off an open to-do from the day panel.
 *
 * Resolves to whether the note was written: false means the line no longer
 * reads as that open to-do, and the caller should re-read the panel. The notice
 * offers Undo, which puts the mark back (finding the line by its text if lines
 * were added above it in the meantime).
 */
export const completeTask = async (
  app: App,
  file: TFile,
  line: number,
  text: string
): Promise<boolean> => {
  let ok = false;
  try {
    ok = await writeMark(app, file, text, line, " ", "x", false);
  } catch {
    ok = false;
  }
  if (!ok) {
    new Notice(t("notice.taskChanged"));
    return false;
  }
  const fragment = createFragment();
  fragment.append(t("notice.taskDone", { text }), " ");
  const undo = fragment.createEl("a", { text: t("notice.undo") });
  const notice = new Notice(fragment, UNDO_NOTICE_MS);
  undo.addEventListener("click", () => {
    notice.hide();
    void writeMark(app, file, text, line, "x", " ", true).then((restored) => {
      new Notice(restored ? t("notice.eventRestored", { title: text }) : t("notice.taskChanged"));
    });
  });
  return true;
};
