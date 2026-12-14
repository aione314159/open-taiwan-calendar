import { App, Notice, PluginSettingTab, Setting, setIcon } from "obsidian";
import type { SettingDefinitionItem, SettingGroupItem } from "obsidian";

import { NoteType } from "../enum";
import {
  entriesInCategory,
  openEditEvent,
  openQuickAddEvent,
  releaseCategoryEntries,
  removeEvent,
} from "src/event/commands";
import { formatReminderSummary } from "src/event/offsets";
import { CATEGORY_NAME_MAX, newCategoryId, resolveEventColor } from "src/event/categories";
import type { Category } from "src/event/categories";
import { createConfirmationDialog } from "./ConfirmModal";
import { eventsStore, readEvents } from "src/event/store";
import { REMINDER_CHANNELS, ReminderChannel } from "src/event/types";
import { buildOffsetPicker } from "./offsetPicker";
import type { CalendarEvent } from "src/event/types";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import HolidayOverrideInput from "../component/HolidayOverrideInput";
import UiStyleCards from "../component/UiStyleCards";
// Type-only import: it produces no require at runtime, so it is not a module
// dependency (and import-x/no-cycle lets it through for the same reason)
import type OpenTaiwanCalendarPlugin from "src/main";
import { DotSize, LayoutMode, TOOLBAR_BUTTONS, UiStyle } from "src/state/settings";
import { toolbarPlacement } from "src/state/settings";
import type { ToolbarSetting } from "src/state/settings";
import type { RocHolidayEntry } from "src/holiday/types";
import { readPath } from "src/util/object";
import { normalizeUpcomingLimit, normalizeUpcomingRange } from "src/event/upcoming";
import { noteConfigMap, noteTypeLabel } from "src/enum/noteConfig";
import { normalizeLanguage, setLanguagePreference, t } from "src/i18n";
import type { TranslationKey } from "src/i18n";
import { LATEST_OFFICIAL_YEAR } from "src/holiday/rocHolidayData";
import type { NoteConfigItem } from "src/enum/noteConfig";
import { DailySetupModal } from "./DailySetupModal";
import { IcsFilePicker } from "./ImportIcsModal";
import type { ExternalCalendarSetting, ExternalStatus } from "src/sync/external";
import { externalStatusStore, macCalendarListStore } from "src/sync/externalStore";
import { macosBridgeAvailable } from "src/sync/externalManager";
import { normalizeMacosPush } from "src/sync/macosPush";
import type { MacosPushSetting } from "src/sync/macosPush";
import { refreshMacCalendarList } from "src/sync/macosSource";
import { countToPush, getPusher, pushStatusStore } from "src/sync/macosPusher";
import { markSettingRowShapes } from "./settingRowShape";

// Default height/width ratio of the floating panel, keeping the original
// 400x450 default (8:9)
const FLOATING_WINDOW_HEIGHT_RATIO = 450 / 400;
// Kept in step with MIN_WIDTH in FloatingCalendarPanel
const MIN_FLOATING_WIDTH = 200;

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The label pair for each notification channel.
 * A table rather than three copies of the same row, so adding a channel to
 * REMINDER_CHANNELS is the only edit needed to make it appear here.
 */
const TOOLBAR_LABELS: Record<keyof ToolbarSetting, TranslationKey> = {
  settings: "settings.toolbarSettings",
  addEvent: "settings.toolbarAddEvent",
  eventList: "settings.toolbarEventList",
  jump: "settings.toolbarJump",
  legend: "settings.toolbarLegend",
  theme: "settings.toolbarTheme",
};

type SystemStatus = "granted" | "default" | "denied" | "unsupported";

const systemNotificationStatus = (): SystemStatus =>
  typeof Notification === "undefined" ? "unsupported" : Notification.permission;

const SYSTEM_STATUS_LABELS: Record<SystemStatus, TranslationKey> = {
  granted: "settings.systemGranted",
  default: "settings.systemDefault",
  denied: "settings.systemDenied",
  unsupported: "settings.systemUnsupported",
};

const CHANNEL_LABELS: Record<
  ReminderChannel,
  { name: TranslationKey; desc: TranslationKey }
> = {
  [ReminderChannel.MODAL]: {
    name: "settings.reminderChannelModalName",
    desc: "settings.reminderChannelModalDesc",
  },
  [ReminderChannel.NOTICE]: {
    name: "settings.reminderChannelNoticeName",
    desc: "settings.reminderChannelNoticeDesc",
  },
  [ReminderChannel.SYSTEM]: {
    name: "settings.reminderChannelSystemName",
    desc: "settings.reminderChannelSystemDesc",
  },
};

/**
 * The settings page, declared rather than drawn.
 *
 * getSettingDefinitions() is what Obsidian 1.13 renders and, just as
 * importantly, what it indexes for the settings search — a page built in
 * display() is invisible to that search. Obsidian calls display() only when
 * the definitions come back empty, so the two cannot be kept side by side;
 * manifest.json requires 1.13.0 for exactly this reason.
 *
 * Values are never read or written inline. getControlValue / setControlValue
 * below are the single pair of doors between the declared controls and the
 * plugin's own settings storage.
 */
/** The colours new categories start with, in turn; the user changes them freely. */
const CATEGORY_PALETTE = ["#3d5a80", "#e07a5f", "#81b29a", "#f2cc8f", "#9b5de5", "#00a6a6"];

export default class MainSettingTable extends PluginSettingTab {
  plugin: OpenTaiwanCalendarPlugin;

  constructor(app: App, plugin: OpenTaiwanCalendarPlugin) {
    super(app, plugin);
    this.plugin = plugin;
    // Every rule in styles.css is scoped under .otc-settings. The declarative
    // renderer owns the contents of containerEl but not the element itself, so
    // the class is attached once here rather than on each render.
    this.containerEl.addClass("otc-settings");

    /**
     * Re-mark the row shapes after every render.
     *
     * styles.css needs to know which rows hold a text field. `:has()` said so
     * directly until the community CSS lint flagged its invalidation cost, and
     * the declarative renderer owns these rows: `cls` exists on a group but not
     * on an individual definition, so there is nowhere to declare the mark
     * alongside the item. Watching the container covers every path that redraws
     * it — the first open, update(), and Obsidian's own re-renders — without
     * this class having to know which one ran.
     *
     * Only childList is observed, so the class writes below cannot feed back in.
     */
    const shapeMarker = new MutationObserver(() =>
      markSettingRowShapes(this.containerEl)
    );
    shapeMarker.observe(this.containerEl, { childList: true, subtree: true });
    plugin.register(() => shapeMarker.disconnect());

    /**
     * Redraw when the events change underneath the page.
     *
     * getSettingDefinitions() reads the event list once per render, so a page
     * that is already on screen keeps showing whatever was there when it was
     * drawn — which is how an open settings page ended up displaying "nothing
     * yet" while the calendar beside it drew two entries. The events move for
     * reasons that have nothing to do with this page: the first load after
     * startup, a sync from another device, the companion Claude Code skill
     * writing events.json directly.
     *
     * Not guarded on visibility. A closed page looked like the one case that
     * could be skipped, but Obsidian reuses the rendered rows when the page is
     * opened again, so skipping the redraw left the list showing "nothing yet"
     * next time it was opened. Redrawing a page nobody is looking at costs a
     * DOM rebuild that is already cheap enough to run on every event change.
     *
     * Registered through the plugin so the subscription ends when it unloads.
     */
    this.watchExternalStatus();
    plugin.register(
      eventsStore.watch(() => {
        try {
          this.update();
        } catch {
          // The tab has no rendered container until Obsidian has shown it once
        }
      })
    );
  }

  /** Redraw when a source finishes loading, so its status line is current. */
  private watchExternalStatus(): void {
    this.plugin.register(
      pushStatusStore.watch(() => {
        try {
          this.update();
        } catch {
          // Not rendered yet
        }
      })
    );
    this.plugin.register(
      macCalendarListStore.watch(() => {
        try {
          this.update();
        } catch {
          // Not rendered yet
        }
      })
    );
    this.plugin.register(
      externalStatusStore.watch(() => {
        try {
          this.update();
        } catch {
          // Not rendered yet
        }
      })
    );
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      this.hero(),
      this.languageGroup(),
      this.appearanceGroup(),
      this.floatingGroup(),
      this.holidayGroup(),
      this.eventsGroup(),
      this.categoriesGroup(),
      this.externalGroup(),
      ...(macosBridgeAvailable() ? [this.pushGroup()] : []),
      this.eventListGroup(),
      this.noteGroup(),
    ];
  }

  /**
   * The keys that do not map one-to-one onto a stored field.
   *
   * Three shapes need translating between what is stored and what a control can
   * hold: a list of numbers shown as one line of text, an array of channels
   * shown as three separate toggles, and the fields of one event out of a list
   * addressed by its id. Reading and writing them lives in one pair of helpers
   * so the two directions cannot drift apart.
   */
  private readSynthetic(key: string): unknown {
    const { reminder } = this.plugin.options;
    const channel = REMINDER_CHANNELS.find((c) => key === `reminder.channel.${c}`);
    return channel ? reminder.channels.includes(channel) : undefined;
  }

  /** Returns true when the key was a synthetic one and has been handled. */
  private writeSynthetic(key: string, value: unknown): boolean {

    const channel = REMINDER_CHANNELS.find((c) => key === `reminder.channel.${c}`);
    if (!channel) return false;
    // Ask at the moment it is switched on, not hours later when the first
    // reminder fires and the user is not looking
    if (
      channel === ReminderChannel.SYSTEM &&
      value &&
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      void Notification.requestPermission().then(() => this.update());
    }
    const current = this.plugin.options.reminder.channels;
    // Rebuilt from REMINDER_CHANNELS rather than appended to, so the stored
    // order is always the declared one and a toggle cannot introduce a duplicate
    const next = value
      ? REMINDER_CHANNELS.filter((c) => c === channel || current.includes(c))
      : current.filter((c) => c !== channel);
    this.plugin.writeOptions(() => ({ reminder: { channels: next } }));
    return true;
  }

  /**
   * Read one control's value.
   *
   * Every control key is the dotted path of the setting it edits, so one
   * readPath call covers the whole page. The assertion stays here, in the one
   * place the framework hands out `unknown` anyway.
   */
  getControlValue(key: string): unknown {
    const synthetic = this.readSynthetic(key);
    return synthetic === undefined ? readPath(this.plugin.options, key) : synthetic;
  }

  /**
   * Persist one control's value.
   *
   * Each case owns whatever has to happen beyond the write itself — resizing
   * an open floating panel, showing or hiding it, re-evaluating the `visible`
   * predicate of a row further down the page.
   */
  setControlValue(key: string, value: unknown): void {
    // The synthetic keys persist through their own path, so they return before
    // the saveOptions at the bottom rather than falling through to it
    if (this.writeSynthetic(key, value)) return;
    switch (key) {
      case "appearance.layout":
        this.plugin.writeOptions(() => ({
          appearance: { layout: value as LayoutMode },
        }));
        break;
      case "appearance.pastTimeTransparent":
        this.plugin.writeOptions(() => ({
          appearance: { pastTimeTransparent: value as boolean },
        }));
        break;
      case "appearance.reduceTransparency":
        this.plugin.writeOptions(() => ({
          appearance: { reduceTransparency: value as boolean },
        }));
        break;
      case "appearance.uiStyle":
        this.plugin.writeOptions(() => ({
          appearance: { uiStyle: value as UiStyle },
        }));
        break;
      case "appearance.dotSize":
        this.plugin.writeOptions(() => ({
          appearance: { dotSize: value as DotSize },
        }));
        break;
      case "appearance.hoverPreview":
        this.plugin.writeOptions(() => ({
          appearance: { hoverPreview: value as boolean },
        }));
        break;
      case "appearance.toolbar.settings":
      case "appearance.toolbar.addEvent":
      case "appearance.toolbar.eventList":
      case "appearance.toolbar.jump":
      case "appearance.toolbar.legend":
      case "appearance.toolbar.theme": {
        const button = key.split(".")[2] as keyof ToolbarSetting;
        this.plugin.writeOptions(() => ({
          appearance: { toolbar: { [button]: toolbarPlacement(value, button) } },
        }));
        break;
      }
      case "appearance.weekColumn":
        this.plugin.writeOptions(() => ({
          appearance: {
            weekColumn: value === "show" || value === "hide" ? value : "auto",
          },
        }));
        break;
      case "appearance.weekStart":
        this.plugin.writeOptions(() => ({
          appearance: { weekStart: value === "sunday" ? "sunday" : "monday" },
        }));
        break;
      case "appearance.gridRows":
        this.plugin.writeOptions(() => ({
          appearance: { gridRows: value === "auto" ? "auto" : "fixed" },
        }));
        break;
      case "appearance.showOutsideDays":
        this.plugin.writeOptions(() => ({
          appearance: { showOutsideDays: value !== false },
        }));
        break;
      case "appearance.wheelNavigation":
        this.plugin.writeOptions(() => ({
          appearance: { wheelNavigation: value === true },
        }));
        break;
      case "appearance.taskProgress":
        this.plugin.writeOptions(() => ({ appearance: { taskProgress: value as boolean } }));
        break;
      case "appearance.followActiveNote":
        this.plugin.writeOptions(() => ({ appearance: { followActiveNote: value as boolean } }));
        break;
      case "appearance.dayPanel":
        this.plugin.writeOptions(() => ({ appearance: { dayPanel: value as boolean } }));
        break;
      case "appearance.upcoming":
        this.plugin.writeOptions(() => ({ appearance: { upcoming: value as boolean } }));
        break;
      case "appearance.upcomingRange":
        this.plugin.writeOptions(() => ({
          appearance: { upcomingRange: normalizeUpcomingRange(value) },
        }));
        break;
      case "appearance.upcomingLimit":
        this.plugin.writeOptions(() => ({
          appearance: { upcomingLimit: normalizeUpcomingLimit(Number(value)) },
        }));
        break;
      case "appearance.inlineReminders":
        this.plugin.writeOptions(() => ({
          appearance: { inlineReminders: value as boolean },
        }));
        break;
      case "appearance.readingViewEvents":
        this.plugin.writeOptions(() => ({
          appearance: { readingViewEvents: value as boolean },
        }));
        break;
      case "createConfirm":
        this.plugin.writeOptions(() => ({
          createConfirm: value === "pastOnly" || value === "never" ? value : "always",
        }));
        break;
      case "dayClickAction":
        this.plugin.writeOptions(() => ({
          dayClickAction: value === "select" ? "select" : "open",
        }));
        break;
      case "language":
        // Applied at once: the open calendars and the floating panel follow
        // the language store, and this page is drawn again in the new language
        this.plugin.writeOptions(() => ({ language: normalizeLanguage(value) }));
        setLanguagePreference(value);
        this.plugin.saveOptions();
        this.update();
        return;
      case "ribbonAction":
        this.plugin.writeOptions(() => ({
          ribbonAction:
            value === "sidebar" || value === "hidden" ? value : "floating",
        }));
        break;
      case "carryOverSource":
        // A top-level field, not "<section>.<field>", so the default below
        // cannot write it
        this.plugin.writeOptions(() => ({
          carryOverSource: value === "migrate" ? "migrate" : "keep",
        }));
        break;
      case "floatingWindow.width": {
        const width = Math.max(
          MIN_FLOATING_WIDTH,
          Number(value) || MIN_FLOATING_WIDTH
        );
        const height = Math.round(width * FLOATING_WINDOW_HEIGHT_RATIO);
        this.plugin.writeOptions(() => ({ floatingWindow: { width, height } }));
        // Apply straight away to an open panel; with none open this is just
        // written to the settings and takes effect next time it opens
        this.plugin.applyFloatingPanelSize(width, height);
        break;
      }
      default: {
        // Everything whose dotted path is exactly "<section>.<field>": the
        // per-granularity QuickAdd keys, and the event / reminder / daily-block
        // sections, which need no side effect beyond the write itself
        const [type, field] = key.split(".");
        this.plugin.writeOptions(() => ({ [type]: { [field]: value } }));
        // The choice field is only shown while QuickAdd is on for that
        // granularity, so its visible predicate has to be re-evaluated
        if (field === "useQuickAdd") this.refreshDomState();
        break;
      }
    }
    this.plugin.saveOptions();
  }

  hide() {
    this.plugin.saveOptions();
  }

  /**
   * Read one setting by dotted path.
   *
   * The caller names the type it expects. That keeps the single unavoidable
   * assertion here, in one place, instead of letting an `any` leak out into
   * every predicate on the page.
   */
  getSetting<T>(path: string): T {
    return readPath(this.plugin.options, path) as T;
  }

  /**
   * Mount a React component into a settings row and unmount it with the row.
   *
   * The returned cleanup is what the declarative renderer calls before it
   * tears the row down. Unmounting is deferred by a tick: React refuses to
   * unmount a root while it is still rendering, and the teardown can be
   * triggered from inside a render pass.
   *
   * The root gets a host element of its own rather than the row. update()
   * reuses the row element, and the next render empties it before the
   * deferred unmount runs; with the root on the row itself, React then tried
   * to remove nodes that empty() had already removed (NotFoundError). Emptying
   * now detaches the old host whole, and the old root tears down inside it.
   */
  private renderReact(el: HTMLElement, node: ReactNode): () => void {
    const host = el.createDiv({ cls: "otc-react-host" });
    const root = createRoot(host);
    root.render(node);
    return () => {
      window.setTimeout(() => root.unmount(), 0);
    };
  }

  /** The page header: the plugin mark, its name and one line about it */
  private hero(): SettingGroupItem {
    return {
      name: t("settings.heroTitle"),
      desc: t("settings.heroSubtitle"),
      // Rendered as the page's own header, not as a setting anyone can search for
      searchable: false,
      render: (setting: Setting) => {
        const el = setting.settingEl;
        el.empty();
        el.addClass("otc-hero");
        setIcon(el.createDiv({ cls: "otc-hero-mark" }), "calendar-days");
        const text = el.createDiv();
        text.createDiv({ cls: "otc-hero-title", text: t("settings.heroTitle") });
        text.createDiv({
          cls: "otc-hero-subtitle",
          text: t("settings.heroSubtitle"),
        });
      },
    };
  }

  /**
   * A card's header row: icon, title, subtitle.
   *
   * A group only carries a plain `heading` string, which has nowhere to put
   * the icon or the subtitle, so the header is a rendered row at the top of
   * the group instead. It is excluded from search: the settings inside the
   * card are what a user searches for, and the card title would only return a
   * row with nothing to change on it.
   */
  private cardHead(
    icon: string,
    title: string,
    subtitle: string
  ): SettingGroupItem {
    return {
      name: title,
      desc: subtitle,
      searchable: false,
      render: (setting: Setting) => {
        const el = setting.settingEl;
        el.empty();
        el.addClass("otc-card-head");
        setIcon(el.createDiv({ cls: "otc-card-icon" }), icon);
        const text = el.createDiv({ cls: "otc-card-head-text" });
        text.createDiv({ cls: "otc-card-title", text: title });
        text.createDiv({ cls: "otc-card-subtitle", text: subtitle });
      },
    };
  }

  /** A paragraph of explanation sitting between the rows of a card */
  private paragraph(
    name: string,
    build: (el: HTMLElement) => void
  ): SettingGroupItem {
    return {
      name,
      searchable: false,
      render: (setting: Setting) => {
        const el = setting.settingEl;
        el.empty();
        el.addClass("otc-card-note");
        build(el.createEl("p", { cls: "setting-item-description" }));
      },
    };
  }

  /**
   * One line under the reduce-transparency switch saying whether the system's
   * own preference is already making the glass styles solid, kept current while
   * the page is open (the user can change the OS setting without closing it).
   */
  private transparencyStatus(): SettingGroupItem {
    const QUERIES = ["(prefers-reduced-transparency: reduce)", "(prefers-contrast: more)"];
    return {
      name: t("settings.transparencyStatusOff"),
      searchable: false,
      render: (setting: Setting) => {
        const el = setting.settingEl;
        el.empty();
        el.addClass("otc-card-note");
        const text = el.createEl("p", { cls: "setting-item-description" });
        const win = el.ownerDocument.defaultView ?? window;
        const lists = QUERIES.map((query) => win.matchMedia(query));
        const refresh = () =>
          text.setText(
            lists.some((list) => list.matches)
              ? t("settings.transparencyStatusOn")
              : t("settings.transparencyStatusOff")
          );
        refresh();
        lists.forEach((list) => list.addEventListener("change", refresh));
        return () => lists.forEach((list) => list.removeEventListener("change", refresh));
      },
    };
  }

  private appearanceGroup(): SettingDefinitionItem {
    return {
      type: "group",
      cls: "otc-card",
      items: [
        this.cardHead(
          "palette",
          t("settings.appearanceCardTitle"),
          t("settings.appearanceCardSubtitle")
        ),
        {
          name: t("settings.layoutName"),
          desc: t("settings.layoutDesc"),
          control: {
            type: "dropdown",
            key: "appearance.layout",
            options: {
              [LayoutMode.Normal]: t("settings.layoutNormal"),
              [LayoutMode.Small]: t("settings.layoutCompact"),
            },
          },
        },
        {
          name: t("settings.uiStyleName"),
          desc: t("settings.uiStyleDesc"),
          // Drawn by React: three cards with a live sample each, below a
          // title row, instead of a bare dropdown of names
          render: (setting: Setting) => {
            const el = setting.settingEl;
            el.empty();
            el.addClass("otc-style-picker-item");
            return this.renderReact(
              el,
              <UiStyleCards
                title={t("settings.uiStyleName")}
                subTitle={t("settings.uiStyleDesc")}
                onChange={(style) => {
                  this.setControlValue("appearance.uiStyle", style);
                  this.plugin.saveOptions();
                }}
              />
            );
          },
        },
        {
          name: t("settings.reduceTransparencyName"),
          desc: t("settings.reduceTransparencyDesc"),
          control: { type: "toggle", key: "appearance.reduceTransparency" },
        },
        this.transparencyStatus(),
        {
          name: t("settings.dotSizeName"),
          desc: t("settings.dotSizeDesc"),
          control: {
            type: "dropdown",
            key: "appearance.dotSize",
            options: {
              [DotSize.Small]: t("settings.dotSizeSmall"),
              [DotSize.Medium]: t("settings.dotSizeMedium"),
              [DotSize.Large]: t("settings.dotSizeLarge"),
            },
          },
        },
        {
          name: t("settings.pastTransparentName"),
          desc: t("settings.pastTransparentDesc"),
          control: { type: "toggle", key: "appearance.pastTimeTransparent" },
        },
        ...TOOLBAR_BUTTONS.map((button) => ({
          name: t(TOOLBAR_LABELS[button]),
          desc: t("settings.toolbarButtonDesc"),
          control: {
            type: "dropdown" as const,
            key: `appearance.toolbar.${button}`,
            options: {
              bar: t("settings.toolbarPlaceBar"),
              menu: t("settings.toolbarPlaceMenu"),
              hidden: t("settings.toolbarPlaceHidden"),
            },
          },
        })),
        {
          name: t("settings.weekColumnName"),
          desc: t("settings.weekColumnDesc"),
          control: {
            type: "dropdown",
            key: "appearance.weekColumn",
            options: {
              auto: t("settings.weekColumnAuto"),
              show: t("settings.weekColumnShow"),
              hide: t("settings.weekColumnHide"),
            },
          },
        },
        {
          name: t("settings.weekStartName"),
          desc: t("settings.weekStartDesc"),
          control: {
            type: "dropdown",
            key: "appearance.weekStart",
            options: {
              monday: t("settings.weekStartMonday"),
              sunday: t("settings.weekStartSunday"),
            },
          },
        },
        {
          name: t("settings.gridRowsName"),
          desc: t("settings.gridRowsDesc"),
          control: {
            type: "dropdown",
            key: "appearance.gridRows",
            options: {
              fixed: t("settings.gridRowsFixed"),
              auto: t("settings.gridRowsAuto"),
            },
          },
        },
        {
          name: t("settings.showOutsideDaysName"),
          desc: t("settings.showOutsideDaysDesc"),
          control: { type: "toggle", key: "appearance.showOutsideDays" },
        },
        {
          name: t("settings.wheelNavName"),
          desc: t("settings.wheelNavDesc"),
          control: { type: "toggle", key: "appearance.wheelNavigation" },
        },
        {
          name: t("settings.taskProgressName"),
          desc: t("settings.taskProgressDesc"),
          control: { type: "toggle", key: "appearance.taskProgress" },
        },
        {
          name: t("settings.followActiveNoteName"),
          desc: t("settings.followActiveNoteDesc"),
          control: { type: "toggle", key: "appearance.followActiveNote" },
        },
        {
          name: t("settings.dayPanelName"),
          desc: t("settings.dayPanelDesc"),
          control: { type: "toggle", key: "appearance.dayPanel" },
        },
        {
          name: t("settings.upcomingName"),
          desc: t("settings.upcomingDesc"),
          control: { type: "toggle", key: "appearance.upcoming" },
        },
        {
          name: t("settings.upcomingRangeName"),
          desc: t("settings.upcomingRangeDesc"),
          control: {
            type: "dropdown",
            key: "appearance.upcomingRange",
            options: {
              "7d": t("settings.upcomingRange7d"),
              "30d": t("settings.upcomingRange30d"),
              year: t("settings.upcomingRangeYear"),
            },
          },
        },
        {
          name: t("settings.upcomingLimitName"),
          desc: t("settings.upcomingLimitDesc"),
          control: { type: "number", key: "appearance.upcomingLimit", min: 0 },
        },
        {
          name: t("settings.inlineRemindersName"),
          desc: t("settings.inlineRemindersDesc"),
          control: { type: "toggle", key: "appearance.inlineReminders" },
        },
        {
          name: t("settings.hoverPreviewName"),
          desc: t("settings.hoverPreviewDesc"),
          control: { type: "toggle", key: "appearance.hoverPreview" },
        },
        {
          name: t("settings.readingViewEventsName"),
          desc: t("settings.readingViewEventsDesc"),
          control: { type: "toggle", key: "appearance.readingViewEvents" },
        },
      ],
    };
  }

  private floatingGroup(): SettingDefinitionItem {
    return {
      type: "group",
      cls: "otc-card",
      items: [
        this.cardHead(
          "picture-in-picture",
          t("settings.floatingCardTitle"),
          t("settings.floatingDesc")
        ),
        {
          name: t("settings.ribbonActionName"),
          desc: t("settings.ribbonActionDesc"),
          control: {
            type: "dropdown",
            key: "ribbonAction",
            options: {
              floating: t("settings.ribbonFloating"),
              sidebar: t("settings.ribbonSidebar"),
              hidden: t("settings.ribbonHidden"),
            },
          },
        },
        {
          name: t("settings.floatingVisibleName"),
          desc: t("settings.floatingDesc"),
          control: { type: "toggle", key: "floatingWindow.visible" },
        },
        {
          name: t("settings.floatingWidthName"),
          desc: t("settings.floatingWidthDesc"),
          control: {
            type: "number",
            key: "floatingWindow.width",
            min: MIN_FLOATING_WIDTH,
          },
        },
      ],
    };
  }

  /** The language card, first on the page: the choice and what a change leaves for a reload. */
  private languageGroup(): SettingDefinitionItem {
    return {
      type: "group",
      cls: "otc-card",
      items: [
        this.cardHead(
          "languages",
          t("settings.languageCardTitle"),
          t("settings.languageCardSubtitle")
        ),
        {
          name: t("settings.languageName"),
          desc: t("settings.languageDesc"),
          control: {
            type: "dropdown",
            key: "language",
            options: {
              auto: t("settings.languageAuto"),
              "zh-TW": t("settings.languageZhTw"),
              en: t("settings.languageEn"),
            },
          },
        },
        this.paragraph(t("settings.languageReloadNote"), (el) => {
          el.setText(t("settings.languageReloadNote"));
        }),
      ],
    };
  }

  private holidayGroup(): SettingDefinitionItem {
    return {
      type: "group",
      cls: "otc-card",
      items: [
        this.cardHead(
          "calendar-check",
          t("settings.holidayCardTitle"),
          t("settings.holidayCardSubtitle")
        ),
        this.paragraph(t("settings.holidayCardSubtitle"), (el) => {
          el.setText(
            t("settings.holidayIntro", {
              latestYear: LATEST_OFFICIAL_YEAR,
              nextYear: LATEST_OFFICIAL_YEAR + 1,
            })
          );
        }),
        {
          name: t("settings.holidayOverrideTitle"),
          desc: t("settings.holidayOverrideSubtitle"),
          // The title and description are drawn by React: the row is emptied
          // completely and the component lays itself out, which is what allows
          // the toolbar buttons to sit at the right of the title row and the
          // editor to take the full width of the row.
          render: (setting: Setting) => {
            const el = setting.settingEl;
            el.empty();
            el.addClass("otc-holiday-override-item");
            return this.renderReact(
              el,
              <HolidayOverrideInput
                title={t("settings.holidayOverrideTitle")}
                subTitle={t("settings.holidayOverrideSubtitle")}
                value={this.getSetting<Record<number, RocHolidayEntry[]>>(
                  "holidayOverrides"
                )}
                onChange={(value) => {
                  // Replace semantics: assign the whole thing, which is exactly
                  // what writeOptions' merge is not allowed to do
                  this.plugin.writeHolidayOverrides(value);
                  this.plugin.saveOptions();
                }}
              />
            );
          },
        },
      ],
    };
  }

  private eventsGroup(): SettingDefinitionItem {
    return {
      type: "group",
      cls: "otc-card",
      items: [
        this.cardHead(
          "calendar-plus",
          t("settings.eventsCardTitle"),
          t("settings.eventsCardSubtitle")
        ),
        {
          name: t("settings.reminderColorName"),
          desc: t("settings.reminderColorDesc"),
          control: { type: "color", key: "eventDefaults.reminderColor" },
        },
        {
          name: t("settings.eventColorName"),
          desc: t("settings.eventColorDesc"),
          control: { type: "color", key: "eventDefaults.eventColor" },
        },
        {
          name: t("settings.markSourceLineName"),
          desc: t("settings.markSourceLineDesc"),
          control: { type: "toggle", key: "eventDefaults.markSourceLine" },
        },
        {
          name: t("settings.reminderEnabledName"),
          desc: t("settings.reminderEnabledDesc"),
          control: { type: "toggle", key: "reminder.enabled" },
        },
        {
          // The same native time input as the quick-add dialog
          name: t("settings.reminderTimeName"),
          desc: t("settings.reminderTimeDesc"),
          render: (setting: Setting) => {
            setting
              .setName(t("settings.reminderTimeName"))
              .setDesc(t("settings.reminderTimeDesc"))
              .addText((text) => {
                text.inputEl.type = "time";
                text.setValue(this.plugin.options.reminder.defaultTime).onChange((value) => {
                  if (!TIME_PATTERN.test(value.trim())) return;
                  this.plugin.writeOptions(() => ({ reminder: { defaultTime: value.trim() } }));
                  this.plugin.saveOptions();
                });
              });
          },
        },
        {
          // The same ticks-plus-custom picker as the quick-add dialog
          name: t("settings.reminderOffsetsName"),
          desc: t("settings.reminderOffsetsDesc"),
          render: (setting: Setting) => {
            setting
              .setName(t("settings.reminderOffsetsName"))
              .setDesc(t("settings.reminderOffsetsDesc"));
            buildOffsetPicker(
              setting.controlEl,
              this.plugin.options.reminder.defaultOffsets,
              (offsets) => {
                // Nothing ticked and nothing typed is not a rule that can fire
                if (!offsets || offsets.length === 0) return;
                this.plugin.writeOptions(() => ({ reminder: { defaultOffsets: offsets } }));
                this.plugin.saveOptions();
              }
            );
          },
        },
        ...REMINDER_CHANNELS.map((channel) => ({
          name: t(CHANNEL_LABELS[channel].name),
          desc: t(CHANNEL_LABELS[channel].desc),
          control: {
            type: "toggle" as const,
            key: `reminder.channel.${channel}`,
          },
        })),
        {
          name: t("settings.systemStatusName"),
          searchable: false,
          render: (setting: Setting) => {
            const status = systemNotificationStatus();
            setting
              .setName(t("settings.systemStatusName"))
              .setDesc(t(SYSTEM_STATUS_LABELS[status]));
            setting.settingEl.toggleClass("otc-system-denied", status === "denied");
            if (status === "unsupported") return;
            setting.addButton((button) =>
              button.setButtonText(t("settings.systemTest")).onClick(() => {
                if (Notification.permission === "granted") {
                  new Notification(t("settings.systemTestTitle"), {
                    body: t("settings.systemTestBody"),
                  });
                  return;
                }
                void Notification.requestPermission().then(() => this.update());
              })
            );
          },
        },
        {
          name: t("settings.snoozeName"),
          desc: t("settings.snoozeDesc"),
          control: { type: "number", key: "reminder.snoozeMinutes", min: 1 },
        },
        {
          name: t("settings.carryOverName"),
          desc: t("settings.carryOverDesc"),
          control: {
            type: "dropdown",
            key: "carryOverSource",
            options: {
              keep: t("settings.carryOverKeep"),
              migrate: t("settings.carryOverMigrate"),
            },
          },
        },
        {
          name: t("settings.protocolDirectAddName"),
          desc: t("settings.protocolDirectAddDesc"),
          control: { type: "toggle", key: "protocol.allowDirectAdd" },
        },
      ],
    };
  }

  /**
   * The events themselves.
   *
   * A plain group whose rows are drawn by hand, not Obsidian 1.13's `type:
   * "list"`. The list looked like the right tool — it brings add, delete and
   * drag-to-reorder for free — but its renderer draws nothing for rows that
   * carry an `action` instead of a `control`: the definitions came back with
   * every entry present and the page still showed the empty state. Rendering
   * the rows here costs two buttons and removes the guesswork.
   */
  private eventListGroup(): SettingDefinitionItem {
    const events = readEvents();
    return {
      type: "group",
      cls: "otc-card",
      items: [
        {
          name: t("settings.eventListTitle"),
          searchable: false,
          render: (setting: Setting) => {
            setting.setName(t("settings.eventListTitle")).setHeading();
            setting.addButton((button) =>
              button
                .setButtonText(t("settings.eventListAdd"))
                .setCta()
                .onClick(() => openQuickAddEvent(this.app))
            );
          },
        },
        ...(events.length === 0
          ? [
              {
                name: t("settings.eventListEmpty"),
                searchable: false,
                render: (setting: Setting) => {
                  const el = setting.settingEl;
                  el.empty();
                  el.addClass("otc-card-note");
                  el.createEl("p", {
                    cls: "setting-item-description",
                    text: t("settings.eventListEmpty"),
                  });
                },
              },
            ]
          : events.map((event) => this.eventRow(event))),
      ],
    };
  }

  /**
   * One event: its title and a summary, with edit and delete beside them.
   *
   * Clicking edit opens the dialog that created the entry rather than a second
   * one built out of settings rows — every field is the same, and the
   * natural-language box is as useful for changing a date as for setting one.
   */
  private eventRow(event: CalendarEvent): SettingGroupItem {
    const range =
      event.start === event.end
        ? event.start
        : t("event.dateRange", { start: event.start, end: event.end });
    return {
      name: event.title,
      desc: `${range} · ${formatReminderSummary(event.reminder)}`,
      render: (setting: Setting) => {
        setting
          .setName(event.title)
          .setDesc(`${range} · ${formatReminderSummary(event.reminder)}`)
          .addExtraButton((button) =>
            button
              .setIcon("pencil")
              .setTooltip(t("settings.eventEditAction"))
              .onClick(() => openEditEvent(this.app, event))
          )
          .addExtraButton((button) =>
            button
              .setIcon("trash-2")
              .setTooltip(t("settings.eventDeleteAction"))
              .onClick(() => {
                void removeEvent(this.app, event.id).then(() => this.update());
              })
          );
        // The colour is the one thing a row cannot say in words, and it is what
        // the user is looking for when matching a row to a bar on the calendar
        setting.nameEl.prepend(
          createSpan({ cls: "otc-event-swatch", attr: { style: "" } })
        );
        (setting.nameEl.firstElementChild as HTMLElement).style.setProperty(
          "--otc-event-color",
          resolveEventColor(event, this.plugin.options.categories)
        );
      },
    };
  }

  /** Replace the category list and save: the one write every category row goes through. */
  private writeCategories(next: Category[]): void {
    this.plugin.writeOptions(() => ({ categories: next }));
    this.plugin.saveOptions();
  }

  /** Change one category in place, looked up by id at the moment of the change. */
  private patchCategory(id: string, patch: Partial<Omit<Category, "id">>): void {
    this.writeCategories(
      this.plugin.options.categories.map((c) => (c.id === id ? { ...c, ...patch } : c))
    );
  }

  /** Move a category one place up or down the list. */
  private moveCategory(id: string, delta: -1 | 1): void {
    const list = [...this.plugin.options.categories];
    const from = list.findIndex((c) => c.id === id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= list.length) return;
    [list[from], list[to]] = [list[to], list[from]];
    this.writeCategories(list);
    this.update();
  }

  /**
   * Delete a category after saying how many entries it will touch. Its entries
   * keep the colour it has now and become uncategorised (their notes are
   * updated); if any of those writes fails the category stays.
   */
  private confirmDeleteCategory(category: Category): void {
    const finish = async (): Promise<void> => {
      const released = await releaseCategoryEntries(this.app, category);
      if (!released) return;
      // A hidden deleted category would leave a dead id behind in the filter
      this.plugin.writeOptions(() => ({
        hiddenCategories: this.plugin.options.hiddenCategories.filter((k) => k !== category.id),
      }));
      this.writeCategories(this.plugin.options.categories.filter((c) => c.id !== category.id));
      this.update();
    };
    const count = entriesInCategory(category.id).length;
    if (count === 0) {
      void finish();
      return;
    }
    createConfirmationDialog({
      ctx: this.app,
      title: t("settings.categoryDeleteTitle"),
      text: t("settings.categoryDeleteText", { name: category.name, count }),
      cta: t("settings.eventDeleteAction"),
      onAccept: finish,
    });
  }

  /**
   * The categories card: a name and a colour each, in the order entries list
   * them, with reorder and delete beside them.
   */
  private categoriesGroup(): SettingDefinitionItem {
    const categories = this.plugin.options.categories;
    return {
      type: "group",
      cls: "otc-card",
      items: [
        this.cardHead(
          "tags",
          t("settings.categoriesCardTitle"),
          t("settings.categoriesCardSubtitle")
        ),
        ...(categories.length === 0
          ? [
              this.paragraph(t("settings.categoriesEmpty"), (el) => {
                el.setText(t("settings.categoriesEmpty"));
              }),
            ]
          : categories.map((category, index) => ({
              name: category.name,
              render: (setting: Setting) => {
                setting.settingEl.addClass("otc-category-row");
                setting.setName(t("settings.categoryRowName", { n: index + 1 }));
                setting.addText((text) => {
                  text.inputEl.setAttr("aria-label", t("settings.categoryNameLabel"));
                  text.inputEl.maxLength = CATEGORY_NAME_MAX;
                  text
                    .setPlaceholder(t("settings.categoryNamePlaceholder"))
                    .setValue(category.name)
                    .onChange((value) => {
                      // An empty name is not saved; the previous one stays
                      const name = value.replace(/\s+/g, " ").trim();
                      if (name) this.patchCategory(category.id, { name });
                    });
                });
                setting.addColorPicker((picker) =>
                  picker.setValue(category.color).onChange((color) =>
                    this.patchCategory(category.id, { color })
                  )
                );
                setting.addExtraButton((button) =>
                  button
                    .setIcon("chevron-up")
                    .setTooltip(t("settings.categoryMoveUp"))
                    .setDisabled(index === 0)
                    .onClick(() => this.moveCategory(category.id, -1))
                );
                setting.addExtraButton((button) =>
                  button
                    .setIcon("chevron-down")
                    .setTooltip(t("settings.categoryMoveDown"))
                    .setDisabled(index === categories.length - 1)
                    .onClick(() => this.moveCategory(category.id, 1))
                );
                setting.addExtraButton((button) =>
                  button
                    .setIcon("trash-2")
                    .setTooltip(t("settings.categoryDelete"))
                    .onClick(() => this.confirmDeleteCategory(category))
                );
                // The name field keeps the control track to itself, so it is
                // as wide as every other field on the page; the swatch and the
                // icon buttons get their own column in front of it
                const tools = setting.settingEl.createDiv({ cls: "otc-category-tools" });
                setting.controlEl
                  .querySelectorAll(':scope > input[type="color"], :scope > .clickable-icon')
                  .forEach((el) => tools.appendChild(el));
                setting.settingEl.insertBefore(tools, setting.controlEl);
              },
            }))),
        {
          name: t("settings.categoryAdd"),
          searchable: false,
          render: (setting: Setting) => {
            setting.setName(t("settings.categoryAdd")).addButton((button) =>
              button
                .setButtonText(t("settings.categoryAdd"))
                .setCta()
                .onClick(() => {
                  const list = this.plugin.options.categories;
                  this.writeCategories([
                    ...list,
                    {
                      id: newCategoryId(list),
                      name: t("settings.categoryNewName", { n: list.length + 1 }),
                      color: CATEGORY_PALETTE[list.length % CATEGORY_PALETTE.length],
                    },
                  ]);
                  this.update();
                })
            );
          },
        },
      ],
    };
  }

  /** Write part of the push settings and save. */
  private writePush(patch: Partial<MacosPushSetting>): void {
    this.plugin.writeOptions(() => ({ macosPush: patch }));
    this.plugin.saveOptions();
  }

  private pushStatusLine(): string {
    const status = pushStatusStore.read();
    if (status.state === "running") return t("settings.pushStatusRunning");
    if (status.state === "ok") return t("settings.pushStatusOk", { count: status.pushed, at: status.at });
    if (status.state === "unauthorized") return t("settings.pushStatusUnauthorized");
    if (status.state === "idle") return t("settings.pushStatusIdle");
    return t("settings.pushStatusFailed");
  }

  /**
   * The push card: copy the user's own entries into one Calendar app calendar.
   * Off until the user picks a calendar and confirms what the first push sends.
   */
  private pushGroup(): SettingDefinitionItem {
    const cfg = normalizeMacosPush(this.plugin.options.macosPush);
    const names = macCalendarListStore.read().names;
    const choices = [...new Set([...(cfg.calendar ? [cfg.calendar] : []), ...names])];
    return {
      type: "group",
      cls: "otc-card",
      items: [
        this.cardHead("upload", t("settings.pushCardTitle"), t("settings.pushCardSubtitle")),
        {
          name: t("settings.pushCalendarName"),
          searchable: false,
          render: (setting: Setting) => {
            setting.setName(t("settings.pushCalendarName")).setDesc(t("settings.pushCalendarDesc"));
            setting.addExtraButton((button) =>
              button
                .setIcon("refresh-cw")
                .setTooltip(t("settings.externalRefresh"))
                .onClick(() => {
                  void refreshMacCalendarList();
                })
            );
            setting.addDropdown((dropdown) => {
              dropdown.addOption("", t("settings.pushCalendarNone"));
              for (const name of choices) dropdown.addOption(name, name);
              dropdown.setValue(cfg.calendar);
              dropdown.setDisabled(cfg.enabled);
              dropdown.onChange((value) => {
                // A new target starts from nothing: what was pushed elsewhere is not tracked any more
                this.writePush({ calendar: value, confirmed: false, mapping: [] });
              });
            });
          },
        },
        {
          name: t("settings.pushToggleName"),
          searchable: false,
          render: (setting: Setting) => {
            setting.setName(t("settings.pushToggleName")).setDesc(t("settings.pushToggleDesc"));
            setting.addToggle((toggle) =>
              toggle.setValue(cfg.enabled).onChange((on) => {
                if (!on) {
                  this.writePush({ enabled: false });
                  return;
                }
                toggle.setValue(false);
                if (cfg.calendar === "") {
                  new Notice(t("settings.pushNeedCalendar"));
                  return;
                }
                createConfirmationDialog({
                  ctx: this.app,
                  title: t("settings.pushConfirmTitle"),
                  text: t("settings.pushConfirmText", { count: countToPush(), calendar: cfg.calendar }),
                  cta: t("settings.pushConfirmCta"),
                  onAccept: async () => {
                    this.writePush({ enabled: true, confirmed: true });
                    await getPusher()?.run();
                  },
                });
              })
            );
          },
        },
        this.paragraph(this.pushStatusLine(), (el) => el.setText(this.pushStatusLine())),
        {
          name: t("settings.pushAgain"),
          searchable: false,
          render: (setting: Setting) => {
            setting.setName(t("settings.pushAgain")).setDesc(t("settings.pushAgainDesc"));
            setting.addButton((button) =>
              button
                .setButtonText(t("settings.pushAgain"))
                .setDisabled(!cfg.enabled)
                .onClick(() => {
                  void getPusher()?.run({ all: true });
                })
            );
          },
        },
        {
          name: t("settings.pushRemove"),
          searchable: false,
          render: (setting: Setting) => {
            setting.setName(t("settings.pushRemove")).setDesc(t("settings.pushRemoveDesc"));
            setting.addButton((button) =>
              button
                .setButtonText(t("settings.pushRemove"))
                .setDestructive()
                .setDisabled(cfg.calendar === "")
                .onClick(() =>
                  createConfirmationDialog({
                    ctx: this.app,
                    title: t("settings.pushRemoveTitle"),
                    text: t("settings.pushRemoveText", { calendar: cfg.calendar }),
                    cta: t("settings.pushRemoveCta"),
                    onAccept: async () => {
                      // Off first, so nothing is pushed straight back
                      this.writePush({ enabled: false });
                      const removed = (await getPusher()?.removeAll()) ?? 0;
                      new Notice(t("settings.pushRemoved", { count: removed }));
                    },
                  })
                )
            );
          },
        },
      ],
    };
  }

  /** Replace the external calendar list and save: the one write every source row goes through. */
  private writeExternal(next: ExternalCalendarSetting[]): void {
    this.plugin.writeOptions(() => ({ externalCalendars: next }));
    this.plugin.saveOptions();
  }

  private patchExternal(id: string, patch: Partial<Omit<ExternalCalendarSetting, "id" | "kind">>): void {
    this.writeExternal(
      this.plugin.options.externalCalendars.map((c) => (c.id === id ? { ...c, ...patch } : c))
    );
  }

  /** The line under a source's name: where it reads from, and how that is going. */
  private externalDescription(config: ExternalCalendarSetting): string {
    const status: ExternalStatus | undefined = externalStatusStore.read()[config.id];
    let state: string;
    if (!config.enabled) state = t("settings.externalStatusOff");
    else if (!status || status.state === "loading") state = t("settings.externalStatusLoading");
    else if (status.state === "ok") state = t("settings.externalStatusOk", { count: status.count });
    else if (status.state === "missing") state = t("settings.externalStatusMissing");
    else if (status.state === "unauthorized") state = t("settings.externalStatusUnauthorized");
    else if (status.state === "unavailable") state = t("settings.externalStatusUnavailable");
    else state = t("settings.externalStatusUnreadable");
    return [config.path, state].filter(Boolean).join(" · ");
  }

  /**
   * The external calendars card: read-only sources shown beside the user's own
   * entries. A row has the same shape as a category row (a name field that owns
   * the control track, with the colour, show/hide and remove buttons in a column
   * in front of it), so its field is as wide as every other field on the page.
   */
  private externalGroup(): SettingDefinitionItem {
    const sources = this.plugin.options.externalCalendars;
    return {
      type: "group",
      cls: "otc-card",
      items: [
        this.cardHead(
          "calendar-range",
          t("settings.externalCardTitle"),
          t("settings.externalCardSubtitle")
        ),
        ...(sources.length === 0
          ? [
              this.paragraph(t("settings.externalEmpty"), (el) => {
                el.setText(t("settings.externalEmpty"));
              }),
            ]
          : sources.map((config) => ({
              name: config.name,
              render: (setting: Setting) => {
                setting.settingEl.addClass("otc-category-row");
                setting.setName(t(config.kind === "macos" ? "settings.externalMacRowName" : "settings.externalRowName"));
                setting.setDesc(this.externalDescription(config));
                setting.addText((text) => {
                  text.inputEl.setAttr("aria-label", t("settings.externalNameLabel"));
                  text.inputEl.maxLength = 60;
                  text
                    .setPlaceholder(t("settings.categoryNamePlaceholder"))
                    .setValue(config.name)
                    .onChange((value) => {
                      const name = value.replace(/\s+/g, " ").trim();
                      if (name) this.patchExternal(config.id, { name });
                    });
                });
                setting.addColorPicker((picker) =>
                  picker.setValue(config.color).onChange((color) =>
                    this.patchExternal(config.id, { color })
                  )
                );
                if (config.kind === "macos" && macosBridgeAvailable()) {
                  setting.addExtraButton((button) =>
                    button
                      .setIcon("refresh-cw")
                      .setTooltip(t("settings.externalRefresh"))
                      .onClick(() => {
                        void refreshMacCalendarList(config.id);
                      })
                  );
                }
                setting.addExtraButton((button) =>
                  button
                    .setIcon(config.enabled ? "eye" : "eye-off")
                    .setTooltip(t(config.enabled ? "settings.externalHide" : "settings.externalShow"))
                    .onClick(() => {
                      this.patchExternal(config.id, { enabled: !config.enabled });
                      this.update();
                    })
                );
                setting.addExtraButton((button) =>
                  button
                    .setIcon("trash-2")
                    .setTooltip(t("settings.externalRemove"))
                    .onClick(() => {
                      this.writeExternal(
                        this.plugin.options.externalCalendars.filter((c) => c.id !== config.id)
                      );
                      this.update();
                    })
                );
                const tools = setting.settingEl.createDiv({ cls: "otc-category-tools" });
                setting.controlEl
                  .querySelectorAll(':scope > input[type="color"], :scope > .clickable-icon')
                  .forEach((el) => tools.appendChild(el));
                setting.settingEl.insertBefore(tools, setting.controlEl);
              },
            }))),
        ...this.macosCalendarRows(),
        ...(macosBridgeAvailable() && !sources.some((c) => c.kind === "macos")
          ? [
              {
                name: t("settings.externalAddMac"),
                searchable: false,
                render: (setting: Setting) => {
                  setting
                    .setName(t("settings.externalAddMac"))
                    .setDesc(t("settings.externalAddMacDesc"))
                    .addButton((button) =>
                      button.setButtonText(t("settings.externalAddMac")).onClick(() =>
                        createConfirmationDialog({
                          ctx: this.app,
                          title: t("settings.externalMacConfirmTitle"),
                          text: t("settings.externalMacConfirmText"),
                          cta: t("settings.externalMacConfirmCta"),
                          onAccept: async () => {
                            const list = this.plugin.options.externalCalendars;
                            const id = crypto.randomUUID();
                            this.writeExternal([
                              ...list,
                              {
                                id,
                                kind: "macos",
                                name: t("settings.externalMacRowName"),
                                color: CATEGORY_PALETTE[list.length % CATEGORY_PALETTE.length],
                                enabled: true,
                                calendars: [],
                              },
                            ]);
                            this.update();
                            // The first ask: this is where macOS shows its permission prompt
                            await refreshMacCalendarList(id);
                          },
                        })
                      )
                    );
                },
              },
            ]
          : []),
        {
          name: t("settings.externalAddFile"),
          searchable: false,
          render: (setting: Setting) => {
            setting
              .setName(t("settings.externalAddFile"))
              .setDesc(t("settings.externalAddFileDesc"))
              .addButton((button) =>
                button
                  .setButtonText(t("settings.externalAddFile"))
                  .setCta()
                  .onClick(() => {
                    const files = this.app.vault
                      .getFiles()
                      .filter((f) => f.extension.toLowerCase() === "ics");
                    if (files.length === 0) {
                      new Notice(t("import.noFiles"));
                      return;
                    }
                    new IcsFilePicker(this.app, files, (file) => {
                      const list = this.plugin.options.externalCalendars;
                      this.writeExternal([
                        ...list,
                        {
                          id: crypto.randomUUID(),
                          kind: "file",
                          name: file.basename,
                          color: CATEGORY_PALETTE[list.length % CATEGORY_PALETTE.length],
                          enabled: true,
                          path: file.path,
                        },
                      ]);
                      this.update();
                    }).open();
                  })
              );
          },
        },
      ],
    };
  }

  /**
   * The calendars of the Calendar app as toggles, under the macOS source's row;
   * or why there are none (not asked yet, access refused).
   */
  private macosCalendarRows(): SettingGroupItem[] {
    const source = this.plugin.options.externalCalendars.find((c) => c.kind === "macos");
    if (!source || !macosBridgeAvailable()) return [];
    const list = macCalendarListStore.read();
    const status = externalStatusStore.read()[source.id];
    const refused = list.state === "unauthorized" || status?.state === "unauthorized";
    const rows: SettingGroupItem[] = [];
    if (refused) rows.push(this.paragraph(t("settings.externalMacHelp"), (el) => el.setText(t("settings.externalMacHelp"))));
    if (list.names.length === 0) {
      if (!refused) {
        rows.push(this.paragraph(t("settings.externalMacNone"), (el) => el.setText(t("settings.externalMacNone"))));
      }
      return rows;
    }
    rows.push({
      name: t("settings.externalMacCalendars"),
      searchable: false,
      render: (setting: Setting) => {
        setting.setName(t("settings.externalMacCalendars")).setHeading();
      },
    });
    for (const name of list.names) {
      rows.push({
        name,
        searchable: false,
        render: (setting: Setting) => {
          setting.setName(name).addToggle((toggle) =>
            toggle.setValue((source.calendars ?? []).includes(name)).onChange((on) => {
              const current = this.plugin.options.externalCalendars.find((c) => c.id === source.id);
              const held = new Set(current?.calendars ?? []);
              if (on) held.add(name);
              else held.delete(name);
              this.patchExternal(source.id, { calendars: [...held] });
            })
          );
        },
      });
    }
    return rows;
  }

  /** The QuickAdd rows for one granularity, plus its heading */
  private noteItems(noteConfigItem: NoteConfigItem): SettingGroupItem[] {
    const { key } = noteConfigItem;
    return [
      {
        name: noteTypeLabel(key),
        searchable: false,
        render: (setting: Setting) => {
          setting.setName(noteTypeLabel(key)).setHeading();
          if (key !== NoteType.DAILY) return;
          setting.addButton((button) => {
            button
              .setButtonText(t("dailySetup.button"))
              .setCta()
              .setTooltip(t("dailySetup.buttonTooltip"))
              .onClick(() =>
                new DailySetupModal(this.app, () => this.update()).open()
              );
            // The button has visible text and still needs an aria-label: what a
            // screen reader should announce is the complete action, not the few
            // words the layout has squeezed the label down to
            button.buttonEl.setAttr("aria-label", t("dailySetup.button"));
            button.buttonEl.addClass("otc-daily-setup-btn");
          });
        },
      },
      {
        name: t("settings.quickAddName"),
        desc: t("settings.quickAddDesc"),
        control: { type: "toggle", key: `${key}.useQuickAdd` },
      },
      {
        name: t("settings.quickAddChoiceTitle"),
        desc: t("settings.quickAddChoiceDesc"),
        // Nothing to configure until QuickAdd is on for this granularity
        visible: () => this.getSetting<boolean>(`${key}.useQuickAdd`),
        control: { type: "text", key: `${key}.quickAddChoice` },
      },
    ];
  }

  private noteGroup(): SettingDefinitionItem {
    return {
      type: "group",
      cls: "otc-card",
      items: [
        this.cardHead(
          "book-open",
          t("settings.notesCardTitle"),
          t("settings.notesCardSubtitle")
        ),
        {
          name: t("settings.createConfirmName"),
          desc: t("settings.createConfirmDesc"),
          control: {
            type: "dropdown",
            key: "createConfirm",
            options: {
              always: t("settings.createConfirmAlways"),
              pastOnly: t("settings.createConfirmPast"),
              never: t("settings.createConfirmNever"),
            },
          },
        },
        {
          name: t("settings.dayClickName"),
          desc: t("settings.dayClickDesc"),
          control: {
            type: "dropdown",
            key: "dayClickAction",
            options: {
              open: t("settings.dayClickOpen"),
              select: t("settings.dayClickSelect"),
            },
          },
        },
        this.paragraph(t("settings.periodicNotesLink"), (el) => {
          el.createEl("a", {
            href: "obsidian://show-plugin?id=periodic-notes",
            text: t("settings.periodicNotesLink"),
          });
        }),
        this.paragraph(t("settings.variablesIntro"), (el) => {
          el.createDiv({ text: t("settings.variablesIntro") });
          const list = el.createEl("ul");
          (
            [
              ["{{lunar}}", t("settings.varLunar")],
              ["{{solarTerm}}", t("settings.varSolarTerm")],
              ["{{festivals}}", t("settings.varFestivals")],
              ["{{ganzhi}}", t("settings.varGanzhi")],
              [
                "{{chineseYear}} / {{chineseMonth}} / {{chineseDay}}",
                t("settings.varChineseParts"),
              ],
              ["{{dateStr}}", t("settings.varDateStr")],
            ] as Array<[string, string]>
          ).forEach(([token, desc]) => {
            const li = list.createEl("li");
            li.createEl("code", { text: token });
            li.appendText(` — ${desc}`);
          });
          el.createDiv({ text: t("settings.builtinTokens") });
        }),
        ...[
          noteConfigMap[NoteType.DAILY],
          noteConfigMap[NoteType.WEEKLY],
          noteConfigMap[NoteType.MONTHLY],
          noteConfigMap[NoteType.QUARTERLY],
          noteConfigMap[NoteType.YEARLY],
        ].flatMap((item) => this.noteItems(item)),
      ],
    };
  }
}
