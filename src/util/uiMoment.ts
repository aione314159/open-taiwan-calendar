import { moment } from "./moment";
import type { Moment } from "./moment";
import { getLocale } from "../i18n";

/**
 * Dates as the calendar's own text shows them.
 *
 * The shared moment instance belongs to Obsidian: its locale decides the names
 * inside daily note filenames (`dddd`), so changing it because the plugin's
 * language setting changed would rename tomorrow's notes. Anything the calendar
 * draws for the eye (weekday and month names) is therefore formatted on a copy
 * with the plugin's language, and the shared instance is left as it is.
 */
export const uiMomentLocale = (): string => (getLocale() === "zh-TW" ? "zh-tw" : "en");

/** `date.format(format)` in the plugin's language, without touching the shared locale. */
export const formatUi = (date: Moment, format: string): string =>
  date.clone().locale(uiMomentLocale()).format(format);

/** The short weekday names in the plugin's language, Sunday first. */
export const uiWeekdaysMin = (): string[] => moment.localeData(uiMomentLocale()).weekdaysMin();
