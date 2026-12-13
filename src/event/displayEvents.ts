import { useMemo } from "react";
import { useSetting } from "../state/settings";
import { withCategoryColors } from "./categories";
import { useEvents } from "./store";
import type { CalendarEvent } from "./types";

/**
 * The entries as the calendar draws them: each in its category's colour when it
 * has one. For display only; the copies are never written back to a note (every
 * write path looks the stored entry up by id).
 *
 * Re-computed when the entries or the categories change, so recolouring a
 * category repaints the calendar without any note being rewritten.
 */
export const useDisplayEvents = (): readonly CalendarEvent[] => {
  const events = useEvents((state) => state);
  const categories = useSetting((state) => state.categories);
  return useMemo(() => withCategoryColors(events, categories), [events, categories]);
};
