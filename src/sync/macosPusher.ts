import { Notice, Platform } from "obsidian";
import type { Plugin } from "obsidian";
import { eventsStore } from "../event/store";
import { t } from "../i18n";
import { settingsStore } from "../state/settings";
import { Store, useStoreValue } from "../state/store";
import { BridgeError } from "./bridgeProcess";
import { fetchExecFile } from "./macosBridge";
import { normalizeMacosPush, planPush } from "./macosPush";
import type { MacosPushSetting, PushedEntry } from "./macosPush";
import { applyPlan, removeAllPushed, scanPushed } from "./macosWriter";

/**
 * Keeps the Calendar app in step with the plugin's own entries, one way only:
 * nothing is ever read back, and an event this plugin did not create is never
 * touched (every change goes through the marker, see macosScripts.ts).
 *
 * Off until the user turns it on, picks a calendar and confirms the first push.
 * Only on a Mac desktop; elsewhere it neither starts nor shows.
 */

export const macosPushAvailable = (): boolean => Platform.isMacOS && Platform.isDesktopApp;

export interface PushStatus {
  state: "idle" | "running" | "ok" | "unauthorized" | "unavailable" | "unreadable";
  /** Events in the Calendar app that came from this plugin after the last run. */
  pushed: number;
  /** When the last run finished, `YYYY-MM-DD HH:mm`. */
  at: string;
}

export const pushStatusStore = new Store<PushStatus>({ state: "idle", pushed: 0, at: "" });

export function usePushStatus(): PushStatus {
  return useStoreValue(pushStatusStore, (s) => s);
}

const DEBOUNCE_MS = 5000;

const nowLabel = (): string => {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const failure = (error: unknown): PushStatus["state"] =>
  error instanceof BridgeError ? error.failure : "unavailable";

export interface PusherHandle {
  /** Send what changed (or, with `all`, everything again). */
  run(opts?: { all?: boolean }): Promise<void>;
  /** Remove every event this plugin pushed to the chosen calendar. Returns how many. */
  removeAll(): Promise<number>;
}

let handle: PusherHandle | null = null;

/** The running pusher, or null where the feature cannot run. */
export const getPusher = (): PusherHandle | null => handle;

/** How many entries a first push would send. */
export const countToPush = (): number => {
  const seen = new Set<string>();
  for (const e of eventsStore.read()) seen.add(e.id);
  return seen.size;
};

/** How the pusher saves its record; main.ts supplies it so this module need not know the plugin class. */
export interface Persist {
  write(next: Partial<MacosPushSetting>): void;
}

export const startMacosPush = (plugin: Plugin, persist: Persist): void => {
  if (!macosPushAvailable()) return;
  let running = false;
  let queued: { all: boolean } | null = null;
  let timer: number | undefined;

  const config = (): MacosPushSetting => normalizeMacosPush(settingsStore.read().macosPush);
  const sameRecord = (a: readonly PushedEntry[], b: readonly PushedEntry[]): boolean =>
    a.length === b.length && a.every((x, i) => x.id === b[i].id && x.systemId === b[i].systemId && x.sig === b[i].sig);

  const run = async (opts: { all?: boolean } = {}): Promise<void> => {
    const cfg = config();
    if (!cfg.enabled) return;
    if (running) {
      queued = { all: (queued?.all ?? false) || opts.all === true };
      return;
    }
    running = true;
    pushStatusStore.write({ ...pushStatusStore.read(), state: "running" });
    try {
      const exec = await fetchExecFile();
      const present = await scanPushed(exec, cfg.calendar);
      const plan = planPush(eventsStore.read(), cfg.mapping, present, opts.all === true);
      const done = await applyPlan(exec, cfg.calendar, plan);
      const record = done.record.sort((a, b) => a.id.localeCompare(b.id));
      if (!sameRecord(record, [...cfg.mapping].sort((a, b) => a.id.localeCompare(b.id)))) persist.write({ mapping: record });
      pushStatusStore.write({ state: "ok", pushed: record.length, at: nowLabel() });
    } catch (error) {
      pushStatusStore.write({ state: failure(error), pushed: 0, at: nowLabel() });
    } finally {
      running = false;
      const again = queued;
      queued = null;
      if (again) void run(again);
    }
  };

  const schedule = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void run(), DEBOUNCE_MS);
  };

  handle = {
    run,
    removeAll: async () => {
      const cfg = config();
      if (cfg.calendar === "") return 0;
      pushStatusStore.write({ ...pushStatusStore.read(), state: "running" });
      try {
        const count = await removeAllPushed(await fetchExecFile(), cfg.calendar);
        persist.write({ mapping: [] });
        pushStatusStore.write({ state: "ok", pushed: 0, at: nowLabel() });
        return count;
      } catch (error) {
        pushStatusStore.write({ state: failure(error), pushed: 0, at: nowLabel() });
        new Notice(t("settings.pushFailed"));
        return 0;
      }
    },
  };

  // Entries changed: send the difference after a quiet moment
  plugin.register(eventsStore.watch(() => (config().enabled ? schedule() : undefined)));
  // Switched on, or pointed at another calendar
  let lastKey = `${config().enabled}|${config().calendar}`;
  plugin.register(
    settingsStore.watch(() => {
      const cfg = config();
      const key = `${cfg.enabled}|${cfg.calendar}`;
      if (key === lastKey) return;
      lastKey = key;
      if (cfg.enabled) schedule();
    })
  );
  plugin.register(() => window.clearTimeout(timer));
  if (config().enabled) schedule();
};
