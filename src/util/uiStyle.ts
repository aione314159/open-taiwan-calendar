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
const ALL_CLASSES = [BASE_CLASS, ...Object.values(STYLE_CLASS)];

/** Narrow whatever data.json held to a style this build knows; anything else is classic. */
export const normalizeUiStyle = (value: unknown): UiStyle =>
  Object.values(UiStyle).includes(value as UiStyle) ? (value as UiStyle) : UiStyle.Classic;

/** The class list for a style, base class first. */
export const uiStyleClasses = (style: unknown): string[] => [
  BASE_CLASS,
  STYLE_CLASS[normalizeUiStyle(style)],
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
    el.classList.add(...uiStyleClasses(settingsStore.read().appearance.uiStyle));
  };
  apply();
  const unwatch = settingsStore.watch(apply);
  return () => {
    unwatch();
    el.classList.remove(...ALL_CLASSES);
  };
};
