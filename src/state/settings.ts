import { NOTE_TYPES, NoteType } from "../enum";
import type { Category } from "../event/categories";
import { ReminderChannel } from "../event/types";
import type { RocHolidayEntry } from "../holiday/types";
import type { ExternalCalendarSetting } from "../sync/external";
import type { MacosPushSetting } from "../sync/macosPush";
import { deepMerge } from "../util/object";
import { Store, useStoreValue } from "./store";

/**
 * Every field optional, all the way down.
 *
 * Settings arrive one fragment at a time — a single toggle, one edge of the
 * floating window — so the write path takes a patch rather than a whole object.
 */
export type DeepPartial<T> = T extends object
  ? { [K in keyof T]?: DeepPartial<T[K]> }
  : T;

/** How one granularity creates its note. */
export interface NoteConfig {
  useQuickAdd?: boolean;
  quickAddChoice?: string;
}

export enum LayoutMode {
  Normal = "Normal",
  Small = "Small",
}

/**
 * How big the status dots along a date cell's bottom edge are drawn.
 *
 * The string values double as the keys of data.json, so renaming one would
 * silently orphan a user's saved choice — the same reason NoteType's values are
 * fixed.
 */
export enum DotSize {
  Small = "Small",
  Medium = "Medium",
  Large = "Large",
}

/**
 * Which look the calendar surfaces are drawn in.
 *
 * Like DotSize, the string values are the keys stored in data.json and must
 * never be renamed. Later styles add their own member here.
 */
export enum UiStyle {
  Classic = "classic",
  Translucent = "translucent",
  Liquid = "liquid",
}

export interface AppearanceSetting {
  layout: LayoutMode;
  /**
   * The surface style of the calendar, its panels and its dialogs. A missing or
   * unknown value is treated as `classic` (see util/uiStyle.ts).
   */
  uiStyle: UiStyle;
  /**
   * Draw the glass styles solid: no blur, no transparency. The system's own
   * "reduce transparency" / "increase contrast" requests do the same without
   * this switch; it is for the user who wants it on regardless.
   */
  reduceTransparency: boolean;
  /**
   * The size of the "has a note" dot and the event dots.
   *
   * 4px reads as a hint at a glance and disappears at arm's length or on a
   * high-density display, which is why this is a setting rather than a constant.
   */
  dotSize: DotSize;
  pastTimeTransparent: boolean;
  /**
   * Whether resting the pointer on a date pops up the note preview.
   *
   * Separate from the core Page Preview plugin's own switch on purpose: that
   * one is shared with every plugin that registers a hover source, so turning
   * this calendar's preview off there would cost the user previews everywhere
   * else too.
   */
  hoverPreview: boolean;
  /**
   * Whether reading view shows the note's `otc-events` as formatted rows.
   *
   * The entries are stored in frontmatter, which reading view renders as either
   * nothing or a raw YAML table depending on Obsidian's own property setting.
   * Neither is readable, hence the block — and hence the switch, because a
   * plugin that adds something to the top of the user's notes has to let them
   * take it away again.
   */
  readingViewEvents: boolean;
  /**
   * Whether the calendar also shows the Reminder plugin's inline marks,
   * `(@2026-12-29 09:30)` on open to-dos. Read-only; off by default because it
   * means scanning the vault's open tasks.
   */
  inlineReminders: boolean;
  /** Where each toolbar action lives: on the bar, in the "more" menu, or nowhere. */
  toolbar: ToolbarSetting;
  /**
   * The week-number column of the month view: always, never, or only while
   * Periodic Notes has weekly notes on (auto).
   */
  weekColumn: "show" | "hide" | "auto";
  /**
   * The first column of the month grid. Monday is the long-standing layout and
   * stays the default; Sunday only changes how the grid is laid out. It never
   * touches the shared moment locale, so note names built from week-related
   * format tokens come out the same either way.
   */
  weekStart: "monday" | "sunday";
  /**
   * How many weeks the month grid draws: always six, so the height never
   * changes, or only the weeks the month touches (four to six).
   */
  gridRows: "fixed" | "auto";
  /**
   * Whether the dates of the neighbouring months that fill the first and last
   * rows are shown. Off leaves those cells blank (same size, so the grid stays
   * aligned), inert and out of the keyboard's way.
   */
  showOutsideDays: boolean;
  /**
   * Whether a plain vertical wheel over the month grid turns the page. Off by
   * default so the sidebar can still be scrolled past the grid; sideways swipes
   * and Shift plus the wheel turn pages whatever this says.
   */
  wheelNavigation: boolean;
  /** Whether a day's note dot shows if its to-dos are all done. */
  taskProgress: boolean;
  /** Whether opening another month's daily note pages the calendar to it. */
  followActiveNote: boolean;
  /** Whether the sidebar shows the selected day's panel below the grid. */
  dayPanel: boolean;
  /** Whether that panel is folded to its heading. */
  dayPanelCollapsed: boolean;
  /** Whether the sidebar lists what is coming up below the grid. */
  upcoming: boolean;
  /** Whether that list is folded to its heading. */
  upcomingCollapsed: boolean;
  /**
   * How far ahead that list reaches: the next 7 or 30 days from today, or the
   * rest of the year the grid shows (the long-standing behaviour, and the
   * default). Anything else stored is read as "year".
   */
  upcomingRange: "7d" | "30d" | "year";
  /** The most entries that list shows; 0 means no limit. */
  upcomingLimit: number;
  /** Whether the holiday statistics under the grid are folded to their heading. */
  holidayStatsCollapsed: boolean;
}

/** Where one toolbar action is offered. */
export type ToolbarPlacement = "bar" | "menu" | "hidden";

export interface ToolbarSetting {
  settings: ToolbarPlacement;
  addEvent: ToolbarPlacement;
  eventList: ToolbarPlacement;
  jump: ToolbarPlacement;
  legend: ToolbarPlacement;
  theme: ToolbarPlacement;
}

export const TOOLBAR_BUTTONS: Array<keyof ToolbarSetting> = [
  "settings",
  "addEvent",
  "eventList",
  "jump",
  "legend",
  "theme",
];

/** The "+" stays on the bar; everything else starts out in the "more" menu. */
export const DEFAULT_TOOLBAR: ToolbarSetting = {
  settings: "menu",
  addEvent: "bar",
  eventList: "menu",
  jump: "menu",
  legend: "menu",
  theme: "menu",
};

/**
 * One button's placement from whatever data.json holds.
 *
 * Older versions stored a boolean per button: `true` maps to the button's
 * default placement and `false` to hidden, so someone who switched the
 * light/dark button off does not find it back in the menu after upgrading.
 * Anything else that is not a known placement falls back to the default.
 */
export const toolbarPlacement = (
  value: unknown,
  button: keyof ToolbarSetting
): ToolbarPlacement => {
  if (value === "bar" || value === "menu" || value === "hidden") return value;
  if (value === false) return "hidden";
  return DEFAULT_TOOLBAR[button];
};

export interface FloatingWindowSetting {
  visible: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a newly created entry starts out as. */
export interface EventDefaultsSetting {
  /** `#rrggbb` for an entry that carries a reminder. */
  reminderColor: string;
  /** `#rrggbb` for an entry that is only marked on the calendar. */
  eventColor: string;
  /**
   * Whether adding an entry from a line in a note appends a mark to that line
   * (🔔 or 🗓 and the date), so the note shows it has been scheduled.
   */
  markSourceLine: boolean;
}

export interface ReminderSetting {
  /** The master switch. Off means nothing fires, events still show on the calendar. */
  enabled: boolean;
  /**
   * Days before the event a new reminder fires on.
   * The default `[1, 0]` is the rule the feature was asked for: once the day
   * before, once on the day itself.
   */
  defaultOffsets: number[];
  /** `HH:mm` local time a new reminder fires at. */
  defaultTime: string;
  /** Which channels a new reminder announces itself through. */
  /**
   * How every reminder announces itself.
   *
   * One global setting rather than a field on each entry: the channels are a
   * preference about how this vault interrupts its owner, not a property of any
   * particular reminder, and repeating them on every entry would put three
   * strings into the frontmatter of every note for nothing.
   */
  channels: ReminderChannel[];
  /** How long "remind me later" pushes a modal reminder back. */
  snoozeMinutes: number;
}

/** What `obsidian://open-taiwan-calendar` links are allowed to do. */
export interface ProtocolSetting {
  /**
   * Whether a link carrying `save=1` writes straight to the vault.
   *
   * Off by default: anything on the machine can open an `obsidian://` link,
   * so without this the link only opens the pre-filled dialog and the user
   * presses Add.
   */
  allowDirectAdd: boolean;
}

export type PluginSetting = Record<NoteType, NoteConfig> & {
  appearance: AppearanceSetting;
  floatingWindow: FloatingWindowSetting;
  eventDefaults: EventDefaultsSetting;
  reminder: ReminderSetting;
  protocol: ProtocolSetting;
  /**
   * The user's categories, in the order they chose. Entries refer to one by id
   * and are drawn in its colour; none by default, so the calendar looks exactly
   * as it did until the user adds one.
   */
  categories: Category[];
  /**
   * Category ids the calendar currently hides ("" stands for entries with no
   * category). A display filter only: nothing is deleted, and reminders still
   * fire for hidden entries. Empty by default, so everything shows.
   */
  hiddenCategories: string[];
  /**
   * Read-only calendars shown beside the user's own entries (an `.ics` file in
   * the vault, or the macOS Calendar app). Nothing from them is written into a
   * note. None by default, so the calendar looks exactly as it did.
   */
  externalCalendars: ExternalCalendarSetting[];
  /**
   * Pushing the plugin's own entries into one calendar of the macOS Calendar
   * app, one way. Off by default; see src/sync/macosPush.ts.
   */
  macosPush: MacosPushSetting;
  /**
   * Which reminders have already fired, keyed by `<event id>#<offset>` and
   * holding the `YYYY-MM-DD` they fired on.
   *
   * This lives in data.json rather than in events.json on purpose: it is a
   * per-machine playback record, not shared data. Syncing it would mean a
   * reminder dismissed on the desktop never appears on the laptop at all.
   */
  reminderState: Record<string, string>;
  /**
   * The day of the last reminder sweep on this machine, `YYYY-MM-DD`, or empty
   * before the first one.
   *
   * What lets the first sweep after a gap find the reminders that came and went
   * while Obsidian was closed — and only those: entries already over before the
   * last sweep were seen then.
   */
  lastSweepDate: string;
  /**
   * Snoozes of an hour or more, keyed like `reminderState`, holding the epoch
   * ms they end at. Short snoozes stay in memory on purpose (a restart brings
   * the reminder straight back); "tomorrow" has to survive the restart.
   */
  snoozeState: Record<string, number>;
  /** The section "note a to-do on this day" last wrote to. */
  lastCaptureSection: string;
  /**
   * What carrying open to-dos into today does to the originals: leave them, or
   * mark them `[>]` (moved).
   */
  carryOverSource: "keep" | "migrate";
  /** Reminder / inline-mark pairs the user said not to warn about again. */
  ignoredDuplicates: string[];
  /**
   * The language of the calendar and its dialogs: follow Obsidian's own
   * (auto), or Traditional Chinese or English whatever Obsidian uses. Anything
   * else stored is read as auto.
   */
  language: "auto" | "zh-TW" | "en";
  /** What the ribbon icon does: toggle the floating panel, reveal the sidebar calendar, or nothing (hidden). */
  ribbonAction: "floating" | "sidebar" | "hidden";
  /**
   * When a click on a missing note asks before creating it: always (the old
   * behaviour), only for past dates, or never. An explicit "create note" menu
   * item never asks.
   */
  createConfirm: "always" | "pastOnly" | "never";
  /**
   * What a click on a day cell does: open (or create) that day's note, the way
   * it always has, or only select the day for the day panel and leave opening
   * to a double-click, Enter or the panel's button. Ctrl/Cmd-click (split) and
   * Alt-click (quiet create) work in both modes. Week, month and quarter cells
   * ignore it.
   */
  dayClickAction: "open" | "select";
  /**
   * Calendars the Directorate-General of Personnel Administration has announced
   * but this plugin does not bundle yet, keyed by year. They take precedence
   * over the built-in table.
   */
  holidayOverrides: Record<number, RocHolidayEntry[]>;
};

const blankNoteConfig = (): NoteConfig => ({
  useQuickAdd: false,
  quickAddChoice: "",
});

const blankNoteConfigs = (): Record<NoteType, NoteConfig> => {
  const configs = {} as Record<NoteType, NoteConfig>;
  NOTE_TYPES.forEach((type) => {
    configs[type] = blankNoteConfig();
  });
  return configs;
};

export const defaultSetting: PluginSetting = {
  ...blankNoteConfigs(),
  appearance: {
    layout: LayoutMode.Normal,
    uiStyle: UiStyle.Classic,
    reduceTransparency: false,
    dotSize: DotSize.Small,
    pastTimeTransparent: false,
    hoverPreview: true,
    readingViewEvents: true,
    inlineReminders: false,
    toolbar: { ...DEFAULT_TOOLBAR },
    weekColumn: "auto",
    weekStart: "monday",
    gridRows: "fixed",
    showOutsideDays: true,
    wheelNavigation: false,
    taskProgress: true,
    followActiveNote: true,
    dayPanel: true,
    dayPanelCollapsed: false,
    upcoming: true,
    upcomingCollapsed: false,
    upcomingRange: "year",
    upcomingLimit: 0,
    // Folded by default: a year's list of long weekends is a dozen lines, and
    // the grid is what the panel is opened for
    holidayStatsCollapsed: true,
  },
  floatingWindow: {
    visible: false,
    x: 80,
    y: 80,
    width: 400,
    height: 450,
  },
  eventDefaults: {
    // Two colours rather than one: a reminder and a plain marker are different
    // kinds of thing, and telling them apart at a glance on the grid is the
    // whole job of a coloured dot.
    reminderColor: "#e07a5f",
    eventColor: "#3d5a80",
    markSourceLine: false,
  },
  reminder: {
    enabled: true,
    defaultOffsets: [1, 0],
    defaultTime: "09:00",
    channels: [ReminderChannel.MODAL, ReminderChannel.NOTICE],
    snoozeMinutes: 10,
  },
  protocol: {
    allowDirectAdd: false,
  },
  categories: [],
  hiddenCategories: [],
  externalCalendars: [],
  macosPush: { enabled: false, calendar: "", confirmed: false, mapping: [] },
  reminderState: {},
  lastSweepDate: "",
  snoozeState: {},
  lastCaptureSection: "",
  carryOverSource: "keep",
  ignoredDuplicates: [],
  language: "auto",
  ribbonAction: "floating",
  createConfirm: "always",
  dayClickAction: "open",
  holidayOverrides: {},
};

export const settingsStore = new Store<PluginSetting>(defaultSetting);

/** Fold a fragment into the current settings. */
export const patchSettings = (patch: DeepPartial<PluginSetting>): void => {
  settingsStore.write(deepMerge(settingsStore.read(), patch));
};

/**
 * Swap the override table out wholesale.
 *
 * Kept separate from `patchSettings` because the two have different meanings:
 * this one is "forget what was there and use exactly this", which is what the
 * settings page needs so that handing it an empty object clears a bad paste.
 */
export const replaceHolidayOverrides = (
  value: Record<number, RocHolidayEntry[]>
): void => {
  settingsStore.write({ ...settingsStore.read(), holidayOverrides: value });
};

/**
 * Swap the fired-reminder record out wholesale.
 *
 * Same reason `replaceHolidayOverrides` exists: `patchSettings` merges, and the
 * scheduler's prune pass has to be able to *remove* the entries of events that
 * no longer exist. A merge would keep every key it was ever given, and the
 * record would grow for the life of the vault.
 */
export const replaceReminderState = (value: Record<string, string>): void => {
  settingsStore.write({ ...settingsStore.read(), reminderState: value });
};

/** Swap the persisted snoozes out wholesale; same reason as above. */
export const replaceSnoozeState = (value: Record<string, number>): void => {
  settingsStore.write({ ...settingsStore.read(), snoozeState: value });
};

export function useSetting<S>(select: (setting: PluginSetting) => S): S {
  return useStoreValue(settingsStore, select);
}
