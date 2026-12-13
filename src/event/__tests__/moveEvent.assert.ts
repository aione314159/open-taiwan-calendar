import assert from "node:assert/strict";
import { daysBetween, moveEntry, shiftedTo } from "../moveEvent";
import type { MoveIo } from "../moveEvent";
import type { CalendarEvent } from "../types";

const ev = (id: string, start: string, end = start): CalendarEvent => ({
  id,
  title: id,
  start,
  end,
  color: "#3d5a80",
  reminder: { offsets: [1, 0], time: "09:00" },
  createdAt: "2026-01-01T00:00:00.000Z",
  done: false,
});

/** In-memory notes: day -> entries. `failOn` makes the nth write to that day throw. */
const makeIo = (
  notes: Map<string, CalendarEvent[]>,
  opts: { failWriteOn?: string; noNoteOn?: string } = {}
): MoveIo & { writes: string[] } => {
  const writes: string[] = [];
  return {
    writes,
    ensure: async (day) => {
      if (day === opts.noNoteOn) return false;
      if (!notes.has(day)) notes.set(day, []);
      return true;
    },
    read: (day) => notes.get(day) ?? null,
    write: async (day, entries) => {
      if (day === opts.failWriteOn) throw new Error("disk");
      writes.push(day);
      if (entries.length === 0) notes.set(day, []);
      else notes.set(day, entries);
    },
  };
};

const snapshot = (notes: Map<string, CalendarEvent[]>): string =>
  JSON.stringify([...notes.entries()].map(([d, e]) => [d, e.map((x) => `${x.id}:${x.start}:${x.end}`)]).sort());

const other = ev("other", "2026-12-21");

(async () => {
  // shiftedTo keeps the length and the reminder rule
  const trip = ev("trip", "2026-10-24", "2026-11-01");
  const moved = shiftedTo(trip, "2026-10-26");
  assert.equal(moved.start, "2026-10-26");
  assert.equal(moved.end, "2026-11-03");
  assert.deepEqual(moved.reminder, trip.reminder);
  assert.deepEqual(daysBetween("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);

  // 1) single day 12/21 -> 12/24: gone from 12/21, present on 12/24, neighbour untouched
  {
    const e = ev("a", "2026-12-21");
    const notes = new Map<string, CalendarEvent[]>([["2026-12-21", [e, other]]]);
    const io = makeIo(notes);
    const r = await moveEntry(io, e, shiftedTo(e, "2026-12-24"));
    assert.equal(r.ok, true);
    assert.deepEqual(r.created, ["2026-12-24"]);
    assert.deepEqual(notes.get("2026-12-21"), [other]);
    assert.equal(notes.get("2026-12-24")?.[0].id, "a");
    assert.equal(notes.get("2026-12-24")?.[0].start, "2026-12-24");
    assert.deepEqual(notes.get("2026-12-24")?.[0].reminder, e.reminder);
    // New days are written before old ones are cleared
    assert.deepEqual(io.writes, ["2026-12-24", "2026-12-21"]);

    // 2) undo: moving back restores both notes to their original content
    const back = await moveEntry(makeIo(notes), shiftedTo(e, "2026-12-24"), e);
    assert.equal(back.ok, true);
    assert.deepEqual(notes.get("2026-12-21")?.map((x) => x.id).sort(), ["a", "other"]);
    assert.deepEqual(notes.get("2026-12-24"), []);
  }

  // 3) nine-day range moved by two days: old days no longer covered keep no copy
  {
    const days = daysBetween(trip.start, trip.end);
    const notes = new Map(days.map((d) => [d, [trip]] as [string, CalendarEvent[]]));
    const r = await moveEntry(makeIo(notes), trip, moved);
    assert.equal(r.ok, true);
    for (const d of ["2026-10-24", "2026-10-25"]) assert.deepEqual(notes.get(d), []);
    for (const d of daysBetween("2026-10-26", "2026-11-03")) {
      assert.equal(notes.get(d)?.length, 1, d);
      assert.equal(notes.get(d)?.[0].start, "2026-10-26");
    }
  }

  // 4) a write fails on the target: nothing changes anywhere
  {
    const e = ev("a", "2026-12-21");
    const notes = new Map<string, CalendarEvent[]>([["2026-12-21", [e, other]]]);
    const before = snapshot(notes);
    const r = await moveEntry(makeIo(notes, { failWriteOn: "2026-12-24" }), e, shiftedTo(e, "2026-12-24"));
    assert.equal(r.ok, false);
    assert.deepEqual(r.failed, ["2026-12-24"]);
    // The target note was created empty by ensure(); the entry must not be in it
    assert.deepEqual(notes.get("2026-12-24") ?? [], []);
    assert.equal(snapshot(new Map([...notes].filter(([d]) => d !== "2026-12-24"))), before);
  }

  // 5) multi-day: the last new day's note cannot be created -> earlier new days rolled back
  {
    const t2 = ev("t", "2026-12-21", "2026-12-22");
    const notes = new Map<string, CalendarEvent[]>([
      ["2026-12-21", [t2, other]],
      ["2026-12-22", [t2]],
    ]);
    const before = snapshot(notes);
    const r = await moveEntry(makeIo(notes, { noNoteOn: "2026-12-24" }), t2, shiftedTo(t2, "2026-12-23"));
    assert.equal(r.ok, false);
    assert.equal(snapshot(new Map([...notes].filter(([d]) => d <= "2026-12-22"))), before);
    // 12/23 overlapped no old day, so it must hold no copy
    assert.equal((notes.get("2026-12-23") ?? []).some((x) => x.id === "t"), false);
  }

  // 6) clearing an old day fails: the new range is undone and the old one restored
  {
    const t2 = ev("t", "2026-12-21", "2026-12-22");
    const notes = new Map<string, CalendarEvent[]>([
      ["2026-12-21", [t2]],
      ["2026-12-22", [t2]],
    ]);
    const r = await moveEntry(makeIo(notes, { failWriteOn: "2026-12-21" }), t2, shiftedTo(t2, "2026-12-23"));
    assert.equal(r.ok, false);
    assert.equal(notes.get("2026-12-21")?.length, 1);
    assert.equal(notes.get("2026-12-22")?.[0].start, "2026-12-21");
    assert.equal((notes.get("2026-12-23") ?? []).some((x) => x.id === "t"), false);
    assert.equal((notes.get("2026-12-24") ?? []).some((x) => x.id === "t"), false);
  }

  console.log("moveEvent.assert: ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
