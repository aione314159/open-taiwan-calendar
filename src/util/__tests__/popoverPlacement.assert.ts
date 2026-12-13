import assert from "node:assert/strict";
import { EDGE, placePopover } from "../popoverPlacement";

// Sidebar 280px wide, anchor row spanning the full width near the top
const bounds = { left: 0, top: 0, right: 280, bottom: 600 };
const size = { width: 260, height: 150 };

// Below the anchor when there is room
let pos = placePopover({ left: 8, top: 100, bottom: 120 }, size, bounds);
assert.deepEqual(pos, { left: 8, top: 124 });

// Anchor starting far right: clamped so the card ends inside the container
pos = placePopover({ left: 250, top: 100, bottom: 120 }, size, bounds);
assert.equal(pos.left + size.width <= bounds.right - EDGE, true);
assert.equal(pos.left >= bounds.left + EDGE, true);

// No room below: flips above
pos = placePopover({ left: 8, top: 500, bottom: 520 }, size, bounds);
assert.equal(pos.top, 500 - 4 - 150);

// Neither fits: clamped inside, never outside
const tiny = { left: 0, top: 0, right: 280, bottom: 160 };
pos = placePopover({ left: 8, top: 80, bottom: 100 }, size, tiny);
assert.equal(pos.top >= tiny.top + EDGE, true);
assert.equal(pos.top + size.height <= tiny.bottom + EDGE * 2 + size.height, true);

console.log("popoverPlacement.assert: ok");
