import { ExternalLoadError } from "./external";
import type { ExternalCalendarSetting, ExternalEvent, ExternalRange, ExternalSource } from "./external";
import { BridgeError } from "./bridgeProcess";
import { externalStatusStore, macCalendarListStore } from "./externalStore";
import { fetchExecFile, listCalendars, readCalendarEvents } from "./macosBridge";

/**
 * The macOS Calendar app as an external source, read through `osascript`.
 *
 * Only ever built on a Mac desktop (see externalManager.ts). The Calendar app
 * already holds every account's events and does the syncing, so nothing here
 * needs a network or a password. Read-only.
 */
export class MacosCalendarSource implements ExternalSource {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly enabled: boolean;
  private readonly calendars: string[];

  constructor(config: ExternalCalendarSetting) {
    this.id = config.id;
    this.name = config.name;
    this.color = config.color;
    this.enabled = config.enabled;
    this.calendars = config.calendars ?? [];
  }

  async load(range: ExternalRange): Promise<ExternalEvent[]> {
    try {
      const exec = await fetchExecFile();
      return await readCalendarEvents(exec, this.calendars, range, this);
    } catch (error) {
      throw new ExternalLoadError(error instanceof BridgeError ? error.failure : "unavailable");
    }
  }
}

/**
 * Ask the Calendar app which calendars it has. This is the first call a user
 * makes, so it is where the system's permission prompt appears; the answer (or
 * the reason there is none) lands in the stores the settings page reads.
 */
export const refreshMacCalendarList = async (sourceId?: string): Promise<void> => {
  macCalendarListStore.write({ state: "loading", names: macCalendarListStore.read().names });
  try {
    const names = await listCalendars(await fetchExecFile());
    macCalendarListStore.write({ state: "ok", names });
  } catch (error) {
    const state = error instanceof BridgeError ? error.failure : "unavailable";
    macCalendarListStore.write({ state, names: [] });
    if (sourceId !== undefined) {
      externalStatusStore.write({ ...externalStatusStore.read(), [sourceId]: { state, count: 0 } });
    }
  }
};
