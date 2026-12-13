/**
 * Categories: a named colour that entries can follow.
 *
 * A category has a stable `id` (what entries store), a name and a colour. The
 * colour an entry is *drawn* in is worked out here, when it is shown, and is
 * never written into the entries that follow a category: recolouring "Work"
 * changes every Work entry on screen without touching a single note.
 *
 * Imports nothing, so it can be read from any layer without a cycle and
 * asserted under plain node.
 */

export interface Category {
  /** Stable: renaming a category never changes it. */
  id: string;
  name: string;
  /** `#rrggbb` */
  color: string;
}

const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

/** A category name is a label, not a sentence. */
export const CATEGORY_NAME_MAX = 40;

/**
 * The categories in data.json, or what is usable of them.
 *
 * data.json is arbitrary JSON (it syncs and can be hand-edited), so every field
 * is checked: an entry that is not an object, or has no id, a colour that is
 * not `#rrggbb`, or an id already seen, is dropped; an empty name falls back to
 * the id, a long one is cut. Order is kept — it is the order the user chose.
 */
export const normalizeCategories = (value: unknown): Category[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: Category[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const { id, name, color } = raw as Record<string, unknown>;
    if (typeof id !== "string" || id.length === 0 || id.length > 64 || seen.has(id)) continue;
    if (typeof color !== "string" || !COLOR_PATTERN.test(color)) continue;
    seen.add(id);
    const label = typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, CATEGORY_NAME_MAX) : "";
    result.push({ id, name: label || id, color: color.toLowerCase() });
  }
  return result;
};

/** The category an entry belongs to, or undefined (none set, or the id no longer exists). */
export const categoryOf = (
  event: { category?: string },
  categories: readonly Category[]
): Category | undefined =>
  event.category ? categories.find((c) => c.id === event.category) : undefined;

/**
 * The colour an entry is drawn in: its category's, when it has one that still
 * exists, otherwise its own. The single place that rule lives.
 */
export const resolveEventColor = (
  event: { color: string; category?: string },
  categories: readonly Category[]
): string => categoryOf(event, categories)?.color ?? event.color;

/**
 * The entries with their drawn colour filled in, for display only.
 *
 * Returns the very same array when nothing changes (no categories, or none of
 * the entries differ), so a consumer memoised on it does not repaint. Entries
 * that change are copies: the stored entries are never touched, and the copies
 * must not be written back to notes.
 */
export const withCategoryColors = <T extends { color: string; category?: string }>(
  events: readonly T[],
  categories: readonly Category[]
): readonly T[] => {
  if (categories.length === 0) return events;
  let changed = false;
  const mapped = events.map((event) => {
    const color = resolveEventColor(event, categories);
    if (color === event.color) return event;
    changed = true;
    return { ...event, color };
  });
  return changed ? mapped : events;
};

/** A new id: short, unique enough within one vault's list, never reused for another category. */
export const newCategoryId = (existing: readonly Category[]): string => {
  const taken = new Set(existing.map((c) => c.id));
  for (let i = 0; i < 100; i += 1) {
    const id = crypto.randomUUID().slice(0, 8);
    if (!taken.has(id)) return id;
  }
  return crypto.randomUUID();
};

/** The key standing for "no category" in a hidden list (a real id is never empty). */
export const UNCATEGORIZED = "";

/**
 * The entries left once the hidden categories are taken out. `hidden` holds
 * category ids, plus UNCATEGORIZED for entries with none. An entry whose id no
 * longer exists counts as uncategorised, since it is drawn that way. Returns the
 * same array when nothing is hidden. For what the calendar *shows*: reminders,
 * counts in notes and the data itself never go through this.
 */
export const filterHidden = <T extends { category?: string }>(
  events: readonly T[],
  categories: readonly Category[],
  hidden: readonly string[]
): readonly T[] => {
  if (hidden.length === 0) return events;
  const hide = new Set(hidden);
  return events.filter((event) => {
    const key = categoryOf(event, categories)?.id ?? UNCATEGORIZED;
    return !hide.has(key);
  });
};

/** `hidden` as stored (arbitrary JSON) reduced to a list of distinct strings. */
export const normalizeHidden = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === "string"))]
    : [];

/** Toggle one key in a hidden list, returning a new list. */
export const toggleHidden = (hidden: readonly string[], key: string): string[] =>
  hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key];
