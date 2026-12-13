import React from "react";
import classNames from "classnames";
import { shortDate } from "../event/dateMath";
import { formatEventTime } from "../event/eventTime";
import type { InlineReminder } from "../event/inlineReminders";
import { findDuplicates } from "../event/duplicates";
import type { TaskCount } from "../note/taskStats";
import type { CalendarEvent } from "../event/types";
import type { ExternalEvent } from "../sync/external";
import { t } from "../i18n";

/**
 * How many event dots fit in a date cell beside the note dot.
 *
 * A day cell is 42px square and already carries the date, the lunar label and
 * sometimes a badge. Four 4px dots and a note dot, with gaps, is what the
 * bottom edge holds without the row reaching the cell's sides.
 *
 * Beyond that the last slot becomes a muted "there is more" dot. Dropping the
 * extras with no sign of it would be the calendar quietly lying about the day.
 */
const MAX_DOTS = 4;

/**
 * The marks a day cell draws for the events covering it.
 *
 * Every entry is a dot, single-day and multi-day alike, laid out in one row
 * beside the "this day has a note" dot. An earlier version drew a multi-day
 * event as a continuous band across the row, because a band is the one shape
 * that can show an entry carrying on into the next cell — but two dots
 * positioned independently overlapped, and a band beneath the lunar line read
 * as a stray underline. One row that owns every mark is what keeps them in
 * order and apart, and it is where any future status dot belongs too.
 *
 * The cost is real and worth naming: nine days of one trip are nine identical
 * dots with nothing to say they are the same entry. The tooltip carries the
 * date range, and the settings list and the daily-note block both spell it out.
 *
 * The colour arrives as a CSS custom property rather than as a `background`.
 * The value has already been forced to `#rrggbb` by sanitizeEvents, and keeping
 * it a property means styles.css stays in charge of how a dot is drawn — size,
 * radius, opacity — while this component only says which hue.
 *
 * The titles live in the day cell's tooltip (see entryTooltipLines), not on
 * this row: the row is pointer-events: none so clicks reach the cell, which
 * also means a tooltip here could never be hovered. Obsidian's native
 * `setTooltip` is used rather
 * than `title` for the same reason CellLabel gives: the native one follows the
 * theme, and `title` is an operating-system box that is slow and does not.
 */
/**
 * The entry lines of a day's tooltip: to-do progress, each entry (with its
 * range, a bell for reminders and a warning when it duplicates an inline
 * reminder), then the inline reminders. The cell owns the tooltip; this only
 * says what goes in it.
 */
export const entryTooltipLines = (
  events: CalendarEvent[],
  inline: InlineReminder[] = [],
  ignoredDuplicates: string[] = [],
  tasks?: TaskCount
): string[] => [
  ...(tasks ? [t("calendar.taskProgress", { open: tasks.open, total: tasks.open + tasks.done })] : []),
  ...events.map((event) => {
    const range =
      event.start === event.end
        ? ""
        : `（${t("event.dateRange", { start: shortDate(event.start), end: shortDate(event.end) })}）`;
    const clock = event.startTime ? `${formatEventTime(event)} ` : "";
    const line = `${event.reminder ? "🔔 " : "• "}${event.repeat ? "↻ " : ""}${clock}${event.title}${range}`;
    return findDuplicates(event, inline, ignoredDuplicates).length > 0
      ? t("duplicate.tooltipLine", { line })
      : line;
  }),
  ...inline.map((item) => t("inline.tooltipLine", { text: item.text, time: item.time ?? "" }).trim()),
];

const EventBars: React.FC<{
  events: CalendarEvent[];
  /**
   * Whether the day already has a periodic note.
   *
   * Drawn here rather than left to the `.otc-cell.has-note::after` pseudo
   * element that every other cell type uses, so that it shares this row instead
   * of being positioned into the middle of it.
   */
  hasNote: boolean;
  /** The Reminder plugin's inline marks on this day; drawn as diamonds. */
  inline?: InlineReminder[];
  /** The day's to-do counts, when progress is shown and the note has any. */
  tasks?: TaskCount;
  /** Events of external calendars: hollow rings, after the entries' own dots. */
  external?: readonly ExternalEvent[];
}> = ({ events, hasNote, inline = [], tasks, external = [] }) => {
  if (events.length === 0 && inline.length === 0 && external.length === 0 && !hasNote) return null;

  const shown = events.slice(0, MAX_DOTS);
  const shownExternal = external.slice(0, Math.max(0, MAX_DOTS - shown.length));

  return (
    <div
      className={classNames("otc-event-marks", {
        "is-truncated": events.length + external.length > shown.length + shownExternal.length,
      })}
    >
      {/* The note dot leads, because it is about the day itself rather than
          about anything on it, and a fixed position keeps the row from
          reshuffling as events come and go */}
      {hasNote && (
        <span
          className={classNames("otc-event-dot", "is-note", {
            "has-open-tasks": !!tasks && tasks.open > 0,
            "is-all-done": !!tasks && tasks.open === 0,
          })}
        />
      )}
      {inline.length > 0 && <span className="otc-event-dot is-inline" />}
      {shown.map((event) => (
        <span
          key={`${event.id}@${event.start}`}
          className={classNames("otc-event-dot", {
            "is-done": event.done,
            // A plain event is a short bar, a reminder a round dot: the kind
            // reads from the shape even when both colours are the same
            "is-event": event.reminder === null,
          })}
          style={{ "--otc-event-color": event.color } as React.CSSProperties}
        />
      ))}
      {shownExternal.map((event) => (
        <span
          key={`${event.sourceId}|${event.uid}@${event.start}`}
          className="otc-event-dot is-external"
          style={{ "--otc-event-color": event.color } as React.CSSProperties}
        />
      ))}
    </div>
  );
};

export default EventBars;
