import { Store, useStoreValue } from "../state/store";
import type { ExternalEvent, ExternalStatus } from "./external";

/**
 * What the external sources currently hold.
 *
 * Kept apart from the entries store on purpose: nothing in here is stored in a
 * note, and no write path (edit, move, delete) looks anything up in it.
 */
export const externalEventsStore = new Store<ExternalEvent[]>([]);

/** Per source id: whether it loaded, and why not. */
export const externalStatusStore = new Store<Record<string, ExternalStatus>>({});

export function useExternalEvents(): ExternalEvent[] {
  return useStoreValue(externalEventsStore, (events) => events);
}

export function useExternalStatus(): Record<string, ExternalStatus> {
  return useStoreValue(externalStatusStore, (status) => status);
}

/** The calendars the macOS Calendar app reported, for the settings page to offer. */
export interface MacCalendarList {
  /** `idle` before the first ask; otherwise how the last ask ended. */
  state: "idle" | "loading" | "ok" | "unauthorized" | "unavailable" | "unreadable";
  names: string[];
}

export const macCalendarListStore = new Store<MacCalendarList>({ state: "idle", names: [] });

export function useMacCalendarList(): MacCalendarList {
  return useStoreValue(macCalendarListStore, (list) => list);
}
