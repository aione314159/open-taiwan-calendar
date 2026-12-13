import assert from "node:assert/strict";
import { chipPlan } from "../../component/chipPlan";
import { externalOnDay, normalizeExternalCalendars } from "../external";
import type { ExternalEvent } from "../external";

// ---- the source list from data.json: usable entries kept, the rest dropped ----
const good = { id: "a", kind: "file", name: "  Work   plan ", color: "#3D5A80", enabled: true, path: "cal/work.ics" };
const normalized = normalizeExternalCalendars([
  good,
  { ...good, id: "a" }, // duplicate id
  { ...good, id: "b", color: "red" }, // bad colour
  { ...good, id: "c", kind: "ftp" }, // unknown kind
  { ...good, id: "d", path: "" }, // no path
  { ...good, id: "e", enabled: "yes" }, // only a literal true enables
  { id: "m", kind: "macos", name: "", color: "#00a6a6", enabled: true, calendars: ["Home", "Home", 3, "Work"] },
  null,
  "text",
]);
assert.deepEqual(
  normalized.map((c) => [c.id, c.name, c.color, c.enabled]),
  [
    ["a", "Work plan", "#3d5a80", true],
    ["e", "Work plan", "#3d5a80", false],
    ["m", "m", "#00a6a6", true],
  ]
);
assert.deepEqual(normalized[2].calendars, ["Home", "Work"]);
assert.deepEqual(normalizeExternalCalendars(undefined), []);
assert.deepEqual(normalizeExternalCalendars({}), []);

// ---- a day's external events: multi-day ones cover every day, all-day first ----
const ev = (uid: string, start: string, end: string, startTime?: string): ExternalEvent => ({
  sourceId: "a",
  sourceName: "Work",
  uid,
  title: uid,
  start,
  end,
  color: "#3d5a80",
  ...(startTime ? { startTime } : {}),
});
const list = [ev("late", "2026-12-29", "2026-12-29", "18:00"), ev("trip", "2026-12-28", "2026-12-30"), ev("early", "2026-12-29", "2026-12-29", "08:00"), ev("other", "2026-12-31", "2026-12-31")];
assert.deepEqual(externalOnDay(list, "2026-12-29").map((e) => e.uid), ["trip", "early", "late"]);
assert.deepEqual(externalOnDay(list, "2026-12-30").map((e) => e.uid), ["trip"]);
assert.deepEqual(externalOnDay(list, "2026-12-27"), []);

// ---- chip rows: own entries first, external ones in what is left, "N more" takes the last row ----
assert.deepEqual(chipPlan(2, 0, 3), { own: 2, external: 0, hidden: 0 });
assert.deepEqual(chipPlan(5, 0, 3), { own: 2, external: 0, hidden: 3 }); // exactly what it was before external events existed
assert.deepEqual(chipPlan(3, 0, 3), { own: 3, external: 0, hidden: 0 });
assert.deepEqual(chipPlan(1, 1, 3), { own: 1, external: 1, hidden: 0 });
assert.deepEqual(chipPlan(1, 4, 3), { own: 1, external: 1, hidden: 3 });
assert.deepEqual(chipPlan(0, 4, 3), { own: 0, external: 2, hidden: 2 });
assert.deepEqual(chipPlan(2, 2, 0), { own: 0, external: 0, hidden: 4 });

console.log("external.assert: ok");
