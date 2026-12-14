import { App, MarkdownView, Plugin, TFile, setIcon, setTooltip } from "obsidian";
import { openEditEvent, openQuickAddEvent, setEventDone } from "../event/commands";
import { getDateFromFile } from "obsidian-daily-notes-interface";
import { resolveEventColor } from "../event/categories";
import { shortDate } from "../event/dateMath";
import { formatEventTime } from "../event/eventTime";
import { formatReminderSummary } from "../event/offsets";
import { phaseOf } from "../event/phase";
import { eventSectionsStore } from "./sections";
import { sanitizeEvent, sortEvents } from "../event/sanitize";
import { FRONTMATTER_KEY } from "../event/types";
import type { CalendarEvent } from "../event/types";
import { t } from "../i18n";
import { settingsStore } from "../state/settings";
import { uiStyleClasses } from "../util/uiStyle";
import { moment } from "../util/moment";

/**
 * What the frontmatter says, rendered the way the rest of the plugin says it.
 *
 * The entries live in the `---` block because that is what makes them sync,
 * version and survive an uninstall (see the comment on FRONTMATTER_KEY). The
 * cost is that reading view shows them as either nothing at all or a raw YAML
 * table, depending on one Obsidian setting, and neither answers "what is on
 * today". So the same row the event list draws is drawn again at the top of the
 * note, from the same helpers, and stays read-only: the frontmatter and the
 * quick-add dialog are the two places an entry is edited, and a third one would
 * have to reconcile the copies a multi-day entry keeps across several notes.
 *
 * Driven by workspace events rather than by registerMarkdownPostProcessor. A
 * post processor renders *markdown content*, and this block is not content: it
 * runs once per section, it hands over the frontmatter's own section first
 * (which Obsidian then hides, taking anything inside it along), and it does not
 * run again when a note is reopened from a cache. Both were observed live.
 * Reacting to the events instead means one rule — "reading view, this file,
 * these entries" — evaluated whenever any of the three can have changed.
 */

/** The container class, which doubles as the "already rendered here" marker. */
const BLOCK_CLASS = "otc-note-events";

/**
 * Where the block is attached: inside reading view's scroll container, ahead of
 * .markdown-preview-sizer.
 *
 * Not inside the sizer. Its children are the renderer's own, rebuilt as the
 * user scrolls and replaced wholesale on a re-render, so a foreign node there
 * lives until the next render pass and no longer. One level up is untouched by
 * that machinery and still scrolls with the note, which is where a header
 * belongs.
 */
const SCROLLER_SELECTOR = ".markdown-preview-view";

/** "10/24" for a single day, "10/24 – 11/01" for a range. */
const rangeOf = (event: CalendarEvent): string =>
  event.start === event.end
    ? shortDate(event.start)
    : t("event.dateRange", {
        start: shortDate(event.start),
        end: shortDate(event.end),
      });

/** The entries of one note, cleaned and ordered, or an empty list. */
const eventsOf = (frontmatter: unknown): CalendarEvent[] => {
  const raw = (frontmatter as Record<string, unknown> | null | undefined)?.[
    FRONTMATTER_KEY
  ];
  if (!Array.isArray(raw)) return [];
  // A fresh set per note: an id repeated inside one note is a copy-paste
  // accident and gets a new id, while the same id in another note is the other
  // half of a multi-day entry and must keep it
  const seenIds = new Set<string>();
  const events = raw
    .map((entry) => sanitizeEvent(entry, seenIds))
    .filter((event): event is CalendarEvent => event !== null);
  return sortEvents(events);
};

const renderBlock = (app: App, events: CalendarEvent[], noteDate: string | null): HTMLElement => {
  // Style classes are read at render time: a settings change re-syncs every
  // leaf (see registerReadingViewEvents), which rebuilds the block. The block
  // sits in the note's content flow, so it takes only the radius and border
  // tokens, never a blur
  const { uiStyle, reduceTransparency } = settingsStore.read().appearance;
  const block = createDiv({ cls: [BLOCK_CLASS, ...uiStyleClasses(uiStyle, reduceTransparency)] });
  const heading = block.createDiv({ cls: "otc-note-events-heading" });
  heading.createSpan({ text: t("noteEvents.heading") });
  const add = heading.createEl("button", { cls: "clickable-icon otc-note-events-add" });
  setIcon(add, "plus");
  setTooltip(add, t("noteEvents.add"));
  add.setAttr("aria-label", t("noteEvents.add"));
  add.addEventListener("click", () =>
    openQuickAddEvent(app, noteDate ? { date: noteDate } : {})
  );

  const today = moment().format("YYYY-MM-DD");
  const sections = eventSectionsStore.read();
  for (const event of events) {
    const phase = phaseOf(event, today);
    // Same classes as EventListModal's rows, minus the action buttons: the two
    // are the same object seen in two places, and they should not drift apart
    const row = block.createDiv({ cls: `otc-event-row is-${phase}` });
    row.toggleClass("is-done", event.done);
    const rowDot = row.createDiv({ cls: "otc-event-row-dot" });
    rowDot.style.setProperty(
      "--otc-event-color",
      resolveEventColor(event, settingsStore.read().categories)
    );
    rowDot.toggleClass("is-event", event.reminder === null);

    const text = row.createDiv({ cls: "otc-event-row-text" });
    const head = text.createDiv({ cls: "otc-event-row-head" });
    head.createSpan({ cls: "otc-event-row-title", text: event.title });
    if (phase === "current") {
      head.createSpan({
        cls: "otc-event-row-badge",
        text: t("eventList.badgeNow"),
      });
    }
    // The same chip the sidebar lists show, so the note says which part of the
    // day an entry belongs to without scrolling down to its to-do line
    const section = sections[event.id];
    if (section) {
      const tag = head.createSpan({ cls: "otc-section-tag", text: section });
      tag.addEventListener("pointerenter", () => {
        const cut = tag.scrollWidth > tag.clientWidth + 1;
        setTooltip(tag, cut ? section : "", { placement: "top" });
      });
    }
    text.createDiv({
      cls: "otc-event-row-meta",
      text: [rangeOf(event), formatEventTime(event), formatReminderSummary(event.reminder)]
        .filter(Boolean)
        .join(" · "),
    });
    // Through the same dialog as the list, so a multi-day entry is still
    // written to every one of its notes by the single write path
    const editButton = row.createEl("button", { cls: "clickable-icon otc-note-events-edit" });
    setIcon(editButton, "pencil");
    setTooltip(editButton, t("settings.eventEditAction"));
    editButton.setAttr("aria-label", t("settings.eventEditAction"));
    editButton.addEventListener("click", () => openEditEvent(app, event));
    if (event.reminder !== null) {
      const toggle = row.createEl("button", { cls: "clickable-icon" });
      setIcon(toggle, event.done ? "rotate-ccw" : "check-circle");
      setTooltip(toggle, t(event.done ? "eventList.markUndone" : "eventList.markDone"));
      toggle.addEventListener("click", () => {
        toggle.disabled = true;
        // The metadata cache change redraws the block afterwards
        void setEventDone(app, event, !event.done);
      });
    }
  }
  return block;
};

/** Bring one markdown view in line with what its file and the settings say. */
const syncView = (view: MarkdownView): void => {
  const scroller = view.containerEl.querySelector(SCROLLER_SELECTOR);
  if (!scroller) return;

  // Rebuilt rather than patched. It is a handful of nodes, the inputs change
  // for reasons this code does not track one by one (an edited title, a colour,
  // the day rolling over), and a stale row is worse than a rebuilt one.
  scroller.querySelector(`.${BLOCK_CLASS}`)?.remove();

  if (!settingsStore.read().appearance.readingViewEvents) return;
  if (view.getMode() !== "preview") return;

  const file: TFile | null = view.file;
  if (!file) return;
  const frontmatter: unknown =
    view.app.metadataCache.getFileCache(file)?.frontmatter;
  const events = eventsOf(frontmatter);
  if (events.length === 0) return;

  let noteDate: string | null = null;
  try {
    noteDate = getDateFromFile(file, "day")?.format("YYYY-MM-DD") ?? null;
  } catch {
    noteDate = null;
  }
  scroller.prepend(renderBlock(view.app, events, noteDate));
};

/**
 * Reading view only.
 *
 * Live Preview renders frontmatter through Obsidian's own property widget, and
 * putting anything of ours inside it would mean a CodeMirror extension or a DOM
 * observer against markup that is not part of the public API. Reading view is
 * where a note is read, and it is reachable through the view's own container.
 */
export const registerReadingViewEvents = (plugin: Plugin): void => {
  const syncAll = (): void => {
    for (const leaf of plugin.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView) syncView(leaf.view);
    }
  };

  // Every path that can change the answer: which file a leaf shows, whether it
  // is in reading mode, what the frontmatter holds, and whether the user still
  // wants the block. Sweeping every markdown leaf rather than tracking one is
  // deliberate — a split pane can show the same note twice.
  plugin.registerEvent(plugin.app.workspace.on("layout-change", syncAll));
  plugin.registerEvent(plugin.app.workspace.on("active-leaf-change", syncAll));
  plugin.registerEvent(plugin.app.workspace.on("file-open", syncAll));
  plugin.registerEvent(plugin.app.metadataCache.on("changed", syncAll));
  plugin.register(settingsStore.watch(syncAll));
  // Sections are read from the note text after the metadata cache settles, so
  // they can arrive after the block was drawn
  plugin.register(eventSectionsStore.watch(syncAll));

  // The layout is not ready during onload, and a view opened before this has
  // no event coming to announce it
  plugin.app.workspace.onLayoutReady(syncAll);

  // Leave no orphan behind: disabling the plugin must take the block with it.
  plugin.register(() => {
    for (const leaf of plugin.app.workspace.getLeavesOfType("markdown")) {
      if (!(leaf.view instanceof MarkdownView)) continue;
      leaf.view.containerEl
        .querySelector(`${SCROLLER_SELECTOR} > .${BLOCK_CLASS}`)
        ?.remove();
    }
  });
};
