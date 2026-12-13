import { useSyncExternalStore } from "react";
import { getLocale, subscribeLocale } from "./index";
import type { PluginLocale } from "./index";

/**
 * The plugin's current language, as React state: a component that calls it
 * renders again when the language setting changes, so every `t()` below it
 * picks up the new table without the view being closed and reopened.
 */
export const useLocale = (): PluginLocale => useSyncExternalStore(subscribeLocale, getLocale);
