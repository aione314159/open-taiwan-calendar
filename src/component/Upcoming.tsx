import React, { useId, useState } from "react";
import classNames from "classnames";
import { diffDays, shortDate } from "../event/dateMath";
import { formatRowTime } from "../event/eventTime";
import { normalizeUpcomingLimit, normalizeUpcomingRange, selectUpcoming } from "../event/upcoming";
import { useDisplayEvents } from "../event/displayEvents";
import type { CalendarEvent } from "../event/types";
import type { ExternalEvent } from "../sync/external";
import { useExternalEvents } from "../sync/externalStore";
import { formatEventTime } from "../event/eventTime";
import { t } from "../i18n";
import { useEventSections } from "../note/sections";
import { patchSettings, useSetting } from "../state/settings";
import { useToday } from "./Calendar";
import TruncatedText from "./TruncatedText";
import SectionHeader from "./SectionHeader";
import Collapse from "./Collapse";
import { useCalendarView } from "../state/view";
import { moment } from "../util/moment";
import { formatUi } from "../util/uiMoment";
import { useLocale } from "../i18n/useLocale";
import { categoryOf } from "../event/categories";
import { dragSourceProps } from "./eventDrag";
import RepeatMark from "./RepeatMark";

/** How far a date is from today, for the group's date line. */
export const dateDistance = (date: string, today: string): string => {
  const days = diffDays(today, date);
  if (days === 0) return t("reminder.dueToday");
  if (days === 1) return t("upcoming.tomorrow");
  if (days === -1) return t("upcoming.yesterday");
  if (days < 0) return t("upcoming.daysAgo", { count: -days });
  return t("upcoming.inDays", { count: days });
};

/** How close a date is, for the distance chip's colour: the nearer, the louder. */
const nearness = (date: string, today: string): string => {
  const days = diffDays(today, date);
  if (days < 0) return "is-gone";
  if (days === 0) return "is-today";
  if (days <= 3) return "is-soon";
  if (days <= 7) return "is-week";
  return "is-later";
};

/** Entries grouped by a date key, the keys in the given order. */
const groupBy = (
  events: CalendarEvent[],
  keyOf: (event: CalendarEvent) => string,
  newestFirst: boolean
): Array<[string, CalendarEvent[]]> => {
  const groups = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const key = keyOf(event);
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  return [...groups.entries()].sort(([a], [b]) => (newestFirst ? b.localeCompare(a) : a.localeCompare(b)));
};

/** The note section an entry or to-do was written under, as a small chip. */
export const SectionTag: React.FC<{ section: string | null | undefined }> = ({ section }) =>
  section ? <TruncatedText className="otc-section-tag" text={section} /> : null;

/**
 * What is still ahead in the year the grid shows, below the sidebar grid, with
 * that year's finished entries folded under it.
 *
 * A month grid shows next month's entries only after paging to it; this lists
 * them by date without leaving the current month. The year follows the grid,
 * so paging to another year lists that year. Ongoing entries are listed under
 * today. Finished ones (handled, or over) fold into one line, so a reminder
 * that went by unnoticed can still be found and opened.
 */
const Upcoming: React.FC<{
  /** A row was clicked: show the entry's info card beside it. */
  onOpenEvent: (event: CalendarEvent, anchor: HTMLElement) => void;
  /** A row of an external calendar was clicked: show its read-only card. */
  onOpenExternal: (event: ExternalEvent, anchor: HTMLElement) => void;
  /** Opens the full list: what the "N more" line does. */
  onShowAll: () => void;
  onSaveSettings: () => void;
}> = ({ onOpenEvent, onOpenExternal, onShowAll, onSaveSettings }) => {
  useLocale();
  const instance = useId().replace(/:/g, "");
  const bodyId = `otc-upcoming-${instance}`;
  const pastId = `otc-upcoming-past-${instance}`;
  const events = useDisplayEvents();
  const externalAll = useExternalEvents();
  const sections = useEventSections((state) => state);
  const categories = useSetting((state) => state.categories);
  const show = useSetting((state) => state.appearance.upcoming);
  const collapsed = useSetting((state) => state.appearance.upcomingCollapsed);
  const range = normalizeUpcomingRange(useSetting((state) => state.appearance.upcomingRange));
  const limit = normalizeUpcomingLimit(useSetting((state) => state.appearance.upcomingLimit));
  const todayMoment = useToday();
  const [showPast, setShowPast] = useState(false);
  const { listOpen, anchor } = useCalendarView();
  // The open list panel above already shows these entries
  if (!show || listOpen) return null;

  const today = todayMoment.format("YYYY-MM-DD");
  // The year the grid shows, not today's: paging to 2027 lists 2027. The 7 and
  // 30 day windows start from today whatever the grid shows.
  const year = range === "year" ? Number(anchor.slice(0, 4)) : todayMoment.year();
  const isThisYear = year === todayMoment.year();
  const first = `${year}-01-01`;
  const selection = selectUpcoming(events, {
    today,
    gridYear: Number(anchor.slice(0, 4)),
    range,
    limit,
  });
  const past = selection.past;
  // External events listed under the same dates, in a group of their own below
  // the entries: the ones that are not over, inside the same window
  const windowEnd =
    range === "year" ? `${year}-12-31` : moment(today, "YYYY-MM-DD").add(range === "7d" ? 6 : 29, "day").format("YYYY-MM-DD");
  const externalAhead = externalAll
    .filter((e) => e.end >= today && e.end >= first && e.start <= windowEnd)
    .sort((a, b) => a.start.localeCompare(b.start) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
  // Under its start date, or under today once begun; never before the year's
  // first day, for an entry that began in the year before
  const aheadGroups = groupBy(
    selection.ahead,
    (event) => [event.start, today, first].reduce((a, b) => (a > b ? a : b)),
    false
  );
  // Most recent first: what just went by is the likeliest one to look for
  const pastGroups = groupBy(past, (event) => event.start, true);

  const toggle = () => {
    patchSettings({ appearance: { upcomingCollapsed: !collapsed } });
    onSaveSettings();
  };

  const renderGroup = ([date, entries]: [string, CalendarEvent[]], isPast: boolean) => (
    <div key={date} className={classNames("otc-upcoming-group", { "is-past": isPast })}>
      <div className="otc-upcoming-date">
        <span className="otc-upcoming-day">{formatUi(moment(date, "YYYY-MM-DD"), t("dayPanel.dateFormat"))}</span>
        <span className={classNames("otc-upcoming-distance", nearness(date, today))}>
          {dateDistance(date, today)}
        </span>
      </div>
      {entries.map((event) => {
        const ongoing = !isPast && event.start < today;
        // Over and never marked handled: the one finished row that may still need doing
        const unhandled = isPast && event.reminder !== null && !event.done;
        return (
          <button
            key={`${event.id}@${event.start}`}
            type="button"
            className={classNames("otc-upcoming-row", { "is-ongoing": ongoing, "is-unhandled": unhandled })}
            {...dragSourceProps(event)}
            onClick={(click) => onOpenEvent(event, click.currentTarget)}
          >
            <span
              className={classNames("otc-upcoming-dot", { "is-event": event.reminder === null })}
              style={{ "--otc-event-color": event.color } as React.CSSProperties}
            />
            <TruncatedText className="otc-upcoming-title" text={event.title} />
            <SectionTag section={sections[event.id]} />
            <span className="otc-upcoming-meta">
              {event.repeat && <RepeatMark rule={event.repeat} />}
              {categoryOf(event, categories) && (
                <span className="otc-category-tag">{categoryOf(event, categories)?.name}</span>
              )}
              {[
                event.start === event.end
                  ? ""
                  : t("event.dateRange", { start: shortDate(event.start), end: shortDate(event.end) }),
                ongoing ? t("upcoming.ongoing") : "",
                unhandled ? t("upcoming.unhandled") : "",
                // The event's own time first; the reminder shows as a bell so the
                // two are not mistaken for one another
                formatRowTime(event),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className={classNames("otc-upcoming", { "is-collapsed": collapsed })}>
      <SectionHeader
        title={
          range === "7d"
            ? t("upcoming.title7d")
            : range === "30d"
              ? t("upcoming.title30d")
              : t(isThisYear ? "upcoming.title" : "upcoming.titleYear", { year })
        }
        expanded={!collapsed}
        onToggle={toggle}
        controls={bodyId}
      />
      <Collapse open={!collapsed} id={bodyId}>
          {aheadGroups.length === 0 && externalAhead.length === 0 ? (
            <div className="otc-upcoming-empty">
              {range === "7d"
                ? t("upcoming.empty7d")
                : range === "30d"
                  ? t("upcoming.empty30d")
                  : t(isThisYear ? "upcoming.empty" : "upcoming.emptyYear", { year })}
            </div>
          ) : (
            aheadGroups.map((group) => renderGroup(group, false))
          )}
          {externalAhead.length > 0 && (
            <div className="otc-upcoming-group is-external">
              <div className="otc-upcoming-date">
                <span className="otc-upcoming-day">{t("external.upcomingTitle")}</span>
              </div>
              {externalAhead.slice(0, limit > 0 ? limit : undefined).map((event) => (
                <button
                  key={`${event.sourceId}|${event.uid}@${event.start}`}
                  type="button"
                  className="otc-upcoming-row is-external"
                  onClick={(click) => onOpenExternal(event, click.currentTarget)}
                >
                  <span
                    className="otc-upcoming-dot is-external"
                    style={{ "--otc-event-color": event.color } as React.CSSProperties}
                  />
                  <TruncatedText className="otc-upcoming-title" text={event.title} />
                  <span className="otc-section-tag otc-source-tag" title={t("external.readOnly")}>
                    <span aria-hidden="true">🔒 </span>
                    {event.sourceName}
                  </span>
                  <span className="otc-upcoming-meta">
                    {[
                      shortDate(event.start) + (event.start === event.end ? "" : `–${shortDate(event.end)}`),
                      event.start >= today ? formatEventTime(event) : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              ))}
            </div>
          )}
          {selection.moreAhead > 0 && (
            <button type="button" className="otc-upcoming-more" onClick={onShowAll}>
              {t("upcoming.more", { count: selection.moreAhead })}
            </button>
          )}
          {selection.pastTotal > 0 && (
            <>
              <SectionHeader
                sub
                title={t("upcoming.pastTitle")}
                aside={String(selection.pastTotal)}
                expanded={showPast}
                onToggle={() => setShowPast(!showPast)}
                controls={pastId}
              />
              <div id={pastId} hidden={!showPast}>
                {showPast && pastGroups.map((group) => renderGroup(group, true))}
                {showPast && selection.morePast > 0 && (
                  <button type="button" className="otc-upcoming-more" onClick={onShowAll}>
                    {t("upcoming.more", { count: selection.morePast })}
                  </button>
                )}
              </div>
            </>
          )}
      </Collapse>
    </div>
  );
};

export default Upcoming;
