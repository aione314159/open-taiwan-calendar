import { createContext, useContext, useSyncExternalStore } from "react";
import type { Store } from "../state/store";
import type { LayoutTier } from "../util/layoutTier";

/**
 * Which layout tier the calendar is in, for the parts that render differently
 * by tier (the stylesheet reads the same value from a class on the calendar).
 *
 * Provided per mounted calendar: the sidebar and the floating panel can be open
 * at once, each with its own width. Without a provider the tier is "narrow".
 */
export const LayoutTierContext = createContext<Store<LayoutTier> | null>(null);

const NARROW_STORE = {
  watch: () => () => undefined,
  read: (): LayoutTier => "narrow",
};

export const useLayoutTier = (): LayoutTier => {
  const store = useContext(LayoutTierContext) ?? NARROW_STORE;
  return useSyncExternalStore(store.watch, store.read);
};
