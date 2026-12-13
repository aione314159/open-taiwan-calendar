import assert from "node:assert/strict";
import {
  categoryOf,
  newCategoryId,
  normalizeCategories,
  resolveEventColor,
  withCategoryColors,
} from "../categories";
import { inspectEvent, sanitizeEvent, toFrontmatterEntry } from "../sanitize";
import type { CalendarEvent } from "../types";

const work = { id: "work", name: "Work", color: "#0000ff" };

// ---- colour resolution ----
const own = { color: "#e07a5f" };
// No category: the entry's own colour, exactly as before
assert.equal(resolveEventColor(own, []), "#e07a5f");
assert.equal(resolveEventColor(own, [work]), "#e07a5f");
// A category: its colour wins
assert.equal(resolveEventColor({ ...own, category: "work" }, [work]), "#0000ff");
// Recolouring the category changes the result without touching the entry
const green = { ...work, color: "#00ff00" };
assert.equal(resolveEventColor({ ...own, category: "work" }, [green]), "#00ff00");
// An id that does not exist: the entry's own colour, no error
assert.equal(resolveEventColor({ ...own, category: "ghost" }, [work]), "#e07a5f");
assert.equal(categoryOf({ category: "ghost" }, [work]), undefined);
// Deleted category: the entry (colour rewritten to the deletion-time colour, category dropped) is unchanged on screen
const afterDelete = { color: work.color };
assert.equal(resolveEventColor(afterDelete, []), "#0000ff");

// withCategoryColors: same array when nothing changes, copies only for changed entries
const events = [
  { id: "a", color: "#111111" },
  { id: "b", color: "#222222", category: "work" },
];
assert.equal(withCategoryColors(events, []), events);
assert.equal(withCategoryColors([events[0]], [work]).length, 1);
const mapped = withCategoryColors(events, [work]);
assert.equal(mapped[0], events[0]);
assert.equal(mapped[1].color, "#0000ff");
assert.equal(events[1].color, "#222222"); // the stored entry is never mutated
const same = [{ id: "c", color: "#0000ff", category: "work" }];
assert.equal(withCategoryColors(same, [work]), same);

// ---- storage: entries without a category are written exactly as before ----
const oldRaw = {
  id: "o", title: "old", start: "2026-12-21", end: "2026-12-21", color: "#3d5a80",
  remindDaysBefore: [1, 0], remindTime: "09:00", createdAt: "2026-12-01T00:00:00.000Z",
};
const oldEvent = sanitizeEvent(oldRaw) as CalendarEvent;
assert.equal("category" in oldEvent, false);
assert.equal(JSON.stringify(toFrontmatterEntry(oldEvent)), JSON.stringify(oldRaw));
// A categorised entry round-trips and keeps its own colour field as written
const catRaw = { ...oldRaw, id: "c", color: "#00ff00", category: "work" };
const cat = sanitizeEvent(catRaw) as CalendarEvent;
assert.equal(cat.category, "work");
assert.equal(cat.color, "#00ff00");
const written = toFrontmatterEntry(cat);
assert.equal(written.category, "work");
assert.deepEqual(sanitizeEvent(written), cat);
// An unknown category id is kept as data and is not a problem; display ignores it
const ghost = inspectEvent({ ...oldRaw, category: "ghost" });
assert.equal(ghost.event?.category, "ghost");
assert.equal(ghost.reason, null);
assert.equal(resolveEventColor(ghost.event as CalendarEvent, [work]), "#3d5a80");
// Junk category values are ignored, not fatal
assert.equal("category" in (sanitizeEvent({ ...oldRaw, category: 42 }) as CalendarEvent), false);
assert.equal("category" in (sanitizeEvent({ ...oldRaw, category: "   " }) as CalendarEvent), false);

// ---- the settings list from data.json ----
assert.deepEqual(normalizeCategories(undefined), []);
assert.deepEqual(normalizeCategories("nope"), []);
assert.deepEqual(
  normalizeCategories([
    { id: "a", name: " Work  stuff ", color: "#ABCDEF" },
    { id: "a", name: "dup", color: "#000000" }, // duplicate id
    { id: "", name: "x", color: "#000000" }, // no id
    { id: "b", name: "bad colour", color: "blue" },
    { id: "c", name: "", color: "#112233" }, // name falls back to the id
    null,
    42,
  ]),
  [
    { id: "a", name: "Work stuff", color: "#abcdef" },
    { id: "c", name: "c", color: "#112233" },
  ]
);
assert.equal(normalizeCategories([{ id: "a", name: "x".repeat(100), color: "#000000" }])[0].name.length, 40);
// New ids are unique against the existing list
assert.notEqual(newCategoryId([{ id: "zzz", name: "", color: "#000000" }]), "zzz");

console.log("categories.assert: ok");

// ---- 0078: visibility filter ----
import { UNCATEGORIZED, filterHidden, normalizeHidden, toggleHidden } from "../categories";
{
  const cats = [work, { id: "home", name: "Home", color: "#00aa00" }];
  const list = [
    { id: "1", category: "work" },
    { id: "2", category: "home" },
    { id: "3" },
    { id: "4", category: "ghost" }, // unknown id is drawn as uncategorised
  ];
  // Nothing hidden: the very same array
  assert.equal(filterHidden(list, cats, []), list);
  assert.deepEqual(filterHidden(list, cats, ["work"]).map((e) => e.id), ["2", "3", "4"]);
  assert.deepEqual(filterHidden(list, cats, ["work", "home"]).map((e) => e.id), ["3", "4"]);
  // "" hides entries with no category, including unknown ids
  assert.deepEqual(filterHidden(list, cats, [UNCATEGORIZED]).map((e) => e.id), ["1", "2"]);
  // Stale ids in the hidden list are harmless
  assert.equal(filterHidden(list, cats, ["gone"]).length, 4);
  // The filter never mutates its input
  assert.equal(list.length, 4);
  assert.deepEqual(toggleHidden([], "work"), ["work"]);
  assert.deepEqual(toggleHidden(["work", "home"], "work"), ["home"]);
  assert.deepEqual(normalizeHidden(["a", "a", 3, null, ""]), ["a", ""]);
  assert.deepEqual(normalizeHidden("x"), []);
  assert.deepEqual(normalizeHidden(undefined), []);
  console.log("categories filter: ok");
}
