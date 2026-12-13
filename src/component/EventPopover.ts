import type { App } from "obsidian";
import { moment } from "../util/moment";
import { formatUi } from "../util/uiMoment";
import { bindUiStyle } from "../util/uiStyle";
import { diffDays, shortDate } from "../event/dateMath";
import { formatEventTime } from "../event/eventTime";
import { categoryOf } from "../event/categories";
import { settingsStore } from "../state/settings";
import { formatRepeat } from "../event/repeatText";
import { formatReminderSummary } from "../event/offsets";
import { openEditEvent, openMoveEvent, removeEvent, setEventDone } from "../event/commands";
import { openDailyNote } from "../event/noteStore";
import type { CalendarEvent } from "../event/types";
import { eventSectionsStore } from "../note/sections";
import { t } from "../i18n";
import { dateDistance } from "./Upcoming";
import { EDGE, placePopover } from "../util/popoverPlacement";

/**
 * The small info card that opens beside an entry row.
 *
 * Plain DOM rather than a React tree: it lives for a few seconds, belongs to no
 * parent component, and has to be mounted into the document of whichever window
 * the row is in (the sidebar or the floating panel), which `anchor.ownerDocument`
 * gives for free. Only one is open at a time.
 *
 * The actions are the plugin's existing commands; the card only calls them.
 */

/** Widest the card gets; it shrinks to fit a narrower sidebar. */
const MAX_WIDTH = 260;

let current: { close: (restoreFocus: boolean) => void } | null = null;

/** Close the open card, if any. */
export const closeEventPopover = (restoreFocus = false): void => current?.close(restoreFocus);

/**
 * The rectangle the card must stay inside: the leaf (or floating panel) the
 * row is in, so a 280px sidebar never gets a card hanging past its edge.
 */
const boundsOf = (anchor: HTMLElement): DOMRect => {
  const container = anchor.closest<HTMLElement>(".workspace-leaf-content, .otc-floating-panel");
  return (container ?? anchor.ownerDocument.documentElement).getBoundingClientRect();
};

/** "12/21 · 3 days" for a range, the full date for a single day. */
const dateLine = (event: CalendarEvent): string => {
  if (event.start === event.end) {
    return formatUi(moment(event.start, "YYYY-MM-DD"), t("tooltip.dateFormat"));
  }
  return `${t("event.dateRange", { start: shortDate(event.start), end: shortDate(event.end) })} · ${t(
    "popover.days",
    { count: diffDays(event.start, event.end) + 1 }
  )}`;
};

/** Open the info card for an entry, beside `anchor`. */
export const openEventPopover = (app: App, event: CalendarEvent, anchor: HTMLElement): void => {
  closeEventPopover(false);
  const doc = anchor.ownerDocument;
  const today = moment().format("YYYY-MM-DD");

  const el = doc.body.createDiv({ cls: "otc-popover" });
  el.setAttr("role", "dialog");
  el.setAttr("aria-label", event.title);
  el.tabIndex = -1;
  const unbindStyle = bindUiStyle(el);

  const head = el.createDiv({ cls: "otc-popover-head" });
  const dot = head.createSpan({ cls: "otc-popover-dot" });
  dot.toggleClass("is-event", event.reminder === null);
  dot.setCssProps({ "--otc-event-color": event.color });
  head.createSpan({ cls: "otc-popover-title", text: event.title });

  el.createDiv({ cls: "otc-popover-line", text: [dateLine(event), formatEventTime(event)].filter(Boolean).join(" · ") });
  el.createDiv({
    cls: "otc-popover-line is-muted",
    text: dateDistance(event.start, today),
  });
  el.createDiv({ cls: "otc-popover-line", text: formatReminderSummary(event.reminder) });
  if (event.repeat) {
    el.createDiv({ cls: "otc-popover-line is-muted", text: formatRepeat(event.repeat) });
  }
  const category = categoryOf(event, settingsStore.read().categories);
  if (category) el.createDiv({ cls: "otc-popover-line is-muted", text: category.name });
  const section = eventSectionsStore.read()[event.id];
  if (section) el.createDiv({ cls: "otc-popover-line is-muted", text: section });

  const actions = el.createDiv({ cls: "otc-popover-actions" });
  const act = (label: string, run: () => void, extra = ""): HTMLButtonElement => {
    const button = actions.createEl("button", { cls: `otc-popover-action ${extra}`.trim(), text: label });
    button.type = "button";
    button.addEventListener("click", () => {
      close(false);
      run();
    });
    return button;
  };
  // Only a reminder has anything to be marked done
  if (event.reminder) {
    act(event.done ? t("eventList.markUndone") : t("eventList.markDone"), () => {
      void setEventDone(app, event, !event.done);
    });
  }
  // Edit and delete act on the whole series; the labels say so
  act(t(event.repeat ? "popover.editSeries" : "settings.eventEditAction"), () => openEditEvent(app, event));
  if (!event.repeat) act(t("popover.move"), () => openMoveEvent(app, event));
  act(
    t(event.repeat ? "popover.deleteSeries" : "settings.eventDeleteAction"),
    () => void removeEvent(app, event.id),
    "mod-warning"
  );
  act(t("dayPanel.openNote"), () => void openDailyNote(app, event.start));

  // Placement needs the card's own size, so it is measured once it is in the DOM
  const win = doc.defaultView ?? window;
  const bounds = boundsOf(anchor);
  el.setCssProps({ "--otc-popover-w": `${Math.max(160, Math.min(MAX_WIDTH, bounds.width - EDGE * 2))}px` });
  const rect = anchor.getBoundingClientRect();
  const place = (): void => {
    const size = el.getBoundingClientRect();
    const pos = placePopover(rect, { width: size.width, height: size.height }, boundsOf(anchor));
    el.setCssProps({ left: `${pos.left}px`, top: `${pos.top}px` });
  };
  place();

  const onKey = (key: KeyboardEvent): void => {
    if (key.key !== "Escape") return;
    key.preventDefault();
    key.stopPropagation();
    close(true);
  };
  const onPointer = (pointer: Event): void => {
    if (!el.contains(pointer.target as Node)) close(false);
  };
  const onResize = (): void => close(false);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointerdown", onPointer, true);
  win.addEventListener("resize", onResize);

  function close(restoreFocus: boolean): void {
    if (current?.close !== close) return;
    current = null;
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("pointerdown", onPointer, true);
    win.removeEventListener("resize", onResize);
    unbindStyle();
    el.remove();
    // The row may have been redrawn by then; focus only what is still there
    if (restoreFocus && anchor.isConnected) anchor.focus();
  }
  current = { close };

  // Focus moves in so the keyboard can reach the actions; Esc brings it back
  el.focus();
};
