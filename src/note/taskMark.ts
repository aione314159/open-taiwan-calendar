/**
 * Flip the mark of one to-do line, and nothing else.
 *
 * The day panel writes into the user's own daily note, so the edit is as small
 * as it can be: one character inside the brackets of one line, found by line
 * number and *confirmed by content* (the note may have been edited since the
 * panel read it). Every other byte of the note is returned untouched, line
 * endings included. A line that no longer matches yields `null`, which means
 * "do not write".
 *
 * Imports nothing, so it runs under plain node for the assertion script.
 */

/** `- [ ] text`, with any indent and any of the three list markers. */
const TASK_LINE = /^(\s*[-*+] \[)(.)(\] )([^\r]*)(\r?)$/;

/** Offset of the start of line `line` (0-based) in `content`, or -1. */
const offsetOfLine = (content: string, line: number): number => {
  if (line < 0) return -1;
  let offset = 0;
  for (let i = 0; i < line; i += 1) {
    const next = content.indexOf("\n", offset);
    if (next === -1) return -1;
    offset = next + 1;
  }
  return offset;
};

/** The text of line `line`, without its newline. */
const lineAt = (content: string, line: number): { start: number; text: string } | null => {
  const start = offsetOfLine(content, line);
  if (start === -1) return null;
  const end = content.indexOf("\n", start);
  return { start, text: content.slice(start, end === -1 ? undefined : end) };
};

/**
 * `content` with the mark on line `line` changed from `from` to `to`, or null
 * when that line is not a to-do with that mark and that text.
 */
export const setTaskMark = (
  content: string,
  line: number,
  text: string,
  from: string,
  to: string
): string | null => {
  const found = lineAt(content, line);
  if (!found) return null;
  const match = TASK_LINE.exec(found.text);
  if (!match || match[2] !== from || match[4] !== text) return null;
  const markAt = found.start + match[1].length;
  return content.slice(0, markAt) + to + content.slice(markAt + 1);
};

/** The one line holding this exact to-do with this mark; null when none or several. */
export const findTaskLine = (content: string, text: string, mark: string): number | null => {
  let hit: number | null = null;
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const match = TASK_LINE.exec(lines[i]);
    if (match && match[2] === mark && match[4] === text) {
      if (hit !== null) return null;
      hit = i;
    }
  }
  return hit;
};
