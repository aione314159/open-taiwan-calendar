// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/component/__tests__/gridShortcuts.assert.ts
import assert from "node:assert/strict";
import { en } from "../../i18n/en";
import { zhTW } from "../../i18n/zh-TW";
import { GRID_SHORTCUTS, resolveGridShortcut } from "../gridShortcuts";
import type { KeyInput } from "../gridShortcuts";

const press = (key: string, over: Partial<KeyInput> = {}): KeyInput => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  isComposing: false,
  keyCode: 0,
  ...over,
});

// Each key maps to its action; letters work with Caps Lock or Shift too
assert.equal(resolveGridShortcut(press("t")), "today");
assert.equal(resolveGridShortcut(press("T")), "today");
assert.equal(resolveGridShortcut(press("n")), "add");
assert.equal(resolveGridShortcut(press("w")), "week");
assert.equal(resolveGridShortcut(press("m")), "month");
assert.equal(resolveGridShortcut(press("y")), "year");
assert.equal(resolveGridShortcut(press("[")), "prev");
assert.equal(resolveGridShortcut(press("]")), "next");
assert.equal(resolveGridShortcut(press("/")), "jump");
assert.equal(resolveGridShortcut(press("?")), "legend");

// Ctrl, Cmd and Alt leave the event to Obsidian and the system
for (const mod of ["ctrlKey", "metaKey", "altKey"] as const) {
  for (const key of ["t", "n", "w", "m", "y", "[", "]", "/", "?"]) {
    assert.equal(resolveGridShortcut(press(key, { [mod]: true })), null, `${mod}+${key}`);
  }
}

// Input-method composition is never intercepted
assert.equal(resolveGridShortcut(press("t", { isComposing: true })), null);
assert.equal(resolveGridShortcut(press("n", { keyCode: 229 })), null);
assert.equal(resolveGridShortcut(press("Process", { keyCode: 229 })), null);

// Keys that are not shortcuts, including the ones the grid already handles
for (const key of ["a", "Enter", " ", "ArrowLeft", "PageUp", "Home", "Escape", "Tab", "1"]) {
  assert.equal(resolveGridShortcut(press(key)), null, key);
}

// The table is the single source: no key twice, every action once, every legend line translated
const seen = new Set<string>();
for (const shortcut of GRID_SHORTCUTS) {
  for (const key of shortcut.keys) {
    assert.equal(seen.has(key), false, `duplicate key ${key}`);
    seen.add(key);
    assert.equal(resolveGridShortcut(press(key)), shortcut.action);
  }
  assert.ok(shortcut.text in en, `en is missing ${shortcut.text}`);
  assert.ok(shortcut.text in zhTW, `zh-TW is missing ${shortcut.text}`);
  assert.equal(shortcut.cap.toLowerCase(), shortcut.keys[0]);
}
assert.equal(new Set(GRID_SHORTCUTS.map((s) => s.action)).size, GRID_SHORTCUTS.length);

console.log("gridShortcuts: all assertions passed");
