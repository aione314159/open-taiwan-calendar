import React from "react";
import classNames from "classnames";
import type { Moment } from "src/util/moment";
import type { CalendarEvent } from "../event/types";
import type { ExternalEvent } from "../sync/external";
import { NO_ITEMS } from "../event/dayIndex";
import { formatEventTime, formatRowTime } from "../event/eventTime";
import type { RocHolidayEntry } from "../holiday/types";
import { t } from "../i18n";
import { formatUi } from "../util/uiMoment";
import { formatDate } from "../note/format";
import type { TaskCount } from "../note/taskStats";

export interface WeekViewProps {
  /** The seven days shown, first column first. */
  days: readonly Moment[];
  todayIso: string;
  selectedIso: string;
  /** The one row heading that holds the view's tab stop. */
  rovingIso: string;
  flashIso: string | null;
  overrides: Record<number, RocHolidayEntry[]>;
  eventsByDay: Map<string, CalendarEvent[]>;
  /** The read-only events of external calendars, by day. */
  externalByDay: Map<string, ExternalEvent[]>;
  /** Open and done to-do counts per day, when the setting shows them. */
  taskStats: Record<string, TaskCount> | undefined;
  /** Whether a daily note exists for the day. */
  hasNote: (date: Moment) => boolean;
  /** The same handlers a month cell gets: click, context menu, hover, Enter. */
  handlers: (date: Moment) => React.HTMLAttributes<HTMLDivElement>;
  /** Up / Down / PageUp / PageDown on a heading; returns whether it took the key. */
  rowKey: (event: React.KeyboardEvent, date: Moment) => boolean;
  /** What clicking an entry does: the same as clicking it in the day panel. */
  onOpenEvent: (event: CalendarEvent, anchor: HTMLElement) => void;
  /** Clicking an external event shows its read-only card. */
  onOpenExternal: (event: ExternalEvent, anchor: HTMLElement) => void;
  className: string;
  /** Unique per calendar, for the headings' accessible names. */
  labelPrefix: string;
}

/**
 * The week view: seven rows, one per day. The left of a row is the day's
 * heading (weekday, date, lunar label or festival) and behaves like a cell of
 * the month grid; the right lists the day's entries, each one a button that
 * opens the entry the way the day panel does.
 */
const WeekView: React.FC<WeekViewProps> = ({
  days,
  todayIso,
  selectedIso,
  rovingIso,
  flashIso,
  overrides,
  eventsByDay,
  externalByDay,
  taskStats,
  hasNote,
  handlers,
  rowKey,
  onOpenEvent,
  onOpenExternal,
  className,
  labelPrefix,
}) => (
  <div className={classNames(className, "otc-week")}>
    {days.map((date) => {
      const iso = date.format("YYYY-MM-DD");
      const { dateStr, isWork, isHoliday } = formatDate(date, overrides);
      const entries = eventsByDay.get(iso) ?? NO_ITEMS;
      const external = externalByDay.get(iso) ?? NO_ITEMS;
      const open = taskStats?.[iso]?.open ?? 0;
      const dayHandlers = handlers(date);
      const dateLabel = formatUi(date, t("tooltip.dateFormat"));
      return (
        <div
          key={iso}
          className={classNames("otc-week-row", {
            "is-today": iso === todayIso,
            "is-holiday": isHoliday && !isWork,
            "is-workday": isWork,
            "is-weekend": !isWork && (date.day() === 0 || date.day() === 6),
            "is-selected": iso === selectedIso,
            "is-flash": iso === flashIso,
            "is-empty": entries.length === 0 && external.length === 0 && open === 0,
          })}
        >
          <div
            {...dayHandlers}
            className="otc-week-head"
            data-iso={iso}
            aria-pressed={iso === selectedIso}
            aria-label={`${dateLabel} ${dateStr}`}
            tabIndex={iso === rovingIso ? 0 : -1}
            onKeyDown={(event) => {
              if (!rowKey(event, date)) dayHandlers.onKeyDown?.(event);
            }}
            id={`${labelPrefix}-${iso}`}
          >
            <span className="otc-week-weekday">{formatUi(date, "ddd")}</span>
            <span className="otc-week-date">{date.date()}</span>
            <span className="otc-week-lunar">{dateStr}</span>
            {hasNote(date) && <span className="otc-week-note-dot" aria-hidden="true" />}
          </div>
          <div className="otc-week-items">
            {entries.length === 0 && external.length === 0 && open === 0 && (
              <span className="otc-week-none">{t("week.noEntries")}</span>
            )}
            {entries.map((event) => (
              <button
                key={`${event.id}@${event.start}`}
                type="button"
                className={classNames("otc-week-item", {
                  "is-event": event.reminder === null,
                  "is-done": event.done,
                  "is-continued": event.start < iso,
                })}
                aria-label={t("week.itemLabel", { title: event.title, date: dateLabel })}
                onClick={(click) => onOpenEvent(event, click.currentTarget)}
              >
                <span
                  className="otc-week-item-dot"
                  style={{ "--otc-event-color": event.color } as React.CSSProperties}
                />
                <span className="otc-week-item-title">{event.title}</span>
                {(event.startTime || event.reminder) && (
                  <span className="otc-week-item-time">{formatRowTime(event)}</span>
                )}
              </button>
            ))}
            {external.map((event) => (
              <button
                key={`${event.sourceId}|${event.uid}@${event.start}`}
                type="button"
                className={classNames("otc-week-item", "is-external", { "is-continued": event.start < iso })}
                aria-label={t("external.itemLabel", { title: event.title, source: event.sourceName })}
                onClick={(click) => onOpenExternal(event, click.currentTarget)}
              >
                <span
                  className="otc-week-item-dot is-external"
                  style={{ "--otc-event-color": event.color } as React.CSSProperties}
                />
                <span className="otc-week-item-title">{event.title}</span>
                <span className="otc-week-item-time">
                  {[event.start === iso ? formatEventTime(event) : "", event.sourceName].filter(Boolean).join(" · ")}
                </span>
              </button>
            ))}
            {open > 0 && <span className="otc-week-tasks">{t("week.openTasks", { count: open })}</span>}
          </div>
        </div>
      );
    })}
  </div>
);

export default WeekView;
