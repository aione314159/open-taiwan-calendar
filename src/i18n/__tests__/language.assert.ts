// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/i18n/__tests__/language.assert.ts
import assert from "node:assert/strict";

// The i18n layer asks Obsidian for its language; stand in for it
let obsidianLanguage = "en";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
Module._load = (request: string, ...rest: unknown[]) => {
  if (request === "obsidian") return { getLanguage: () => obsidianLanguage };
  if (request === "src/util/moment") return { moment: { locale: () => "en" } };
  return load(request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const i18n = require("../index") as typeof import("../index");
const { getLocale, normalizeLanguage, setLanguagePreference, subscribeLocale, t } = i18n;

// Follow Obsidian: Traditional Chinese -> zh-TW; Simplified Chinese and everything else -> English
obsidianLanguage = "zh-TW";
assert.equal(getLocale(), "zh-TW");
setLanguagePreference("auto");
assert.equal(getLocale(), "zh-TW");

// Subscribers hear only about real changes
let heard = 0;
const stop = subscribeLocale(() => (heard += 1));
setLanguagePreference("en");
assert.equal(getLocale(), "en");
assert.equal(heard, 1);
assert.equal(t("calendar.modeMonth"), "Month");
setLanguagePreference("en");
assert.equal(heard, 1, "same value, no notification");
setLanguagePreference("zh-TW");
assert.equal(t("calendar.modeMonth"), "月");
assert.equal(heard, 2);

// Back to following Obsidian
setLanguagePreference("auto");
assert.equal(getLocale(), "zh-TW");
assert.equal(heard, 2, "auto resolves to zh-TW again: still zh-TW, nothing to tell");

// Simplified Chinese Obsidian stays English in auto mode; a manual pick overrides it
obsidianLanguage = "zh";
setLanguagePreference("en"); // force a cache reset through a change
setLanguagePreference("auto");
assert.equal(getLocale(), "en");
setLanguagePreference("zh-TW");
assert.equal(getLocale(), "zh-TW");

// Unknown stored values mean auto
assert.equal(normalizeLanguage("fr"), "auto");
assert.equal(normalizeLanguage(undefined), "auto");
assert.equal(normalizeLanguage("zh-TW"), "zh-TW");

stop();
console.log("language: all assertions passed");
