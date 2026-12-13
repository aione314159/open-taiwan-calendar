// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/util/__tests__/uiMoment.assert.ts
import assert from "node:assert/strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const realMoment = require("moment");
// eslint-disable-next-line @typescript-eslint/no-require-imports
require("moment/locale/zh-tw");

// Obsidian's moment and language, stood in for
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
Module._load = (request: string, ...rest: unknown[]) => {
  if (request === "obsidian") return { getLanguage: () => "en", moment: realMoment };
  if (request === "src/util/moment") return { moment: realMoment };
  return load(request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { setLanguagePreference } = require("../../i18n") as typeof import("../../i18n");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { formatUi, uiWeekdaysMin } = require("../uiMoment") as typeof import("../uiMoment");

realMoment.locale("en");
const day = realMoment("2026-12-14", "YYYY-MM-DD");
const noteName = (): string => day.format("YYYY-MM-DD dddd");

// Obsidian in English, plugin following it
assert.equal(formatUi(day, "dddd"), "Monday");
const before = noteName();
assert.equal(before, "2026-12-14 Monday");

// The plugin switches to Traditional Chinese: its own text changes ...
setLanguagePreference("zh-TW");
assert.equal(formatUi(day, "dddd"), "星期一");
assert.equal(uiWeekdaysMin().join(""), "日一二三四五六");
// ... the shared moment instance and the daily note file name do not
assert.equal(realMoment.locale(), "en");
assert.equal(noteName(), before);
assert.equal(day.locale(), "en", "formatting does not change the date's own locale");

// And back to English
setLanguagePreference("en");
assert.equal(formatUi(day, "dddd"), "Monday");
assert.equal(uiWeekdaysMin()[1], "Mo");
assert.equal(noteName(), before);

console.log("uiMoment: all assertions passed");
