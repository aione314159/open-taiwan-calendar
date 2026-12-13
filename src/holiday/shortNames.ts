import type { TranslationKey } from "../i18n/en";

/**
 * Which translation key holds the short name of each built-in holiday.
 *
 * A date cell has room for about three Chinese characters, and a longer name
 * used to be cut off ("開國紀…"). Every name the bundled calendar and the
 * algorithmic fallback can produce has a short form here; the short forms live
 * in the locale tables so English shows English. The keys of this table are the
 * full names exactly as they appear in rocHolidayData.ts — proper nouns taken
 * from the government calendar, so, like the table itself, data rather than UI
 * copy — and a name that is not listed (one a user adds through the override
 * JSON) simply has no short form and is truncated as before.
 *
 * Only the cell label uses these. The tooltip, the day panel, the statistics and
 * the accessible name keep the full name.
 */
export const HOLIDAY_SHORT_NAME_KEYS: Readonly<Record<string, TranslationKey>> = {
  開國紀念日: "holiday.short.foundingDay",
  和平紀念日: "holiday.short.peaceDay",
  兒童節: "holiday.short.childrensDay",
  兒童節及民族掃墓節: "holiday.short.childrensDay",
  勞動節: "holiday.short.labourDay",
  國慶日: "holiday.short.nationalDay",
  民族掃墓節: "holiday.short.tombSweeping",
  清明節: "holiday.short.qingming",
  除夕: "holiday.short.newYearsEve",
  農曆除夕: "holiday.short.newYearsEve",
  小年夜: "holiday.short.smallNewYearsEve",
  春節: "holiday.short.newYear",
  端午節: "holiday.short.dragonBoat",
  中秋節: "holiday.short.midAutumn",
  孔子誕辰紀念日: "holiday.short.confucius",
  "孔子誕辰紀念日/教師節": "holiday.short.confucius",
  臺灣光復暨金門古寧頭大捷紀念日: "holiday.short.retrocession",
  行憲紀念日: "holiday.short.constitution",
  補假: "holiday.short.dayOffInLieu",
  補行上班: "holiday.short.makeupWorkday",
};
