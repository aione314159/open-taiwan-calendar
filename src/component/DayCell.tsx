import React from "react";
import classNames from "classnames";
import { setTooltip } from "obsidian";
import { moment } from "src/util/moment";
import type { Moment } from "src/util/moment";
import { phaseOf } from "../event/phase";
import type { CalendarEvent } from "../event/types";
import type { InlineReminder } from "../event/inlineReminders";
import type { ExternalEvent } from "../sync/external";
import { formatDate, buildLunarFields } from "../note/format";
import type { TaskCount } from "../note/taskStats";
import { HOLIDAY_SHORT_NAME_KEYS } from "../holiday/shortNames";
import { getRocFestivalLabel } from "../holiday/rocHoliday";
import type { RocHolidayEntry } from "../holiday/types";
import { t } from "../i18n";
import { formatUi } from "../util/uiMoment";
import CellLabel from "./CellLabel";
import { chipPlan } from "./chipPlan";
import EventBars, { entryTooltipLines } from "./EventBars";
import {
  clearDropRange,
  dragRootOf,
  dragSourceProps,
  endEventDrag,
  EVENT_DRAG_TYPE,
  isEventDrag,
  showDropRange,
} from "./eventDrag";

/**
 * The day's tooltip: date and weekday, the full lunar date, solar term,
 * festival, day off or make-up workday, then the entry lines. Sections with
 * nothing to say are left out.
 */
const dayTooltip = (
  date: Moment,
  overrides: Record<number, RocHolidayEntry[]> | undefined,
  isDayOff: boolean,
  isWorkday: boolean,
  entries: string[]
): string => {
  const { chineseYear, chineseMonth, chineseDay, solarTerm } = buildLunarFields(date.toDate());
  const festival = getRocFestivalLabel(date.toDate(), overrides);
  return [
    formatUi(date, t("tooltip.dateFormat")),
    t("tooltip.lunar", { lunar: `${chineseYear}${chineseMonth}${chineseDay}` }),
    solarTerm ? t("tooltip.solarTerm", { term: solarTerm }) : "",
    festival ?? "",
    isDayOff ? t("tooltip.dayOff") : isWorkday ? t("tooltip.workday") : "",
    ...entries,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
};

/**
 * What a cell needs from the calendar when something happens to it.
 *
 * Handed over as a ref to the latest version rather than as props: the cell is
 * memoised on plain values, and a function prop is a new object on every
 * render of the calendar, which would defeat that. Everything here is only
 * called from an event handler, so reading it through the ref is always current.
 */
export interface DayCellActions {
  /** The note handlers for a day: click, hover preview and the like. */
  handlers: (date: Moment) => React.HTMLAttributes<HTMLDivElement>;
  /** Arrow keys and friends. Returns whether the key was handled. */
  dayKey: (event: React.KeyboardEvent, date: Moment) => boolean;
  contextMenu: (event: React.MouseEvent, date: Moment, disabled: boolean) => void;
  /** A title chip was clicked: show that entry's info card beside it. */
  openEvent: (event: CalendarEvent, anchor: HTMLElement) => void;
  /** A chip of an external (read-only) event was clicked: show its card. */
  openExternal: (event: ExternalEvent, anchor: HTMLElement) => void;
  /** An entry row was dropped on a day: move it there. */
  moveEvent: (id: string, iso: string) => void;
  /** The "N more" chip was clicked: select the day, which the day panel follows. */
  selectDay: (iso: string) => void;
}

export interface DayCellProps {
  iso: string;
  /** `YYYY-MM-DD` of today, for the "all entries are over" fade. */
  todayIso: string;
  isToday: boolean;
  isOutside: boolean;
  /** Drawn faded: a day before today with the setting on. */
  isFaded: boolean;
  isFlash: boolean;
  /** The day the day panel shows, when it is in the month on screen. */
  isSelected: boolean;
  isActiveNote: boolean;
  /** The one cell holding the grid's tab stop. */
  isRoving: boolean;
  hasNote: boolean;
  /** The granularity is switched off in Periodic Notes. */
  disabled: boolean;
  disabledHint: string | undefined;
  hoverPreview: boolean;
  /** The weekdays (0 = Sunday) a grid row starts and ends on. */
  firstDow: number;
  lastDow: number;
  /** Clicks only select, so a double-click is what opens the note. */
  doubleClickOpens: boolean;
  events: readonly CalendarEvent[];
  /** Read-only events of external calendars on this day. */
  external: readonly ExternalEvent[];
  inline: readonly InlineReminder[];
  tasks: TaskCount | undefined;
  ignoredDuplicates: string[];
  overrides: Record<number, RocHolidayEntry[]>;
  labelId: string;
  actions: React.MutableRefObject<DayCellActions>;
  /** The wide tiers: entries are listed as title chips instead of dots. */
  chips: boolean;
  /** How many chip rows the cell has room for (measured from its height). */
  chipRows: number;
  /** The plugin's language: the cell is memoised, and its texts change with it. */
  locale: string;
}

const sameEvent = (a: CalendarEvent, b: CalendarEvent): boolean =>
  a === b ||
  (a.id === b.id &&
    a.title === b.title &&
    a.start === b.start &&
    a.end === b.end &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime &&
    a.color === b.color &&
    a.done === b.done &&
    JSON.stringify(a.repeat) === JSON.stringify(b.repeat) &&
    JSON.stringify(a.reminder) === JSON.stringify(b.reminder));

const sameExternal = (a: ExternalEvent, b: ExternalEvent): boolean =>
  a === b ||
  (a.sourceId === b.sourceId &&
    a.uid === b.uid &&
    a.title === b.title &&
    a.start === b.start &&
    a.end === b.end &&
    a.startTime === b.startTime &&
    a.color === b.color &&
    a.sourceName === b.sourceName);

const sameInline = (a: InlineReminder, b: InlineReminder): boolean =>
  a === b ||
  (a.date === b.date &&
    a.time === b.time &&
    a.text === b.text &&
    a.path === b.path &&
    a.line === b.line);

const sameList = <T,>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean): boolean =>
  a === b || (a.length === b.length && a.every((item, index) => same(item, b[index])));

/**
 * Props compared by value. Entries are compared field by field because the
 * store hands out fresh objects on every reload of the notes: comparing by
 * identity would repaint every cell whenever any entry changed.
 */
const propsEqual = (prev: DayCellProps, next: DayCellProps): boolean => {
  for (const key of Object.keys(next) as Array<keyof DayCellProps>) {
    if (key === "events" || key === "external" || key === "inline" || key === "tasks") continue;
    if (prev[key] !== next[key]) return false;
  }
  return (
    sameList(prev.events, next.events, sameEvent) &&
    sameList(prev.external, next.external, sameExternal) &&
    sameList(prev.inline, next.inline, sameInline) &&
    prev.tasks?.open === next.tasks?.open &&
    prev.tasks?.done === next.tasks?.done
  );
};

/**
 * One day of the month grid.
 *
 * Memoised so that a change to one entry repaints only the cells it covers,
 * instead of all 42. The tooltip is built when the pointer arrives, not on
 * every paint: nobody hovers 42 cells at once, and building it meant a lunar
 * lookup and a string join per cell per render.
 */
const DayCell: React.FC<DayCellProps> = ({
  iso,
  todayIso,
  isToday,
  isOutside,
  isFaded,
  isFlash,
  isSelected,
  isActiveNote,
  isRoving,
  hasNote,
  disabled,
  disabledHint,
  hoverPreview,
  firstDow,
  lastDow,
  doubleClickOpens,
  events,
  external,
  inline,
  tasks,
  ignoredDuplicates,
  overrides,
  labelId,
  actions,
  chips,
  chipRows,
}) => {
  const date = moment(iso, "YYYY-MM-DD");
  const plan = chipPlan(events.length, external.length, chipRows);
  const { dateStr, holidayName, isWork, isHoliday } = formatDate(date, overrides);
  // A built-in holiday shows its short name so it is not cut off; any other
  // label (a custom holiday, a solar term, a lunar day) goes through the
  // usual truncation
  const shortKey = holidayName ? HOLIDAY_SHORT_NAME_KEYS[holidayName] : undefined;
  // A multi-day entry joins this cell to its neighbours in the same week
  // row: the first weekday starts a row and the last ends it, so the band breaks there
  const multiDay = events.filter((e) => e.start !== e.end);
  // Every entry on the day is over (or handled): drawn quietly, so the
  // frames that still matter stand out
  const eventsPast = events.length > 0 && events.every((e) => phaseOf(e, todayIso) === "past");
  const spanLeft = date.day() !== firstDow && multiDay.some((e) => e.start < iso);
  const spanRight = date.day() !== lastDow && multiDay.some((e) => e.end > iso);
  // The accessible name lives in a hidden span: aria-label would also be
  // shown by Obsidian as a tooltip, and the tooltip has its own content
  const a11yName = [
    formatUi(date, t("tooltip.dateFormat")),
    dateStr,
    isToday ? t("a11y.today") : "",
    isSelected ? t("a11y.selected") : "",
    isHoliday && !isWork ? t("tooltip.dayOff") : "",
    isWork ? t("tooltip.workday") : "",
    hasNote ? t("a11y.hasNote") : "",
    events.length > 0 ? t("a11y.entries", { count: events.length }) : "",
    external.length > 0 ? t("a11y.externalEntries", { count: external.length }) : "",
    disabled ? t("a11y.disabled") : "",
  ]
    .filter(Boolean)
    .join(t("event.offsetSeparator"));
  // A day is never both a holiday and a make-up workday, so at most two of
  // these are ever present at once
  const badges: Array<[string, string]> = [
    ...(isHoliday && !isWork ? [["holiday", t("calendar.badgeHoliday")] as [string, string]] : []),
    ...(isWork ? [["workday", t("calendar.badgeWorkday")] as [string, string]] : []),
  ];

  /**
   * Everything about the day in one tooltip on the cell, where the pointer
   * actually is. With note preview on and a note to show, the preview is what
   * hovering means, so the tooltip steps aside rather than covering it.
   */
  const showTooltip = (el: HTMLElement): void => {
    const text =
      hoverPreview && hasNote
        ? ""
        : dayTooltip(date, overrides, isHoliday && !isWork, isWork, [
            ...entryTooltipLines([...events], [...inline], ignoredDuplicates, tasks),
            ...external.map((e) => `🔒 ${e.title} (${e.sourceName})`),
          ]);
    setTooltip(el, text, { placement: "top" });
  };

  return (
    <div
      className={classNames("otc-cell", "otc-day", {
        "is-today": isToday,
        "is-holiday": isHoliday && !isWork,
        "is-workday": isWork,
        "is-weekend": !isWork && (date.day() === 0 || date.day() === 6),
        "is-outside": isOutside,
        // Fading is purely cosmetic; a past day's note stays openable
        "is-past": isFaded,
        "is-disabled": disabled,
        "has-note": hasNote,
        "has-event": events.length > 0,
        "has-external": external.length > 0,
        "events-past": eventsPast,
        "span-left": spanLeft,
        "span-right": spanRight,
        "is-flash": isFlash,
        "is-selected": isSelected,
        // The daily note open in the editor
        "is-active-note": isActiveNote,
      })}
      role="button"
      aria-disabled={disabled || undefined}
      aria-pressed={isSelected}
      title={disabled ? disabledHint : undefined}
      aria-labelledby={labelId}
      data-iso={iso}
      tabIndex={isRoving ? 0 : -1}
      onClick={disabled ? undefined : (event) => actions.current.handlers(date).onClick?.(event)}
      onDoubleClick={
        doubleClickOpens && !disabled
          ? (event) => actions.current.handlers(date).onDoubleClick?.(event)
          : undefined
      }
      onMouseOver={
        // Left off entirely rather than attached and made to return early: the
        // popup belongs to Obsidian and is triggered by the event this handler
        // fires, so not firing it is the only way to be sure none appears
        hoverPreview && !disabled
          ? (event) => actions.current.handlers(date).onMouseOver?.(event)
          : undefined
      }
      onPointerEnter={(event) => showTooltip(event.currentTarget)}
      onKeyDown={(event) => {
        if (!actions.current.dayKey(event, date)) actions.current.handlers(date).onKeyDown?.(event);
      }}
      // Only this plugin's own entry drags are accepted; text, files and other
      // plugins' drags are neither claimed nor hinted, so they behave as before
      onDragOver={(event) => {
        if (!isEventDrag(event.dataTransfer.types)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        showDropRange(dragRootOf(event.currentTarget), iso);
      }}
      onDragLeave={(event) => {
        if (!isEventDrag(event.dataTransfer.types)) return;
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          clearDropRange(dragRootOf(event.currentTarget));
        }
      }}
      onDrop={(event) => {
        if (!isEventDrag(event.dataTransfer.types)) return;
        event.preventDefault();
        const id = event.dataTransfer.getData(EVENT_DRAG_TYPE);
        clearDropRange(dragRootOf(event.currentTarget));
        endEventDrag();
        if (id) actions.current.moveEvent(id, iso);
      }}
      onContextMenu={(event) => actions.current.contextMenu(event, date, disabled)}
    >
      <span id={labelId} className="otc-sr-only">
        {a11yName}
      </span>
      <span className="otc-day-number" aria-hidden="true">{date.date()}</span>
      <CellLabel className="otc-lunar" text={shortKey ? t(shortKey) : dateStr} fits={!!shortKey} />
      {/* One row rather than three absolutely positioned spans: each badge
          used to be pinned to the same corner, so a day that is both today
          and a public holiday drew one on top of the other. */}
      {badges.length > 0 && (
        <div className="otc-badges">
          {badges.map(([key, label]) => (
            <span key={key} className={classNames("otc-badge", `is-${key}`)}>
              {label}
            </span>
          ))}
        </div>
      )}
      {chips && (
        <div className="otc-chips">
          {chipRows > 0 &&
            events.slice(0, plan.own).map((event) => (
              <button
                key={`${event.id}@${event.start}`}
                type="button"
                tabIndex={-1}
                className={classNames("otc-chip", {
                  "is-event": event.reminder === null,
                  "is-done": event.done,
                  "is-continued": event.start < iso,
                })}
                {...dragSourceProps(event)}
                style={{ "--otc-event-color": event.color } as React.CSSProperties}
                aria-label={t("chip.label", { title: event.title, date: formatUi(date, t("tooltip.dateFormat")) })}
                // Opening an entry is not clicking the day: nothing here may
                // reach the cell, which would open or create its note
                onClick={(click) => {
                  click.stopPropagation();
                  actions.current.openEvent(event, click.currentTarget);
                }}
                onDoubleClick={(click) => click.stopPropagation()}
                onKeyDown={(key) => key.stopPropagation()}
              >
                <span className="otc-chip-mark" aria-hidden="true" />
                <span className="otc-chip-title">{event.title}</span>
              </button>
            ))}
          {chipRows > 0 &&
            external.slice(0, plan.external).map((event) => (
              <button
                key={`${event.sourceId}|${event.uid}@${event.start}`}
                type="button"
                tabIndex={-1}
                className={classNames("otc-chip", "is-external", { "is-continued": event.start < iso })}
                style={{ "--otc-event-color": event.color } as React.CSSProperties}
                aria-label={t("external.chipLabel", {
                  title: event.title,
                  source: event.sourceName,
                  date: formatUi(date, t("tooltip.dateFormat")),
                })}
                // Read-only: not draggable, and the click only opens its card
                onClick={(click) => {
                  click.stopPropagation();
                  actions.current.openExternal(event, click.currentTarget);
                }}
                onDoubleClick={(click) => click.stopPropagation()}
                onKeyDown={(key) => key.stopPropagation()}
              >
                <span className="otc-chip-mark" aria-hidden="true" />
                <span className="otc-chip-title">{event.title}</span>
              </button>
            ))}
          {chipRows > 0 && plan.hidden > 0 && (
            <button
              type="button"
              tabIndex={-1}
              className="otc-chip-more"
              onClick={(click) => {
                click.stopPropagation();
                actions.current.selectDay(iso);
              }}
              onDoubleClick={(click) => click.stopPropagation()}
              onKeyDown={(key) => key.stopPropagation()}
            >
              {t("chip.more", { count: plan.hidden })}
            </button>
          )}
        </div>
      )}
      {/* The marks that are not entries (the note dot, the inline-reminder
          diamond) stay in the cell's corner in every tier. Where no chip row
          fits, the entries fall back to dots. */}
      <EventBars
        events={chips && chipRows > 0 ? [] : [...events]}
        external={chips && chipRows > 0 ? [] : external}
        hasNote={hasNote}
        inline={[...inline]}
        tasks={tasks}
      />
    </div>
  );
};

export default React.memo(DayCell, propsEqual);
