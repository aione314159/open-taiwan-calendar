import assert from "node:assert/strict";
import { findTaskLine, setTaskMark } from "../taskMark";

const note = [
  "---",
  "title: 週記 — 12/21",
  "---",
  "# 待辦",
  "- [ ] 寫交付報告 (@2026-12-29)",
  "  - [ ] sub item with trailing spaces  ",
  "* [ ] star marker",
  "- [x] already done",
  "- [ ] 寫交付報告 (@2026-12-29)",
  "plain text 😀 with emoji",
  "",
].join("\n");

// Only the one character changes; every other byte is identical
const next = setTaskMark(note, 4, "寫交付報告 (@2026-12-29)", " ", "x");
assert.ok(next);
assert.equal(next.length, note.length);
const diffs: number[] = [];
for (let i = 0; i < note.length; i += 1) if (note[i] !== next[i]) diffs.push(i);
assert.equal(diffs.length, 1);
assert.equal(note[diffs[0]], " ");
assert.equal(next[diffs[0]], "x");
assert.equal(next.split("\n")[4], "- [x] 寫交付報告 (@2026-12-29)");
assert.equal(next.split("\n").filter((_, i) => i !== 4).join("\n"), note.split("\n").filter((_, i) => i !== 4).join("\n"));

// Round trip: undo returns the exact original bytes
assert.equal(setTaskMark(next, 4, "寫交付報告 (@2026-12-29)", "x", " "), note);

// Indented, star-marked and trailing-space lines work and keep their bytes
const sub = setTaskMark(note, 5, "sub item with trailing spaces  ", " ", "x");
assert.equal(sub?.split("\n")[5], "  - [x] sub item with trailing spaces  ");
assert.equal(setTaskMark(note, 6, "star marker", " ", "x")?.split("\n")[6], "* [x] star marker");

// Content changed since the panel read it: no write
assert.equal(setTaskMark(note, 4, "寫交付報告 (@2026-12-30)", " ", "x"), null);
assert.equal(setTaskMark(note, 3, "待辦", " ", "x"), null);
assert.equal(setTaskMark(note, 7, "already done", " ", "x"), null);
assert.equal(setTaskMark(note, 99, "x", " ", "x"), null);
assert.equal(setTaskMark(note, -1, "x", " ", "x"), null);
// Lines shifted by an insertion above: the old line number now points at something else
assert.equal(setTaskMark("new line\n" + note, 4, "寫交付報告 (@2026-12-29)", " ", "x"), null);

// CRLF notes keep their line endings
const crlf = "- [ ] a\r\n- [ ] b\r\n";
assert.equal(setTaskMark(crlf, 1, "b", " ", "x"), "- [ ] a\r\n- [x] b\r\n");

// Relocation for undo: the same text found again, but not when it is ambiguous
assert.equal(findTaskLine("a\n- [x] job\nb", "job", "x"), 1);
assert.equal(findTaskLine("- [x] job\n- [x] job", "job", "x"), null);
assert.equal(findTaskLine("- [ ] job", "job", "x"), null);

console.log("taskMark.assert: ok");
