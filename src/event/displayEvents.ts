import { useMemo } from "react";
import { useSetting } from "../state/settings";
import { filterHidden, withCategoryColors } from "./categories";
import { useEvents } from "./store";
import type { CalendarEvent } from "./types";

/**
 * The entries as the calendar draws them: those of hidden categories left out,
 * each remaining one in its category's colour when it has one. The grid, the day
 * panel and the coming-up list all read this, so they cannot disagree. For display only; the copies are never written back to a note (every
 * write path looks the stored entry up by id).
 *
 * Re-computed when the entries or the categories change, so recolouring a
 * category repaints the calendar without any note being rewritten.
 */
export const useDisplayEvents = (): readonly CalendarEvent[] => {
  const events = useEvents((state) => state);
  const categories = useSetting((state) => state.categories);
  const hidden = useSetting((state) => state.hiddenCategories);
  return useMemo(
    () => withCategoryColors(filterHidden(events, categories, hidden), categories),
    [events, categories, hidden]
  );
};
