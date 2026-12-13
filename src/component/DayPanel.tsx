import React, { useEffect, useId, useState } from "react";
import classNames from "classnames";
import type { TFile } from "obsidian";
import * as dni from "obsidian-daily-notes-interface";
import { NoteType } from "../enum";
import { formatEventTime } from "../event/eventTime";
import { useDisplayEvents } from "../event/displayEvents";
import { eventsOnDate, sortForDay } from "../event/store";
import { formatReminderSummary } from "../event/offsets";
import type { CalendarEvent } from "../event/types";
import { externalOnDay } from "../sync/external";
import type { ExternalEvent } from "../sync/external";
import { useExternalEvents } from "../sync/externalStore";
import { getRocFestivalLabel } from "../holiday/rocHoliday";
import { t } from "../i18n";
import { buildLunarFields } from "../note/format";
import { shortDate } from "../event/dateMath";
import { sectionsByLine, useEventSections } from "../note/sections";
import { useTaskStats } from "../note/taskStats";
import { useNotes } from "../state/notes";
import { useSelectedDate } from "../state/selection";
import { patchSettings, useSetting } from "../state/settings";
import { moment } from "../util/moment";
import { formatUi } from "../util/uiMoment";
import { useLocale } from "../i18n/useLocale";
import Collapse from "./Collapse";
import { SectionTag } from "./Upcoming";
import TruncatedText from "./TruncatedText";
import SectionHeader from "./SectionHeader";
import { categoryOf } from "../event/categories";
import { dragSourceProps } from "./eventDrag";
import RepeatMark from "./RepeatMark";

/** How many open to-dos the panel lists before saying "and N more". */
const MAX_TASKS = 10;
const OPEN_TASK = /^\s*[-*+] \[ \] (.*)$/;

export interface DayPanelActions {
  /** A row was clicked: show the entry's info card beside it. */
  onOpenEvent: (event: CalendarEvent, anchor: HTMLElement) => void;
  /** A row of an external calendar was clicked: show its read-only card. */
  onOpenExternal: (event: ExternalEvent, anchor: HTMLElement) => void;
  onOpenLine: (file: TFile, line: number) => void;
  /** Tick a to-do off in its note; false when the line no longer matches and nothing was written. */
  onCompleteTask: (file: TFile, line: number, text: string) => Promise<boolean>;
  /** Add an entry from a typed sentence on this day; true when it was written. */
  onQuickAdd: (sentence: string, day: string) => Promise<boolean>;
  /** Open the full dialog with the typed sentence and the day filled in. */
  onQuickAddMore: (sentence: string, day: string) => void;
  onCreateNote: (day: string) => void;
  onOpenNote: (day: string) => void;
  readFile: (file: TFile) => Promise<string>;
  onSaveSettings: () => void;
}

/**
 * The selected day, below the sidebar grid: its lunar date and festival, its
 * entries, and the first open to-dos of its note.
 */
const DayPanel: React.FC<DayPanelActions> = (actions) => {
  useLocale();
  const bodyId = `otc-day-panel-${useId().replace(/:/g, "")}`;
  const categories = useSetting((state) => state.categories);
  const show = useSetting((state) => state.appearance.dayPanel);
  const collapsed = useSetting((state) => state.appearance.dayPanelCollapsed);
  const overrides = useSetting((state) => state.holidayOverrides);
  const selectOnClick = useSetting((state) => state.dayClickAction) === "select";
  const day = useSelectedDate();
  const events = useDisplayEvents();
  const externalAll = useExternalEvents();
  const notes = useNotes((state) => state);
  const counts = useTaskStats((state) => state[day]);
  const sections = useEventSections((state) => state);
  const [sentence, setSentence] = useState("");
  const [busy, setBusy] = useState(false);
  // Bumped to re-read the note when a tick found it changed underneath the panel
  const [reload, setReload] = useState(0);
  const [tasks, setTasks] = useState<Array<{ line: number; text: string; section: string | null }>>([]);

  const date = moment(day, "YYYY-MM-DD");
  let file: TFile | null = null;
  try {
    file = dni.getDailyNote(date, notes[NoteType.DAILY] ?? {}) ?? null;
  } catch {
    file = null;
  }

  // Re-read only when the note or its to-do counts change
  useEffect(() => {
    let cancelled = false;
    if (!file || !show) {
      setTasks([]);
      return;
    }
    void actions.readFile(file).then((content) => {
      if (cancelled) return;
      const lines = content.split("\n");
      const sectionOf = sectionsByLine(lines);
      const found: Array<{ line: number; text: string; section: string | null }> = [];
      lines.forEach((text, line) => {
        const match = OPEN_TASK.exec(text);
        if (match) found.push({ line, text: match[1], section: sectionOf[line] });
      });
      setTasks(found);
    });
    return () => {
      cancelled = true;
    };
  }, [file?.path, counts?.open, counts?.done, show, reload]);

  if (!show) return null;

  // Month and day only: the calendar header right above already names the year
  const { chineseMonth, chineseDay, solarTerm } = buildLunarFields(date.toDate());
  const lunar = [`${chineseMonth}${chineseDay}`, solarTerm].filter(Boolean).join(" ");
  const festival = getRocFestivalLabel(date.toDate(), overrides);
  const dayEvents = sortForDay(eventsOnDate(events, day), day);
  const dayExternal = externalOnDay(externalAll, day);
  const submitSentence = async (): Promise<void> => {
    if (busy || sentence.trim().length === 0) return;
    setBusy(true);
    try {
      // The box is cleared only when something was written, so a refused
      // sentence stays there to be corrected
      if (await actions.onQuickAdd(sentence, day)) setSentence("");
    } finally {
      setBusy(false);
    }
  };
  const toggle = () => {
    patchSettings({ appearance: { dayPanelCollapsed: !collapsed } });
    actions.onSaveSettings();
  };

  return (
    <div className={classNames("otc-day-panel", { "is-collapsed": collapsed })}>
      <SectionHeader
        title={`${t("dayPanel.title", { date: formatUi(date, t("dayPanel.dateFormat")), lunar })}${festival ? ` · ${festival}` : ""}`}
        expanded={!collapsed}
        onToggle={toggle}
        controls={bodyId}
      />
      <Collapse open={!collapsed} id={bodyId}>
        <div className="otc-day-panel-body">
          {dayEvents.length === 0 && dayExternal.length === 0 ? (
            <div className="otc-upcoming-empty">{t("dayPanel.noEvents")}</div>
          ) : (
            dayEvents.map((event) => (
              <button
                key={`${event.id}@${event.start}`}
                type="button"
                className="otc-upcoming-row"
                {...dragSourceProps(event)}
                onClick={(click) => actions.onOpenEvent(event, click.currentTarget)}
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
                  {[formatEventTime(event), formatReminderSummary(event.reminder)].filter(Boolean).join(" · ")}
                </span>
              </button>
            ))
          )}
          {dayExternal.map((event) => (
            <button
              key={`${event.sourceId}|${event.uid}@${event.start}`}
              type="button"
              className="otc-upcoming-row is-external"
              onClick={(click) => actions.onOpenExternal(event, click.currentTarget)}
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
              <span className="otc-upcoming-meta">{event.start === day ? formatEventTime(event) : ""}</span>
            </button>
          ))}
          <div className="otc-day-add">
            <input
              type="text"
              className="otc-day-add-input"
              value={sentence}
              placeholder={t("dayPanel.addPlaceholder", { date: shortDate(day) })}
              aria-label={t("dayPanel.addLabel", { date: shortDate(day) })}
              onChange={(change) => setSentence(change.target.value)}
              onKeyDown={(key) => {
                // An Enter that picks a candidate in an input method is not a submit
                if (key.key !== "Enter" || key.nativeEvent.isComposing) return;
                key.preventDefault();
                void submitSentence();
              }}
            />
            <button
              type="button"
              className="otc-day-add-more"
              aria-label={t("dayPanel.addMore")}
              title={t("dayPanel.addMore")}
              onClick={() => actions.onQuickAddMore(sentence, day)}
            >
              ⋯
            </button>
          </div>
          {file && selectOnClick && (
            <button
              type="button"
              className="otc-day-panel-create"
              onClick={() => actions.onOpenNote(day)}
            >
              {t("dayPanel.openNote")}
            </button>
          )}
          {!file ? (
            <button
              type="button"
              className="otc-day-panel-create"
              onClick={() => actions.onCreateNote(day)}
            >
              {t("dayPanel.createNote")}
            </button>
          ) : tasks.length === 0 ? (
            <div className="otc-upcoming-empty">{t("dayPanel.noTasks")}</div>
          ) : (
            <>
              <div className="otc-upcoming-date">{t("dayPanel.openTasks", { count: tasks.length })}</div>
              {tasks.slice(0, MAX_TASKS).map((task) => (
                <div key={task.line} className="otc-upcoming-row is-task">
                  <input
                    type="checkbox"
                    className="otc-day-panel-check"
                    checked={false}
                    aria-label={t("dayPanel.markTaskDone", { text: task.text })}
                    onChange={() => {
                      if (!file) return;
                      // The row leaves on its own once the note's cache catches
                      // up; a refused tick (note changed) re-reads right away
                      void actions.onCompleteTask(file, task.line, task.text).then((written) => {
                        if (!written) setReload((n) => n + 1);
                      });
                    }}
                  />
                  <button
                    type="button"
                    className="otc-task-open"
                    onClick={() => file && actions.onOpenLine(file, task.line)}
                  >
                    <TruncatedText className="otc-upcoming-title" text={task.text} />
                  </button>
                  <SectionTag section={task.section} />
                </div>
              ))}
              {tasks.length > MAX_TASKS && (
                <div className="otc-upcoming-empty">
                  {t("dayPanel.more", { count: tasks.length - MAX_TASKS })}
                </div>
              )}
            </>
          )}
        </div>
      </Collapse>
    </div>
  );
};

export default DayPanel;
