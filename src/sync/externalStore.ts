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
