import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import classNames from "classnames";
import { moment } from "src/util/moment";
import { isDarkMode } from "src/util/theme";
import type { Moment } from "src/util/moment";
import "moment/locale/zh-tw";
import type { PaneType } from "obsidian";
import { expandEvents } from "../event/recurrence";
import { UNCATEGORIZED, toggleHidden } from "../event/categories";
import { useDisplayEvents } from "../event/displayEvents";
import { sortForDay } from "../event/store";
import { indexByDate, indexByRange, NO_ITEMS } from "../event/dayIndex";
import { useInlineReminders } from "../event/inlineReminders";
import { externalOnDay } from "../sync/external";
import type { ExternalEvent } from "../sync/external";
import { useExternalEvents } from "../sync/externalStore";
import { useTaskStats } from "../note/taskStats";
import { useActiveNote } from "../state/activeNote";
import { selectDate, useSelectedDate } from "../state/selection";
import {
  readDisplayMonth,
  setDisplayMonth,
  setViewMode,
  useCalendarView,
} from "../state/view";
import { formatLabel, formatMonth } from "../note/format";
import { noteExists } from "../note/noteOps";
import { granularityDisabledHint } from "../note/periodicNotes";
import { useNotes } from "../state/notes";
import type { NoteIndex } from "../state/notes";
import { DotSize, LayoutMode, patchSettings, toolbarPlacement, useSetting } from "../state/settings";
import type { ToolbarSetting } from "../state/settings";
import { pageTurn } from "../util/pageTurn";
import { resolveGridShortcut } from "./gridShortcuts";
import { createWheelNavigator } from "../util/wheelNav";
import { gridRowCount, gridStartIso, mondayColumn } from "../util/weekGrid";
import type { PageTurn } from "../util/pageTurn";
import { uiStyleClasses } from "../util/uiStyle";
import { NoteType } from "../enum";
import { getLocale, t } from "../i18n";
import { useLocale } from "../i18n/useLocale";
import { formatUi, uiWeekdaysMin } from "../util/uiMoment";
import type { TranslationKey } from "../i18n";
import DayCell from "./DayCell";
import type { DayCellActions } from "./DayCell";
import { Menu, setIcon, setTooltip } from "obsidian";
import IconButton from "./IconButton";
import JumpToDate from "./JumpToDate";
import Legend from "./Legend";
import HolidayStats from "./HolidayStats";
import WeekView from "./WeekView";
import { useLayoutTier } from "./LayoutTierContext";
import MiniMonthGrid from "./MiniMonthGrid";
import { buildYearMonths } from "../util/yearMonths";
import type { CalendarEvent } from "../event/types";
import { holidayStats } from "../holiday/holidayStats";

/** How long a date picked in the jump picker stays marked. */
const FLASH_MS = 2000;

/**
 * Follow the plugin's locale and start the week on Monday.
 *
 * This mutates the moment instance Obsidian shares out, which is why the locale
 * name has to track the plugin's own: pinning it to Chinese would leave an
 * English vault with Chinese weekday names inside daily note filenames built
 * from a `dddd` token. Monday as the first day of the week is a deliberate
 * product decision, not a locale default.
 *
 * It stays Monday whatever the "week starts on" setting says: that setting
 * lays out the month grid only (see `firstDow` below). Changing the shared
 * instance for it would also change week numbers and weekly note names
 * everywhere else Obsidian uses moment.
 */
moment.locale(getLocale() === "zh-TW" ? "zh-tw" : "en", { week: { dow: 1 } });

const DAYS_IN_WEEK = 7;
const MONTHS_IN_YEAR = 12;
const QUARTERS_IN_YEAR = 4;

const QUARTER_KEYS: TranslationKey[] = [
  "calendar.quarterCell1",
  "calendar.quarterCell2",
  "calendar.quarterCell3",
  "calendar.quarterCell4",
];

type ViewMode = "week" | "month" | "year";

/** What the previous / next arrows are called, by what one step moves. */
const PREV_KEY: Record<ViewMode, TranslationKey> = {
  week: "calendar.prevWeek",
  month: "calendar.prevMonth",
  year: "calendar.prevYear",
};
const NEXT_KEY: Record<ViewMode, TranslationKey> = {
  week: "calendar.nextWeek",
  month: "calendar.nextMonth",
  year: "calendar.nextYear",
};

/**
 * The dot size lands as a class on the calendar root, and styles.css turns it
 * into a custom property every dot reads. Keeping the pixel values in the
 * stylesheet is what lets the compact layout shrink each step by one pixel
 * without this file knowing anything about it.
 */
const DOT_SIZE_CLASS: Record<DotSize, string> = {
  [DotSize.Small]: "is-dots-small",
  [DotSize.Medium]: "is-dots-medium",
  [DotSize.Large]: "is-dots-large",
};

/**
 * How long the grid's page-turn animation runs, read from --otc-motion-base so
 * the stylesheet stays the single source (a style may override it).
 */
const slideMs = (el: HTMLElement | null): number => {
  const raw = el ? getComputedStyle(el).getPropertyValue("--otc-motion-base").trim() : "";
  const value = parseFloat(raw);
  if (Number.isNaN(value)) return 180;
  return raw.endsWith("ms") ? value : value * 1000;
};

/** How often the clock is checked for having crossed into a new day. */
const DAY_CHECK_INTERVAL_MS = 60_000;

/**
 * The current day, kept fresh while the panel stays open.
 *
 * A `moment()` read during render is only as recent as the last render, so a
 * calendar left open past midnight goes on badging yesterday as today until
 * something unrelated — a settings change, a new note — happens to re-render
 * it. Opening a note does not, which is exactly the case where the stale badge
 * is noticed. The interval returns the previous moment untouched whenever the
 * day has not changed, so the common tick costs a comparison and no re-render.
 */
export const useToday = (): Moment => {
  const [today, setToday] = useState<Moment>(() => moment().startOf("day"));
  useEffect(() => {
    const timer = window.setInterval(() => {
      setToday((current) =>
        current.isSame(moment(), "day") ? current : moment().startOf("day")
      );
    }, DAY_CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, []);
  return today;
};

export interface CalendarProps {
  openOrCreateNote: (
    date: Moment,
    type: NoteType,
    notes: NoteIndex,
    newLeaf?: PaneType | false
  ) => void;
  onContextMenu: (
    event: MouseEvent,
    date: Moment,
    type: NoteType,
    notes: NoteIndex,
    /**
     * True when Periodic Notes has this granularity switched off, so the menu
     * leaves out the items that would open or create a note. Adding an event
     * has nothing to do with Periodic Notes and stays available either way.
     */
    noteActionsDisabled?: boolean
  ) => void;
  onHoverPreview: (
    event: MouseEvent,
    targetEl: HTMLElement,
    date: Moment,
    type: NoteType,
    notes: NoteIndex
  ) => void;
  isNoteTypeEnabled: (type: NoteType) => boolean;
  onOpenSettings: () => void;
  /** Shows an entry's info card beside the clicked chip or row. */
  onOpenEvent: (event: CalendarEvent, anchor: HTMLElement) => void;
  /** Shows the read-only info card of an external calendar's event. */
  onOpenExternal: (event: ExternalEvent, anchor: HTMLElement) => void;
  /** An entry row was dropped on a day: moves the entry (by id) to start there. */
  onMoveEvent: (id: string, start: string) => void;
  /** Opens the quick-add dialog with the clicked day already filled in. */
  onAddEvent: (date: Moment) => void;
  /** Alt-click on a day: create its note without opening it. */
  onCreateQuietly: (date: Moment) => void;
  /** Opens the list of every entry, split into reminders and events. */
  onShowEventList: () => void;
  /** Flips Obsidian between light and dark. */
  onToggleColorScheme: () => void;
  /**
   * Subscribe to colour-scheme changes; returns the unsubscribe function.
   * Passed in rather than wired up here because the underlying workspace event
   * needs `App`, which this component deliberately never touches.
   */
  subscribeColorScheme: (onChange: () => void) => () => void;
  /** Writes the settings to disk after a change made from the calendar. */
  onSaveSettings: () => void;
}

const Calendar: React.FC<CalendarProps> = ({
  openOrCreateNote,
  onContextMenu,
  onHoverPreview,
  isNoteTypeEnabled,
  onOpenSettings,
  onOpenEvent,
  onOpenExternal,
  onMoveEvent,
  onAddEvent,
  onCreateQuietly,
  onShowEventList,
  onToggleColorScheme,
  subscribeColorScheme,
  onSaveSettings,
}) => {
  const notes = useNotes((state) => state);
  const events = useDisplayEvents();
  const inlineReminders = useInlineReminders((state) => state);
  const ignoredDuplicates = useSetting((state) => state.ignoredDuplicates);
  const categories = useSetting((state) => state.categories);
  const hiddenCategories = useSetting((state) => state.hiddenCategories);
  const taskProgress = useSetting((state) => state.appearance.taskProgress);
  const toolbar = useSetting((state) => state.appearance.toolbar);
  const weekColumnSetting = useSetting((state) => state.appearance.weekColumn);
  // 0 = Sunday, 1 = Monday, as moment's day() counts
  const firstDow = useSetting((state) => state.appearance.weekStart) === "sunday" ? 0 : 1;
  const lastDow = (firstDow + 6) % DAYS_IN_WEEK;
  const fixedRows = useSetting((state) => state.appearance.gridRows) !== "auto";
  const showOutsideDays = useSetting((state) => state.appearance.showOutsideDays) !== false;
  const verticalWheel = useSetting((state) => state.appearance.wheelNavigation) === true;
  // A column of numbers that cannot be clicked is only noise, so "auto" shows
  // it only while weekly notes are on
  const showWeekColumn =
    weekColumnSetting === "show" ||
    (weekColumnSetting === "auto" && isNoteTypeEnabled(NoteType.WEEKLY));
  const taskStats = useTaskStats((state) => state);

  // Settings are subscribed rather than read once. A plain read would leave
  // React unaware that anything changed, and the floating panel — which does
  // not listen for the settings-updated workspace event — would go on showing
  // the old layout until it was closed and reopened.
  const layout = useSetting((state) => state.appearance.layout);
  const pastTimeTransparent = useSetting(
    (state) => state.appearance.pastTimeTransparent
  );
  const hoverPreview = useSetting((state) => state.appearance.hoverPreview);
  const dotSize = useSetting((state) => state.appearance.dotSize);
  const uiStyle = useSetting((state) => state.appearance.uiStyle);
  const reduceTransparency = useSetting((state) => state.appearance.reduceTransparency);
  const holidayOverrides = useSetting((state) => state.holidayOverrides);
  // Only the exact value "select" turns the new behaviour on; anything else a
  // hand-edited data.json might hold keeps the long-standing click-opens-note
  const selectOnClick = useSetting((state) => state.dayClickAction) === "select";

  // The colour scheme is Obsidian's state, so it is read from Obsidian on every
  // change rather than mirrored into React state. A toggle made in the command
  // palette or the appearance settings has to move this button too.
  const isDark = useSyncExternalStore(subscribeColorScheme, isDarkMode);

  // Renders again when the language setting changes
  const locale = useLocale();
  const tier = useLayoutTier();
  const today = useToday();
  // The month shown and the view live in a store outside this tree, so a
  // re-render (or reopening the sidebar) keeps them; see state/view.ts
  const view = useCalendarView();
  const activeNote = useActiveNote();
  const selectedIso = useSelectedDate();
  const anchor = useMemo(() => moment(view.anchor, "YYYY-MM-DD"), [view.anchor]);
  const mode: ViewMode = view.mode;
  const setAnchor = (next: Moment | ((current: Moment) => Moment)): void =>
    setDisplayMonth(typeof next === "function" ? next(readDisplayMonth()) : next);
  const setMode = setViewMode;
  const [jumpOpen, setJumpOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [flashIso, setFlashIso] = useState<string | null>(null);
  // Which way the grid last moved, for the entry animation. Derived from the
  // shown month/year, not from the button pressed, so the arrows, PageUp /
  // PageDown, the jump box and Today all animate the same way. `slideTick`
  // alternates so a second press during the animation restarts it instead of
  // queueing behind it.
  const [slide, setSlide] = useState<PageTurn>(null);
  const [slideTick, setSlideTick] = useState(0);
  const shownBefore = useRef({ anchor: view.anchor, mode: view.mode });
  const slideTimer = useRef<number | undefined>(undefined);
  // Roving tabindex: the one day (or month, in the year view) the grid's single
  // tab stop sits on, and whether the last move came from the keyboard
  const [focusIso, setFocusIso] = useState<string | null>(null);
  const keyboardMove = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Unique per calendar: the sidebar and the floating panel can both be open
  const labelPrefix = `otc-day-${useId().replace(/:/g, "")}`;

  useEffect(() => {
    const before = shownBefore.current;
    shownBefore.current = { anchor: view.anchor, mode: view.mode };
    const turn = pageTurn(before, shownBefore.current, firstDow);
    if (!turn) return;
    setSlide(turn);
    setSlideTick((tick) => tick + 1);
    // Cleared by timer, not by animationend: with reduced motion there is no
    // animation to end. The timer lives in a ref rather than in this effect's
    // cleanup: a later change that is not a page turn (another day of the same
    // month) re-runs the effect, and a cleanup would cancel the timer without
    // anything left to clear the class. A new page turn replaces it.
    window.clearTimeout(slideTimer.current);
    slideTimer.current = window.setTimeout(() => setSlide(null), slideMs(rootRef.current) + 40);
  }, [view.anchor, view.mode]);

  useEffect(() => () => window.clearTimeout(slideTimer.current), []);

  useEffect(() => {
    if (!flashIso) return;
    const timer = window.setTimeout(() => setFlashIso(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashIso]);

  // After a keyboard move the grid may have re-rendered for another month;
  // put the focus back on the cell that now holds the tab stop
  useEffect(() => {
    if (!keyboardMove.current || !focusIso) return;
    keyboardMove.current = false;
    rootRef.current
      ?.querySelector<HTMLElement>(`[data-iso="${focusIso}"], [data-month="${focusIso.slice(0, 7)}"]`)
      ?.focus();
  }, [focusIso, anchor, mode]);

  /** Move the keyboard focus to a day, paging the grid when it leaves the month. */
  const moveFocus = (next: Moment, unit: ViewMode = "month"): void => {
    keyboardMove.current = true;
    const left =
      unit === "week"
        ? gridStartIso(next.format("YYYY-MM-DD"), firstDow) !==
          gridStartIso(anchor.format("YYYY-MM-DD"), firstDow)
        : !next.isSame(anchor, unit);
    if (left) setAnchor(next.clone());
    setFocusIso(next.format("YYYY-MM-DD"));
  };

  /** Arrow keys, PageUp/PageDown and Home on a day cell. Returns whether it handled the key. */
  const dayKey = (event: React.KeyboardEvent, date: Moment): boolean => {
    const step: Record<string, () => Moment> = {
      ArrowLeft: () => date.clone().subtract(1, "day"),
      ArrowRight: () => date.clone().add(1, "day"),
      ArrowUp: () => date.clone().subtract(1, "week"),
      ArrowDown: () => date.clone().add(1, "week"),
      // moment keeps the day of the month and clamps to the month's end
      PageUp: () => date.clone().subtract(1, "month"),
      PageDown: () => date.clone().add(1, "month"),
      Home: () => today.clone(),
    };
    const go = step[event.key];
    if (!go) return false;
    event.preventDefault();
    moveFocus(go());
    return true;
  };

  /** The week view's headings form one column: Up / Down move a day, PageUp / PageDown a week. */
  const weekKey = (event: React.KeyboardEvent, date: Moment): boolean => {
    const step: Record<string, () => Moment> = {
      ArrowUp: () => date.clone().subtract(1, "day"),
      ArrowDown: () => date.clone().add(1, "day"),
      PageUp: () => date.clone().subtract(1, "week"),
      PageDown: () => date.clone().add(1, "week"),
      Home: () => today.clone(),
    };
    const go = step[event.key];
    if (!go) return false;
    event.preventDefault();
    moveFocus(go(), "week");
    return true;
  };

  /** The same keys on a month cell in the year view: three months to a row. */
  const monthKey = (event: React.KeyboardEvent, month: Moment): boolean => {
    const step: Record<string, () => Moment> = {
      ArrowLeft: () => month.clone().subtract(1, "month"),
      ArrowRight: () => month.clone().add(1, "month"),
      ArrowUp: () => month.clone().subtract(3, "month"),
      ArrowDown: () => month.clone().add(3, "month"),
      PageUp: () => month.clone().subtract(1, "year"),
      PageDown: () => month.clone().add(1, "year"),
      Home: () => today.clone().startOf("month"),
    };
    const go = step[event.key];
    if (!go) return false;
    event.preventDefault();
    moveFocus(go().startOf("month"), "year");
    return true;
  };

  const closeLegend = useCallback(() => {
    setLegendOpen(false);
    // The legend lives in the "more" menu unless it was put on the bar
    rootRef.current
      ?.querySelector<HTMLButtonElement>(".otc-legend-button, .otc-more-button")
      ?.focus();
  }, []);

  const closeJump = useCallback(() => {
    setJumpOpen(false);
    // Back to the button that opened it, so keyboard users are not dropped at
    // the top of the document
    rootRef.current
      ?.querySelector<HTMLButtonElement>(".otc-jump-button, .otc-more-button")
      ?.focus();
  }, []);

  const shift = (direction: 1 | -1, unit: "week" | "month" | "year") =>
    setAnchor((current) => current.clone().add(direction, unit));

  // Wheel and trackpad paging over the grid. The listener is attached by hand
  // because React registers wheel handlers as passive, and a swipe that turns
  // the page has to cancel the scroll it would otherwise cause. A plain
  // vertical wheel is not cancelled unless the setting is on, so the sidebar
  // keeps scrolling.
  const bodyRef = useRef<HTMLDivElement>(null);
  const verticalWheelRef = useRef(verticalWheel);
  verticalWheelRef.current = verticalWheel;
  const turnPageRef = useRef<(step: 1 | -1) => void>(() => undefined);
  turnPageRef.current = (step) => shift(step, mode);
  const wheelNav = useMemo(() => createWheelNavigator(() => verticalWheelRef.current), []);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent): void => {
      const { consumed, step } = wheelNav.feed({
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        shiftKey: event.shiftKey,
        time: event.timeStamp,
      });
      if (!consumed) return;
      event.preventDefault();
      if (step !== 0) turnPageRef.current(step);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [wheelNav]);

  /**
   * The event handlers for one granularity's cell.
   *
   * A granularity Periodic Notes has switched off must stay visible but inert:
   * no handlers at all, `aria-disabled` set, and a tooltip carrying both the
   * reason and the way out. Leaving the click handler attached turns the week
   * column into a trap — it falls back to the interface defaults and drops a
   * brand new file into the vault root.
   */
  const cellHandlers = useCallback(
    (
      date: Moment,
      type: NoteType
    ): React.HTMLAttributes<HTMLDivElement> & { disabled: boolean } => {
      const index = notes[type];
      // Every clickable cell is a button to the keyboard and to screen
      // readers: focusable, Enter/Space click it, Shift+F10 or the menu key
      // opens its context menu
      const keyboard = (
        activate: (() => void) | null,
        menu: (target: HTMLElement) => void
      ): Pick<React.HTMLAttributes<HTMLDivElement>, "role" | "tabIndex" | "onKeyDown"> => ({
        role: "button",
        tabIndex: 0,
        onKeyDown: (event) => {
          if ((event.key === "Enter" || event.key === " ") && activate) {
            event.preventDefault();
            activate();
          } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
            event.preventDefault();
            menu(event.currentTarget);
          }
        },
      });
      const menuAt = (target: HTMLElement): MouseEvent => {
        const box = target.getBoundingClientRect();
        return new MouseEvent("contextmenu", { clientX: box.left + box.width / 2, clientY: box.bottom });
      };
      if (!isNoteTypeEnabled(type)) {
        return {
          disabled: true,
          "aria-disabled": true,
          title: granularityDisabledHint(type),
          // Announced as disabled and never activated; not a tab stop of its
          // own, so a column of disabled week numbers does not cost six Tabs
          ...keyboard(null, () => undefined),
          tabIndex: -1,
        };
      }
      return {
        disabled: false,
        ...keyboard(
          () => {
            if (type === NoteType.DAILY) selectDate(date.format("YYYY-MM-DD"));
            openOrCreateNote(date, type, index, false);
          },
          (target) => onContextMenu(menuAt(target), date, type, index)
        ),
        // Ctrl/Cmd click opens a split, so someone with the panel parked in a
        // corner keeps the tab they were working in
        onClick: (event) => {
          // The day panel follows the last day clicked, whatever happens next
          if (type === NoteType.DAILY) selectDate(date.format("YYYY-MM-DD"));
          // Alt-click on a day sets its note up for later without leaving the
          // note being worked on
          if (event.altKey && type === NoteType.DAILY) {
            onCreateQuietly(date);
            return;
          }
          // "Only select": a plain click stops at the selection above. Ctrl/Cmd
          // still opens a split, because asking for one is not a casual click.
          if (selectOnClick && type === NoteType.DAILY && !event.ctrlKey && !event.metaKey) return;
          openOrCreateNote(
            date,
            type,
            index,
            event.ctrlKey || event.metaKey ? "split" : false
          );
        },
        // Only registered in "only select" mode, where a double-click is how
        // a day's note is opened. The click handler has already selected it.
        onDoubleClick:
          selectOnClick && type === NoteType.DAILY
            ? (event: React.MouseEvent<HTMLDivElement>) => {
                if (event.altKey) return;
                openOrCreateNote(date, type, index, event.ctrlKey || event.metaKey ? "split" : false);
              }
            : undefined,
        onContextMenu: (event) => {
          event.preventDefault();
          onContextMenu(event.nativeEvent, date, type, index);
        },
        // Left off entirely rather than attached and made to return early: the
        // popup belongs to Obsidian and is triggered by the event this handler
        // fires, so not firing it is the only way to be sure none appears
        onMouseOver: hoverPreview
          ? (event: React.MouseEvent<HTMLDivElement>) =>
              onHoverPreview(
                event.nativeEvent,
                event.currentTarget,
                date,
                type,
                index
              )
          : undefined,
      };
    },
    [
      notes,
      isNoteTypeEnabled,
      openOrCreateNote,
      onContextMenu,
      onHoverPreview,
      hoverPreview,
      onCreateQuietly,
      selectOnClick,
      // The "switched off" hint on a disabled cell is text
      locale,
    ]
  );

  /** The weekday row, from the first column. `weekdaysMin()` starts on Sunday. */
  const weekdayNames = useMemo(() => {
    const names = uiWeekdaysMin();
    return [...names.slice(firstDow), ...names.slice(0, firstDow)];
    // `locale` is not read inside, but it is what the names depend on
  }, [firstDow, locale]);

  /**
   * Whole weeks of days, starting from the first-column day on or before the
   * 1st: six of them, or only as many as the month touches.
   */
  const monthFirstIso = anchor.format("YYYY-MM-01");
  const gridRows = gridRowCount(monthFirstIso, firstDow, fixedRows);
  const gridDays = useMemo(() => {
    const first = moment(gridStartIso(monthFirstIso, firstDow), "YYYY-MM-DD");
    return Array.from({ length: gridRows * DAYS_IN_WEEK }, (_, offset) =>
      first.clone().add(offset, "day")
    );
  }, [monthFirstIso, firstDow, gridRows]);

  // The day holding the grid's tab stop: the last day moved to, if it is on
  // screen; otherwise today, if on screen; otherwise the 1st of the month
  const gridIsos = gridDays.map((d) => d.format("YYYY-MM-DD"));
  const todayIsoForGrid = today.format("YYYY-MM-DD");
  // With the neighbouring months' dates hidden their cells are blank, so none
  // of them can hold the tab stop
  const shownMonth = anchor.format("YYYY-MM");
  const stopIsos = showOutsideDays ? gridIsos : gridIsos.filter((iso) => iso.startsWith(shownMonth));
  const rovingIso =
    focusIso && stopIsos.includes(focusIso)
      ? focusIso
      : stopIsos.includes(todayIsoForGrid) && today.isSame(anchor, "month")
        ? todayIsoForGrid
        : anchor.clone().startOf("month").format("YYYY-MM-DD");
  const rovingMonth = (focusIso ?? todayIsoForGrid).slice(0, 7);

  // Entries and inline marks bucketed by day once per repaint, so a cell does
  // a lookup instead of filtering the whole list
  // The week view shows seven days of its own, wherever the month grid would be
  const weekFirstIso = gridStartIso(anchor.format("YYYY-MM-DD"), firstDow);
  const weekDays = useMemo(() => {
    const first = moment(weekFirstIso, "YYYY-MM-DD");
    return Array.from({ length: DAYS_IN_WEEK }, (_, offset) => first.clone().add(offset, "day"));
  }, [weekFirstIso]);
  const weekIsos = weekDays.map((d) => d.format("YYYY-MM-DD"));
  const rovingWeekIso =
    focusIso && weekIsos.includes(focusIso)
      ? focusIso
      : weekIsos.includes(todayIsoForGrid)
        ? todayIsoForGrid
        : weekIsos[0];
  const gridFirstIso = mode === "week" ? weekFirstIso : gridIsos[0];
  const gridLastIso = mode === "week" ? weekDays[DAYS_IN_WEEK - 1].format("YYYY-MM-DD") : gridIsos[gridIsos.length - 1];
  const eventsByDay = useMemo(() => {
    // Series are expanded into their occurrences for the visible range only
    const index = indexByRange(expandEvents(events, gridFirstIso, gridLastIso), gridFirstIso, gridLastIso);
    // All-day first, then by start time; entries with no times keep their order
    for (const [day, list] of index) index.set(day, sortForDay(list, day));
    return index;
  }, [events, gridFirstIso, gridLastIso]);
  const inlineByDay = useMemo(() => indexByDate(inlineReminders), [inlineReminders]);
  // External calendars are bucketed on their own: they are drawn as a separate,
  // read-only layer and never mixed into the entries above
  const externalEvents = useExternalEvents();
  const externalByDay = useMemo(() => {
    const index = indexByRange(externalEvents, gridFirstIso, gridLastIso);
    for (const [day, list] of index) index.set(day, externalOnDay(list, day));
    return index;
  }, [externalEvents, gridFirstIso, gridLastIso]);

  const monthsOfYear = useMemo(() => {
    const january = anchor.clone().startOf("year");
    return Array.from({ length: MONTHS_IN_YEAR }, (_, offset) =>
      january.clone().add(offset, "month")
    );
  }, [anchor]);

  // The year view's twelve mini months, worked out in one pass: the year's
  // entries are bucketed by day once, and each day is a lookup. Skipped
  // outside the year view, where nothing reads it.
  const anchorYear = anchor.year();
  const yearMonths = useMemo(() => {
    if (mode !== "year") return [];
    const first = `${anchorYear}-01-01`;
    const last = `${anchorYear}-12-31`;
    return buildYearMonths(anchorYear, firstDow, holidayOverrides, indexByRange(events, first, last));
  }, [mode, anchorYear, firstDow, holidayOverrides, events]);

  /**
   * Long weekends per month, shown under each month in the year view. One that
   * crosses into the next month counts in both, as it does in the month view.
   */
  const monthLongWeekends = useMemo(
    () =>
      mode === "year"
        ? monthsOfYear.map(
            (m) =>
              holidayStats(m.toDate(), m.clone().endOf("month").toDate(), holidayOverrides)
                .runs.length
          )
        : [],
    [mode, monthsOfYear, holidayOverrides]
  );

  // How many title chips a cell has room for, from the height of its chip
  // area (the same for every cell, so one is measured). Only the wide tiers
  // draw chips. Measured before paint so the first wide frame is right.
  const [chipRows, setChipRows] = useState(0);
  useLayoutEffect(() => {
    if (tier === "narrow" || mode !== "month") return;
    const area = rootRef.current?.querySelector<HTMLElement>(".otc-day:not(.is-blank) .otc-chips");
    if (!area) return;
    const measure = (): void => {
      const style = getComputedStyle(area);
      const rowHeight = parseFloat(style.getPropertyValue("--otc-chip-h")) || 16;
      const gap = parseFloat(style.getPropertyValue("--otc-chip-gap")) || 2;
      setChipRows(Math.max(0, Math.floor((area.clientHeight + gap) / (rowHeight + gap))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [tier, mode, monthFirstIso, showOutsideDays, layout]);

  const todayIso = today.format("YYYY-MM-DD");
  const dayDisabled = !isNoteTypeEnabled(NoteType.DAILY);
  const dailyDisabledHint = dayDisabled ? granularityDisabledHint(NoteType.DAILY) : undefined;

  // The latest handlers for the cells to call. Assigned during render on
  // purpose: the memoised cells hold this ref, not the functions, so a render
  // that changes nothing a cell shows does not repaint it.
  const cellActions = useRef<DayCellActions>(null as unknown as DayCellActions);
  cellActions.current = {
    handlers: (date) => {
      const { disabled: _disabled, ...handlers } = cellHandlers(date, NoteType.DAILY);
      return handlers;
    },
    dayKey,
    openEvent: onOpenEvent,
    openExternal: onOpenExternal,
    moveEvent: onMoveEvent,
    selectDay: (iso) => selectDate(iso),
    contextMenu: (event, date, disabled) => {
      event.preventDefault();
      onContextMenu(event.nativeEvent, date, NoteType.DAILY, notes[NoteType.DAILY], disabled);
    },
  };

  const renderDay = (date: Moment) => {
    const iso = date.format("YYYY-MM-DD");
    // A blank cell keeps its size, so the grid stays aligned, and nothing else
    if (!showOutsideDays && !date.isSame(anchor, "month")) {
      return <div key={iso} className="otc-day is-blank" aria-hidden="true" />;
    }
    const hasNote = !!noteExists(date, NoteType.DAILY, notes[NoteType.DAILY]);
    return (
      <DayCell
        key={iso}
        iso={iso}
        todayIso={todayIso}
        isToday={date.isSame(today, "day")}
        isOutside={!date.isSame(anchor, "month")}
        isFaded={pastTimeTransparent && date.isBefore(today, "day")}
        isFlash={flashIso === iso}
        // A selected day that only shows as a neighbour month's filler is not marked
        isSelected={iso === selectedIso && date.isSame(anchor, "month")}
        isActiveNote={activeNote.type === NoteType.DAILY && activeNote.iso === iso}
        isRoving={iso === rovingIso}
        hasNote={hasNote}
        disabled={dayDisabled}
        disabledHint={dailyDisabledHint}
        hoverPreview={hoverPreview}
        firstDow={firstDow}
        lastDow={lastDow}
        doubleClickOpens={selectOnClick}
        events={eventsByDay.get(iso) ?? NO_ITEMS}
        external={externalByDay.get(iso) ?? NO_ITEMS}
        inline={inlineByDay.get(iso) ?? NO_ITEMS}
        tasks={taskProgress && hasNote ? taskStats[iso] : undefined}
        ignoredDuplicates={ignoredDuplicates}
        overrides={holidayOverrides}
        // Unique per calendar: the sidebar and the floating panel can both be open
        labelId={`${labelPrefix}-${iso}`}
        actions={cellActions}
        chips={tier !== "narrow"}
        chipRows={tier !== "narrow" ? chipRows : 0}
        locale={locale}
      />
    );
  };

  /** A mini month's day was clicked: the month view, on that day, selected. */
  const pickMiniDay = useCallback((iso: string): void => {
    selectDate(iso);
    setDisplayMonth(iso);
    setViewMode("month");
  }, []);

  const renderMonth = (date: Moment) => {
    const { disabled, ...handlers } = cellHandlers(date, NoteType.MONTHLY);
    const monthKey_ = date.format("YYYY-MM");
    const miniMonth = yearMonths[date.month()];
    return (
      <div key={monthKey_} className={classNames("otc-mini-month", { "is-current": date.isSame(today, "month") })}>
        {/* The heading keeps everything the old month cell did: opening or
            creating the month's note, the context menu, the hover preview, the
            tab stop and the arrow keys between months */}
        <div
          className={classNames("otc-cell", "otc-month", {
            "is-current": date.isSame(today, "month"),
            "is-disabled": disabled,
            "has-note": noteExists(date, NoteType.MONTHLY, notes[NoteType.MONTHLY]),
          })}
          {...handlers}
          data-month={monthKey_}
          tabIndex={
            monthKey_ ===
            (monthsOfYear.some((m) => m.format("YYYY-MM") === rovingMonth)
              ? rovingMonth
              : monthsOfYear[0].format("YYYY-MM"))
              ? 0
              : -1
          }
          onKeyDown={(event) => {
            if (!monthKey(event, date)) handlers.onKeyDown?.(event);
          }}
        >
          <span className="otc-month-name">
            {t("calendar.monthCell", {
              month: formatUi(date, t("calendar.monthCellFormat")),
              // A solar month straddles two lunar months; the earlier one wins
              lunar: formatMonth(date),
            })}
          </span>
          {monthLongWeekends[date.month()] > 0 && (
            <span className="otc-month-long-weekends">
              {t("calendar.monthLongWeekends", { count: monthLongWeekends[date.month()] })}
            </span>
          )}
        </div>
        {miniMonth && (
          <MiniMonthGrid
            month={miniMonth}
            todayIso={todayIso.startsWith(monthKey_) ? todayIso : ""}
            selectedIso={selectedIso.startsWith(monthKey_) ? selectedIso : ""}
            labelPrefix={labelPrefix}
            onPickDay={pickMiniDay}
            locale={locale}
          />
        )}
      </div>
    );
  };

  /** One entry per row of the grid, so the numbers line up with the weeks beside them. */
  const weekColumn = useMemo(
    () =>
      Array.from({ length: gridRows }, (_, row) => {
        // The row's Monday: the week a row is numbered (and its note named)
        // after, whichever day the row starts on
        const day = gridDays[row * DAYS_IN_WEEK + mondayColumn(firstDow)];
        const { disabled, ...handlers } = cellHandlers(day, NoteType.WEEKLY);
        return (
          <div
            key={`${day.weekYear()}-${day.week()}`}
            className={classNames("otc-cell", "otc-side-cell", {
              "is-disabled": disabled,
              "has-note": noteExists(
                day,
                NoteType.WEEKLY,
                notes[NoteType.WEEKLY]
              ),
            })}
            {...handlers}
          >
            {day.week()}
          </div>
        );
      }),
    [gridDays, gridRows, notes, cellHandlers, firstDow]
  );

  const quarterColumn = useMemo(
    () =>
      Array.from({ length: QUARTERS_IN_YEAR }, (_, index) => {
        const start = anchor.clone().startOf("year").add(index, "quarter");
        const { disabled, ...handlers } = cellHandlers(start, NoteType.QUARTERLY);
        const unit = t("calendar.quarterCellUnit");
        return (
          <div
            key={index}
            className={classNames("otc-cell", "otc-side-cell", "otc-quarter", {
              "is-disabled": disabled,
              "has-note": noteExists(
                start,
                NoteType.QUARTERLY,
                notes[NoteType.QUARTERLY]
              ),
            })}
            {...handlers}
          >
            {t(QUARTER_KEYS[index])}
            {/* Locales where the label already carries the unit ("Q1") leave
                this empty, and an empty line would still claim its height */}
            {unit && <span>{unit}</span>}
          </div>
        );
      }),
    [anchor, notes, cellHandlers, locale]
  );

  const titleParts: Array<[NoteType, string]> =
    mode === "week"
      ? [
          // One piece: the week's dates, which open the weekly note. It names
          // the week by its Monday, like the week column does.
          [
            NoteType.WEEKLY,
            t("calendar.weekRange", {
              from: weekDays[0].format("YYYY/M/D"),
              to: weekDays[DAYS_IN_WEEK - 1].format(
                weekDays[0].year() === weekDays[DAYS_IN_WEEK - 1].year() ? "M/D" : "YYYY/M/D"
              ),
            }),
          ],
        ]
      : [
          [NoteType.YEARLY, formatUi(anchor, t("calendar.headerYearFormat"))],
          [NoteType.MONTHLY, formatUi(anchor, t("calendar.headerMonthFormat"))],
          [NoteType.QUARTERLY, t("calendar.headerQuarter", { quarter: anchor.format("Q") })],
        ];
  const weekMonday = weekDays[mondayColumn(firstDow)];

  /**
   * "Today" brings the grid back to today's month (today's week, in the week
   * view), and
   * selects and flashes today's cell. Moving the anchor alone did nothing
   * visible while today's month or year was already on screen, which read as
   * a dead button — so the click always ends on today's cell. It does not
   * open today's note: that created one behind a confirmation for someone who
   * only wanted to page back, and the note is one click on the cell away.
   */
  const goToToday = (): void => {
    const iso = today.format("YYYY-MM-DD");
    setAnchor(today);
    // The year view zooms in to the month; the week view stays a week
    if (mode !== "week") setMode("month");
    selectDate(iso);
    setFlashIso(iso);
  };
  /**
   * Single-key shortcuts, handled where keydown from any cell of the grid
   * bubbles up. They are scoped to the grid by where the handler sits: the
   * jump box, the legend and every other input live outside this element, so
   * typing there never reaches it. Anything inside a text field is skipped as
   * well, as a second guard.
   */
  const gridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const action = resolveGridShortcut(event.nativeEvent);
    if (!action) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;
    // Taken: keep it from Obsidian's own key handling too
    event.preventDefault();
    event.stopPropagation();
    const cell = target.closest<HTMLElement>("[data-iso], [data-month]");
    const focusedIso = cell?.dataset.iso ?? (cell?.dataset.month ? `${cell.dataset.month}-01` : selectedIso);
    const focused = moment(focusedIso, "YYYY-MM-DD");
    // Keep the keyboard on the grid after the cell it was on is replaced
    const keepFocus = (iso: string): void => {
      keyboardMove.current = true;
      setFocusIso(iso);
    };
    switch (action) {
      case "today":
        keepFocus(todayIso);
        goToToday();
        break;
      case "add":
        onAddEvent(focused);
        break;
      case "week":
      case "month":
      case "year":
        keepFocus(focusedIso);
        // From a month heading in the year view, the view opens on that month
        if (mode === "year" && cell?.dataset.month) setAnchor(focused.clone());
        setMode(action);
        break;
      case "prev":
      case "next": {
        const direction = action === "next" ? 1 : -1;
        if (mode === "year") moveFocus(focused.clone().startOf("month").add(direction, "year"), "year");
        else if (mode === "week") moveFocus(focused.clone().add(direction, "week"), "week");
        else moveFocus(focused.clone().add(direction, "month"));
        break;
      }
      case "jump":
        setJumpOpen(true);
        break;
      case "legend":
        setLegendOpen(true);
        break;
    }
  };

  // Paged away from today: the Today button stands out until the grid is back
  const awayFromToday =
    mode === "week"
      ? weekFirstIso !== gridStartIso(todayIso, firstDow)
      : !anchor.isSame(today, mode === "month" ? "month" : "year");

  const gridClass = classNames("otc-grid", {
    "is-slide-next": slide === "next",
    "is-slide-prev": slide === "prev",
    "is-zoom": slide === "zoom",
    "is-flip": slide !== null && slideTick % 2 === 1,
  });

  const modeButtons: Array<[string, string, () => void, boolean]> = [
    ["week", t("calendar.modeWeek"), () => setMode("week"), mode === "week"],
    ["month", t("calendar.modeMonth"), () => setMode("month"), mode === "month"],
    ["year", t("calendar.modeYear"), () => setMode("year"), mode === "year"],
  ];

  /**
   * Every toolbar action in one table, so the bar and the "more" menu build
   * from the same definitions and cannot drift apart.
   */
  const buttonSpecs: Record<
    keyof ToolbarSetting,
    { icon: string; label: string; className?: string; active?: boolean; onClick: () => void }
  > = {
    settings: {
      icon: "settings",
      label: t("calendar.settings"),
      className: "otc-settings-open",
      onClick: onOpenSettings,
    },
    addEvent: {
      icon: "calendar-plus",
      label: t("command.quickAddEvent"),
      // Today rather than the month being browsed: the button is a shortcut
      // for "put this somewhere", and the dialog's date fields are right there
      // for anything else. Right-clicking a cell adds one on a specific day.
      onClick: () => onAddEvent(moment()),
    },
    eventList: {
      icon: "list-checks",
      label: t("command.showEventList"),
      className: "otc-list-button",
      active: view.listOpen,
      onClick: onShowEventList,
    },
    jump: {
      icon: "calendar-search",
      label: t("jump.title"),
      className: "otc-jump-button",
      onClick: () => setJumpOpen((open) => !open),
    },
    legend: {
      icon: "help-circle",
      label: t("legend.title"),
      className: "otc-legend-button",
      onClick: () => setLegendOpen((open) => !open),
    },
    // The icon shows what the click switches to, not what is on now: a sun
    // while dark reads as "go light", which is the question the user is
    // answering when they reach for it.
    theme: {
      icon: isDark ? "sun" : "moon",
      label: t("calendar.toggleColorScheme"),
      onClick: onToggleColorScheme,
    },
  };
  const BUTTON_ORDER: Array<keyof ToolbarSetting> = ["addEvent", "eventList", "jump", "legend", "theme", "settings"];
  const placementOf = (button: keyof ToolbarSetting) => toolbarPlacement(toolbar?.[button], button);
  const barButtons = BUTTON_ORDER.filter((button) => placementOf(button) === "bar");
  const menuButtons = BUTTON_ORDER.filter((button) => placementOf(button) === "menu");

  /**
   * The category filter: a checked item per category (and one for entries with
   * none), plus "Show all". It only changes what is drawn; the setting is
   * saved so the choice survives a restart.
   */
  const openFilterMenu = (target: HTMLElement): void => {
    const menu = new Menu();
    const change = (next: string[]): void => {
      patchSettings({ hiddenCategories: next });
      onSaveSettings();
    };
    [
      ...categories.map((c) => ({ key: c.id, label: c.name })),
      { key: UNCATEGORIZED, label: t("calendar.filterUncategorized") },
    ].forEach(({ key, label }) => {
      menu.addItem((item) =>
        item
          .setTitle(label)
          .setChecked(!hiddenCategories.includes(key))
          .onClick(() => change(toggleHidden(hiddenCategories, key)))
      );
    });
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(t("calendar.filterShowAll"))
        .setIcon("eye")
        .setDisabled(hiddenCategories.length === 0)
        .onClick(() => change([]))
    );
    const box = target.getBoundingClientRect();
    menu.showAtPosition({ x: box.right, y: box.bottom }, target.ownerDocument);
  };

  /** Obsidian's own menu: arrow keys, Enter and Escape come with it. */
  const openMoreMenu = (target: HTMLElement): void => {
    const menu = new Menu();
    menuButtons.forEach((button) => {
      // Settings sits apart from the actions above it
      if (button === "settings" && menuButtons.length > 1) menu.addSeparator();
      const spec = buttonSpecs[button];
      menu.addItem((item) => {
        item.setTitle(spec.label).setIcon(spec.icon).onClick(spec.onClick);
        if (button === "eventList") item.setChecked(!!spec.active);
      });
    });
    const box = target.getBoundingClientRect();
    menu.showAtPosition({ x: box.right, y: box.bottom }, target.ownerDocument);
  };

  return (
    <div
      ref={rootRef}
      className={classNames("otc-calendar", uiStyleClasses(uiStyle, reduceTransparency), DOT_SIZE_CLASS[dotSize], {
        "otc-compact": layout === LayoutMode.Small,
        // The layout tier, for the stylesheet and for anything that renders
        // differently when there is room (see util/layoutTier.ts)
        [`is-tier-${tier}`]: true,
      })}
    >
      <div className="otc-toolbar">
        {/* Apple Calendar style: the heading on the left, the controls on
            the right. In a narrow panel the controls move to a second row
            rather than being cut off (styles.css, .otc-toolbar). */}
        <div className="otc-nav-title">
          <div className="otc-title-row">
            {titleParts.map(([type, label]) => {
              // The header pieces go through the same enablement check as the
              // cells, so a disabled granularity behaves identically here
              const { disabled, ...handlers } = cellHandlers(
                type === NoteType.WEEKLY ? weekMonday : anchor,
                type
              );
              return (
                <span
                  key={type}
                  className={classNames("otc-title-item", {
                    "is-disabled": disabled,
                    "has-note": noteExists(type === NoteType.WEEKLY ? weekMonday : anchor, type, notes[type]),
                    // The open note is this year's, month's or quarter's
                    "is-active-note":
                      activeNote.type === type &&
                      !!activeNote.iso &&
                      anchor.isSame(
                        activeNote.iso,
                        type === NoteType.YEARLY
                          ? "year"
                          : type === NoteType.QUARTERLY
                            ? "quarter"
                            : type === NoteType.WEEKLY
                              ? "week"
                              : "month"
                      ),
                  })}
                  {...handlers}
                >
                  {label}
                </span>
              );
            })}
          </div>
          <div className="otc-title-lunar">
            {mode === "week" ? t("calendar.weekTitle", { week: weekMonday.week() }) : formatLabel(anchor)}
          </div>
        </div>
        <div className="otc-toolbar-right">
          {(barButtons.length > 0 || menuButtons.length > 0 || categories.length > 0) && (
            <div className="otc-toolbar-actions">
              {categories.length > 0 && (
                <button
                  type="button"
                  className={classNames("otc-settings-button", "otc-filter-button", {
                    "is-active": hiddenCategories.length > 0,
                  })}
                  aria-label={t("calendar.filterCategories")}
                  aria-haspopup="menu"
                  aria-pressed={hiddenCategories.length > 0}
                  ref={(el) => {
                    if (!el) return;
                    setIcon(el, "filter");
                    setTooltip(el, t("calendar.filterCategories"));
                  }}
                  onClick={(event) => openFilterMenu(event.currentTarget)}
                />
              )}
              {barButtons.map((button) => {
                const spec = buttonSpecs[button];
                return (
                  <IconButton
                    key={button}
                    icon={spec.icon}
                    label={spec.label}
                    className={classNames("otc-settings-button", spec.className, {
                      "is-active": spec.active,
                    })}
                    onClick={spec.onClick}
                  />
                );
              })}
              {menuButtons.length > 0 && (
                <button
                  type="button"
                  className="otc-settings-button otc-more-button"
                  aria-label={t("calendar.moreActions")}
                  aria-haspopup="menu"
                  ref={(el) => {
                    if (!el) return;
                    setIcon(el, "more-horizontal");
                    setTooltip(el, t("calendar.moreActions"));
                  }}
                  onClick={(event) => openMoreMenu(event.currentTarget)}
                />
              )}
            </div>
          )}
          {/* Previous, Today, next: one group, so the arrows never drift apart
              from the button they flank */}
          <div className="otc-nav-group" role="group">
            <IconButton
              icon="chevron-left"
              label={t(PREV_KEY[mode])}
              className="otc-nav-button"
              onClick={() => shift(-1, mode)}
            />
            <button
              type="button"
              className={classNames("otc-today-button", { "is-away": awayFromToday })}
              aria-label={t("calendar.todayHint")}
              ref={(el) => {
                if (el) setTooltip(el, t("calendar.todayHint"));
              }}
              onClick={goToToday}
            >
              {t("calendar.modeToday")}
            </button>
            <IconButton
              icon="chevron-right"
              label={t(NEXT_KEY[mode])}
              className="otc-nav-button"
              onClick={() => shift(1, mode)}
            />
          </div>
          <div className="otc-modes" role="group">
            {modeButtons.map(([key, label, onPick, active]) => (
              <button
                key={key}
                type="button"
                className={classNames("otc-mode-button", { "is-active": active })}
                aria-pressed={active}
                onClick={onPick}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {legendOpen && <Legend onClose={closeLegend} />}

      {jumpOpen && (
        <JumpToDate
          anchor={anchor}
          daily={notes[NoteType.DAILY]}
          monthly={notes[NoteType.MONTHLY]}
          onPick={(month, day) => {
            setAnchor(month);
            setMode("month");
            setFlashIso(day);
            setJumpOpen(false);
          }}
          onClose={closeJump}
        />
      )}

      <div
        ref={bodyRef}
        onKeyDown={gridKeyDown}
        className={classNames("otc-body", {
          "no-week-column": mode === "week" || (mode === "month" && !showWeekColumn),
        })}
      >
        {mode === "week" ? null : mode === "month" ? (
          showWeekColumn && (
            <div className="otc-side">
              <div className="otc-side-head">{t("calendar.weekColumnHeader")}</div>
              {weekColumn}
            </div>
          )
        ) : (
          <div className="otc-side otc-side-quarters">{quarterColumn}</div>
        )}
        {mode === "week" ? (
          <WeekView
            className={gridClass}
            days={weekDays}
            todayIso={todayIso}
            selectedIso={selectedIso}
            rovingIso={rovingWeekIso}
            flashIso={flashIso}
            overrides={holidayOverrides}
            eventsByDay={eventsByDay}
            externalByDay={externalByDay}
            taskStats={taskProgress ? taskStats : undefined}
            hasNote={(date) => !!noteExists(date, NoteType.DAILY, notes[NoteType.DAILY])}
            handlers={(date) => {
              const { disabled: _disabled, ...handlers } = cellHandlers(date, NoteType.DAILY);
              return handlers;
            }}
            rowKey={weekKey}
            onOpenEvent={onOpenEvent}
            onOpenExternal={onOpenExternal}
            labelPrefix={labelPrefix}
          />
        ) : mode === "month" ? (
          <div className={gridClass}>
            <div className="otc-weekdays">
              {weekdayNames.map((name) => (
                <div key={name} className="otc-weekday">
                  {name}
                </div>
              ))}
            </div>
            <div className="otc-days">{gridDays.map(renderDay)}</div>
          </div>
        ) : (
          <div className={classNames(gridClass, "otc-grid-months")}>
            {monthsOfYear.map(renderMonth)}
          </div>
        )}
      </div>

      <HolidayStats
        mode={mode === "week" ? "month" : mode}
        anchor={anchor}
        overrides={holidayOverrides}
        onSaveSettings={onSaveSettings}
      />
    </div>
  );
};

export default Calendar;
