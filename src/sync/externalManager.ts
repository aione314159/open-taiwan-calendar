import { Platform } from "obsidian";
import type { App, Plugin } from "obsidian";
import { t } from "../i18n";
import { settingsStore } from "../state/settings";
import { calendarViewStore } from "../state/view";
import { VIEW_TYPE_CALENDAR } from "../view/CalendarView";
import { ExternalLoadError, covers, rangeAround } from "./external";
import type { ExternalRange } from "./external";
import { MacosCalendarSource } from "./macosSource";
import type { ExternalCalendarSetting, ExternalEvent, ExternalSource, ExternalStatus } from "./external";
import { externalEventsStore, externalStatusStore } from "./externalStore";
import { VaultFileSource } from "./vaultFileSource";

/** How long after a file changes the source is read again, so a burst of writes is one read. */
const FILE_DEBOUNCE_MS = 500;

/** The Calendar app bridge exists only on a Mac desktop; elsewhere it is neither shown nor loaded. */
export const macosBridgeAvailable = (): boolean => Platform.isMacOS && Platform.isDesktopApp;

/** How often a bridge source is read again while Obsidian stays open. */
const BRIDGE_INTERVAL_MS = 5 * 60_000;
/** A bridge read at most this often because the panel was shown. */
const BRIDGE_PANEL_THROTTLE_MS = 30_000;

/** The source object a configuration stands for, or null where it cannot run. */
const sourceFor = (app: App, config: ExternalCalendarSetting): ExternalSource | null => {
  if (config.kind === "file") return new VaultFileSource(app, config);
  return macosBridgeAvailable() ? new MacosCalendarSource(config) : null;
};

/** The day range sources are asked for; file sources ignore it. */
const wholeRange = { from: "0000-01-01", to: "9999-12-31" };

/**
 * Keeps the external-event store in step with the configured sources.
 *
 * A source is read when it is added or enabled, when its settings change, and
 * (for a vault file) whenever that file changes on disk, however it changed:
 * another program, a sync, a shortcut writing the file. A disabled source
 * contributes nothing, so switching it off removes its events from every
 * screen at once. A source that cannot load leaves a status the settings page
 * shows, and the calendar itself does not error.
 */
export const startExternalCalendars = (plugin: Plugin): void => {
  const { app } = plugin;
  const events = new Map<string, ExternalEvent[]>();
  const timers = new Map<string, number>();
  /** What each source was last read with: a change here means reading it again. */
  const loadedWith = new Map<string, string>();
  /** How each source is presented: a change here only recolours or renames. */
  const styledWith = new Map<string, string>();

  const publish = (): void => {
    externalEventsStore.write([...events.values()].flat());
  };
  const setStatus = (id: string, status: ExternalStatus | null): void => {
    const before = externalStatusStore.read();
    const old = before[id];
    if (status === null ? old === undefined : old?.state === status.state && old.count === status.count) return;
    const next = { ...before };
    if (status) next[id] = status;
    else delete next[id];
    externalStatusStore.write(next);
  };

  /** The range each bridge source holds events for. */
  const loadedRange = new Map<string, ExternalRange>();
  /** Bridge sources the system refused: not read again by themselves, so no prompt repeats. */
  const blocked = new Set<string>();
  let lastPanelRead = 0;

  const load = async (config: ExternalCalendarSetting): Promise<void> => {
    const source = sourceFor(app, config);
    if (!source) {
      // A source this device cannot run (a Mac source in a synced data.json)
      if (config.enabled) setStatus(config.id, { state: "unavailable", count: 0 });
      return;
    }
    if (!source.enabled) return;
    const range = config.kind === "macos" ? rangeAround(calendarViewStore.read().anchor) : wholeRange;
    try {
      const loaded = await source.load(range);
      // The setting may have changed while the read was in flight
      const current = settingsStore.read().externalCalendars.find((c) => c.id === config.id);
      if (!current || !current.enabled) return;
      events.set(config.id, loaded);
      loadedRange.set(config.id, range);
      blocked.delete(config.id);
      setStatus(config.id, { state: "ok", count: loaded.length });
    } catch (error) {
      events.delete(config.id);
      loadedRange.delete(config.id);
      const state = error instanceof ExternalLoadError ? error.state : "unreadable";
      if (state === "unauthorized") blocked.add(config.id);
      setStatus(config.id, { state, count: 0 });
    }
    publish();
  };

  /** Read the bridge sources again: all of them, or only those whose loaded range no longer covers the view. */
  const refreshBridges = (opts: { force: boolean }): void => {
    const needed = rangeAround(calendarViewStore.read().anchor);
    for (const config of settingsStore.read().externalCalendars) {
      if (config.kind !== "macos" || !config.enabled) continue;
      if (opts.force) blocked.delete(config.id);
      else if (blocked.has(config.id)) continue;
      if (!opts.force && covers(loadedRange.get(config.id), needed)) continue;
      void load(config);
    }
  };

  const loadKey = (c: ExternalCalendarSetting): string =>
    JSON.stringify([c.kind, c.path ?? "", c.calendars ?? []]);
  const styleKey = (c: ExternalCalendarSetting): string => JSON.stringify([c.name, c.color]);

  const syncAll = (): void => {
    const configs = settingsStore.read().externalCalendars;
    const live = new Set(configs.filter((c) => c.enabled).map((c) => c.id));
    let changed = false;
    for (const id of [...events.keys()]) {
      if (!live.has(id)) {
        events.delete(id);
        changed = true;
      }
    }
    for (const id of [...loadedWith.keys()]) {
      if (!live.has(id)) {
        loadedWith.delete(id);
        styledWith.delete(id);
        loadedRange.delete(id);
        blocked.delete(id);
      }
    }
    for (const id of Object.keys(externalStatusStore.read())) if (!live.has(id)) setStatus(id, null);
    for (const config of configs) {
      if (!config.enabled) continue;
      if (loadedWith.get(config.id) !== loadKey(config)) {
        loadedWith.set(config.id, loadKey(config));
        blocked.delete(config.id);
        styledWith.set(config.id, styleKey(config));
        void load(config);
      } else if (styledWith.get(config.id) !== styleKey(config)) {
        // Only the name or colour changed: restyle what is loaded, no re-read
        styledWith.set(config.id, styleKey(config));
        const held = events.get(config.id);
        if (held) {
          events.set(
            config.id,
            held.map((e) => ({ ...e, sourceName: config.name, color: config.color }))
          );
          changed = true;
        }
      }
    }
    if (changed) publish();
  };

  const scheduleFile = (path: string): void => {
    for (const config of settingsStore.read().externalCalendars) {
      if (config.kind !== "file" || !config.enabled || config.path !== path) continue;
      window.clearTimeout(timers.get(config.id));
      timers.set(
        config.id,
        window.setTimeout(() => {
          timers.delete(config.id);
          const latest = settingsStore.read().externalCalendars.find((c) => c.id === config.id);
          if (latest) void load(latest);
        }, FILE_DEBOUNCE_MS)
      );
    }
  };

  plugin.register(settingsStore.watch(syncAll));
  // Bridge sources follow the month on screen, a timer, and the panel being shown.
  // Nothing here runs unless a bridge source is configured and enabled
  let shownAnchor = calendarViewStore.read().anchor.slice(0, 7);
  plugin.register(
    calendarViewStore.watch(() => {
      const month = calendarViewStore.read().anchor.slice(0, 7);
      if (month === shownAnchor) return;
      shownAnchor = month;
      refreshBridges({ force: false });
    })
  );
  plugin.registerInterval(window.setInterval(() => refreshBridges({ force: true }), BRIDGE_INTERVAL_MS));
  plugin.registerEvent(
    app.workspace.on("active-leaf-change", (leaf) => {
      if (leaf?.view.getViewType() !== VIEW_TYPE_CALENDAR) return;
      if (Date.now() - lastPanelRead < BRIDGE_PANEL_THROTTLE_MS) return;
      lastPanelRead = Date.now();
      for (const config of settingsStore.read().externalCalendars) {
        // Opening the panel is also a reason to look again at a source that did not work
        if (config.kind === "macos" && config.enabled && !blocked.has(config.id)) void load(config);
      }
    })
  );
  plugin.addCommand({
    id: "refresh-external-calendars",
    name: t("command.refreshExternal"),
    callback: () => {
      refreshBridges({ force: true });
      for (const config of settingsStore.read().externalCalendars) {
        if (config.kind === "file" && config.enabled) void load(config);
      }
    },
  });
  plugin.registerEvent(app.vault.on("modify", (file) => scheduleFile(file.path)));
  plugin.registerEvent(app.vault.on("create", (file) => scheduleFile(file.path)));
  plugin.registerEvent(app.vault.on("delete", (file) => scheduleFile(file.path)));
  plugin.registerEvent(
    app.vault.on("rename", (file, oldPath) => {
      scheduleFile(oldPath);
      scheduleFile(file.path);
    })
  );
  plugin.register(() => timers.forEach((id) => window.clearTimeout(id)));
  syncAll();
};
