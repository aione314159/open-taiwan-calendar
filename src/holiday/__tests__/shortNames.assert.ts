// Run with: npx ts-node --transpile-only -O '{"module":"commonjs"}' src/holiday/__tests__/shortNames.assert.ts
//
// Every holiday name the plugin can put in a date cell must have a short form
// that fits the cell without an ellipsis, in both locales.
import assert from "node:assert/strict";
import { en } from "../../i18n/en";
import { zhTW } from "../../i18n/zh-TW";
import { truncateDisplayLabel, DISPLAY_LABEL_MAX_CHARS } from "../../note/format";
import { HOLIDAY_SHORT_NAME_KEYS } from "../shortNames";
import { computeAlgorithmicHolidays, getRocHoliday, ROC_HOLIDAY_TABLE } from "../rocHoliday";

// Every name that can appear: the bundled table plus the algorithmic fallback
// for a wide span of years (the fallback is what future years use)
const names = new Set<string>();
for (const entries of Object.values(ROC_HOLIDAY_TABLE)) entries.forEach((e) => names.add(e.name));
for (let year = 2000; year <= 2100; year++) {
  computeAlgorithmicHolidays(year).forEach((e) => names.add(e.name));
}
// And through the public lookup, for every day of the years the table covers
for (const year of Object.keys(ROC_HOLIDAY_TABLE).map(Number)) {
  for (let m = 1; m <= 12; m++) {
    for (let d = 1; d <= 31; d++) {
      const name = getRocHoliday(year, m, d).name;
      if (name) names.add(name);
    }
  }
}
assert.ok(names.size >= 15, `expected the full set of names, got ${names.size}`);

const EN_MAX_CHARS = 6;
for (const name of names) {
  const key = HOLIDAY_SHORT_NAME_KEYS[name];
  assert.ok(key, `no short name key for "${name}"`);
  const zh = (zhTW as Record<string, string | undefined>)[key];
  const english = (en as Record<string, string>)[key];
  assert.ok(zh && english, `missing translation for ${key}`);
  assert.ok(Array.from(zh).length <= DISPLAY_LABEL_MAX_CHARS, `zh short name too long: ${zh}`);
  assert.ok(!zh.endsWith("…") && !english.endsWith("…"), `ellipsis in ${key}`);
  assert.ok(Array.from(english).length <= EN_MAX_CHARS, `en short name too long: ${english}`);
  // Showing the zh short name as is must equal what truncation would leave alone
  assert.equal(truncateDisplayLabel(zh), zh);
}

// A custom, ten-character holiday has no short name and is cut as before
const custom = "一二三四五六七八九十";
assert.equal(HOLIDAY_SHORT_NAME_KEYS[custom], undefined);
assert.equal(truncateDisplayLabel(custom), "一二三…");

// No key in the table is dangling
for (const key of Object.values(HOLIDAY_SHORT_NAME_KEYS)) {
  assert.ok(key in en, `unknown key ${key}`);
}

console.log(`shortNames: ${names.size} holiday names checked, all assertions passed`);
