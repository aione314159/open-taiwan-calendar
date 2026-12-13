import assert from "node:assert/strict";
import { addDays, diffDays } from "../dateMath";
import { placeSentence } from "../sentencePlacement";

const place = placeSentence;
const today = "2026-12-14";
const day = "2026-12-21";

// A bare title: a plain event on the selected day
let r = place("交付報告", today, day);
assert.equal(r.parsed.title, "交付報告");
assert.equal(r.start, day);
assert.equal(r.parsed.isReminder, false);

// A time makes it a reminder at that time, still on the selected day
r = place("下午三點開會", today, day);
assert.equal(r.start, day);
assert.equal(r.parsed.isReminder, true);
assert.equal(r.parsed.time, "15:00");
assert.equal(r.parsed.title, "開會");

// An explicit date wins over the selected day
r = place("12/29 聚餐", today, day);
assert.equal(r.start, "2026-12-29");
assert.equal(r.parsed.title, "聚餐");

// A length with no date keeps its length from the selected day
r = place("出差 3 天", today, day);
assert.equal(r.start, day);
assert.equal(r.end, addDays(day, 2));

console.log("sentencePlacement.assert: ok");
