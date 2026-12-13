import type { Modal } from "obsidian";
import { settingsStore, UiStyle } from "../state/settings";

/**
 * Every calendar surface carries `otc-ui`, which holds the classic surface
 * tokens, plus one `otc-style-*` class that overrides them (see the surface
 * token block in styles.css). Because `otc-ui` is always present, an unknown
 * style class falls back to the classic values instead of leaving the tokens
 * undefined.
 */
const BASE_CLASS = "otc-ui";

const STYLE_CLASS: Record<UiStyle, string> = {
  [UiStyle.Classic]: "otc-style-classic",
  [UiStyle.Translucent]: "otc-style-translucent",
  [UiStyle.Liquid]: "otc-style-liquid",
};

/** Every class this module can put on an element, so a refresh can clear them first. */
const REDUCE_CLASS = "otc-reduce-transparency";

const ALL_CLASSES = [BASE_CLASS, REDUCE_CLASS, ...Object.values(STYLE_CLASS)];

/** Narrow whatever data.json held to a style this build knows; anything else is classic. */
export const normalizeUiStyle = (value: unknown): UiStyle =>
  Object.values(UiStyle).includes(value as UiStyle) ? (value as UiStyle) : UiStyle.Classic;

/**
 * The class list for a style, base class first. `reduceTransparency` adds the
 * class that makes the glass styles solid; classic ignores it (it has no glass).
 */
export const uiStyleClasses = (style: unknown, reduceTransparency = false): string[] => [
  BASE_CLASS,
  STYLE_CLASS[normalizeUiStyle(style)],
  ...(reduceTransparency ? [REDUCE_CLASS] : []),
];

/**
 * Keep an element's style classes in step with the setting.
 *
 * The sidebar and the floating panel are not inside one React tree, so each
 * container subscribes on its own; the returned function stops that and takes
 * the classes off again.
 */
export const bindUiStyle = (el: HTMLElement): (() => void) => {
  const apply = (): void => {
    el.classList.remove(...ALL_CLASSES);
    const { uiStyle, reduceTransparency } = settingsStore.read().appearance;
    el.classList.add(...uiStyleClasses(uiStyle, reduceTransparency));
  };
  apply();
  const unwatch = settingsStore.watch(apply);
  return () => {
    unwatch();
    el.classList.remove(...ALL_CLASSES);
  };
};

/**
 * Give a dialog the current style classes and keep them current while it is open.
 *
 * Call it first thing in `onOpen`. `otc-modal` is what the stylesheet scopes the
 * dialog rules to, so nothing here (or in styles.css) reaches another plugin's
 * dialog or Obsidian's own. Obsidian's Modal has no disposal hook of its own, so
 * the unsubscribe is chained in front of the instance's `onClose`.
 */
export const styleModal = (modal: Modal): void => {
  modal.modalEl.addClass("otc-modal");
  const unbind = bindUiStyle(modal.modalEl);
  const close = modal.onClose.bind(modal);
  modal.onClose = () => {
    unbind();
    modal.modalEl.removeClass("otc-modal");
    close();
  };
};
