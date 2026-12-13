import type { TranslationKey } from "../i18n/en";

/**
 * The single-key shortcuts of the month and year grids.
 *
 * One table drives both the key handler and the legend's keyboard section, so
 * what the legend lists cannot drift from what the keys do. They only apply
 * while the keyboard focus is inside the grid (see Calendar.tsx), never as
 * global hotkeys; anyone who wants a global key binds one of the commands.
 */
export type GridShortcutAction =
  | "today"
  | "add"
  | "week"
  | "month"
  | "year"
  | "prev"
  | "next"
  | "jump"
  | "legend";

export interface GridShortcut {
  action: GridShortcutAction;
  /** `KeyboardEvent.key` values that trigger it, lower case. */
  keys: readonly string[];
  /** The cap shown in the legend. */
  cap: string;
  text: TranslationKey;
}

export const GRID_SHORTCUTS: readonly GridShortcut[] = [
  { action: "today", keys: ["t"], cap: "T", text: "legend.key.today" },
  { action: "add", keys: ["n"], cap: "N", text: "legend.key.add" },
  { action: "week", keys: ["w"], cap: "W", text: "legend.key.week" },
  { action: "month", keys: ["m"], cap: "M", text: "legend.key.month" },
  { action: "year", keys: ["y"], cap: "Y", text: "legend.key.year" },
  { action: "prev", keys: ["["], cap: "[", text: "legend.key.prev" },
  { action: "next", keys: ["]"], cap: "]", text: "legend.key.next" },
  { action: "jump", keys: ["/"], cap: "/", text: "legend.key.jump" },
  { action: "legend", keys: ["?"], cap: "?", text: "legend.key.legend" },
];

/** The part of a keyboard event the lookup needs, so it can be tested without a DOM. */
export interface KeyInput {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  keyCode: number;
}

/** The legacy code browsers report for every key while an input method is composing. */
const IME_KEY_CODE = 229;

/**
 * Which action a key press means, or null to leave the event alone.
 *
 * Ctrl, Cmd and Alt are never taken, so Obsidian's and the system's own
 * shortcuts keep working; Shift is allowed because "?" needs it. A key pressed
 * while an input method is composing belongs to the input method.
 */
export const resolveGridShortcut = (input: KeyInput): GridShortcutAction | null => {
  if (input.ctrlKey || input.metaKey || input.altKey) return null;
  if (input.isComposing || input.keyCode === IME_KEY_CODE) return null;
  const key = input.key.toLowerCase();
  return GRID_SHORTCUTS.find((shortcut) => shortcut.keys.includes(key))?.action ?? null;
};
