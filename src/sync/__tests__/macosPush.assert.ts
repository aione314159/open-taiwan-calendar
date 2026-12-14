import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import vm from "node:vm";
import type { CalendarEvent } from "../../event/types";
import type { ExecFile } from "../bridgeProcess";
import { runProcess } from "../bridgeProcess";
import { OSASCRIPT, expandMacEvents, parseMacEvents } from "../macosBridge";
import {
  MARKER_PREFIX,
  idFromNote,
  markerFor,
  noteFor,
  normalizeMacosPush,
  planPush,
  pushItemFor,
  recurrenceFor,
  signature,
} from "../macosPush";
import { WRITE_SCRIPT } from "../macosScripts";
import { CHUNK, applyPlan, parseResults, parseScan, pushArgs, removeAllPushed, scanArgs, scanPushed } from "../macosWriter";
import { ARG_MARK } from "../macosScripts";

process.env.TZ = "Asia/Taipei";

const base = { color: "#3d5a80", createdAt: "x", done: false, reminder: null };
const entry = (over: Partial<CalendarEvent> & { id: string }): CalendarEvent => ({
  ...base,
  title: "Entry",
  start: "2026-12-29",
  end: "2026-12-29",
  ...over,
});

// ---- the marker ----
assert.equal(markerFor("abc-1_2"), `${MARKER_PREFIX}abc-1_2]`);
assert.equal(idFromNote(noteFor("abc-1_2")), "abc-1_2");
assert.equal(idFromNote("[open-taiwan-calendar:../x]"), null, "an id the marker cannot carry is not an id");
assert.equal(idFromNote("my own notes [open-taiwan-calendar:abc]"), null, "only a marker at the very start counts");
assert.equal(idFromNote(""), null);

// ---- what an entry becomes ----
const allDay = pushItemFor(entry({ id: "a", start: "2026-12-24", end: "2026-12-26", title: "Trip" }));
assert.deepEqual(allDay, {
  id: "a",
  title: "Trip",
  start: "2026-12-23T16:00:00.000Z", // midnight 12/24 in UTC+8
  end: "2026-12-26T16:00:00.000Z", // midnight 12/27, exclusive
  allDay: true,
  recurrence: "",
});
const timed = pushItemFor(entry({ id: "t", startTime: "18:00", endTime: "20:00" }));
assert.deepEqual([timed?.start, timed?.end, timed?.allDay], ["2026-12-29T10:00:00.000Z", "2026-12-29T12:00:00.000Z", false]);
assert.equal(pushItemFor(entry({ id: "s", startTime: "18:00" }))?.end, "2026-12-29T11:00:00.000Z", "an hour when no end time");
assert.equal(pushItemFor(entry({ id: "n", startTime: "23:30" }))?.end, "2026-12-29T15:59:00.000Z", "not past its own day");
assert.equal(pushItemFor(entry({ id: "bad id" })), null);
assert.equal(pushItemFor(entry({ id: "x".repeat(65) })), null);
assert.equal(recurrenceFor(undefined), "");
assert.equal(recurrenceFor({ freq: "weekly" }), "FREQ=WEEKLY;INTERVAL=1");
assert.equal(recurrenceFor({ freq: "monthly", until: "2027-03-01" }), "FREQ=MONTHLY;INTERVAL=1;UNTIL=20270301T155900Z");

// ---- the plan ----
const a = entry({ id: "a" });
const b = entry({ id: "b", title: "B" });
const c = entry({ id: "c", title: "C" });
const sigOf = (e: CalendarEvent): string => signature(pushItemFor(e) as NonNullable<ReturnType<typeof pushItemFor>>);
// First push: nothing exists
let plan = planPush([a, b], [], new Map());
assert.deepEqual([plan.create.map((i) => i.id), plan.update.length, plan.keep.length, plan.remove.length], [["a", "b"], 0, 0, 0]);
// Second push, nothing changed: nothing sent
plan = planPush([a, b], [{ id: "a", systemId: "S1", sig: sigOf(a) }, { id: "b", systemId: "S2", sig: sigOf(b) }], new Map([["a", "S1"], ["b", "S2"]]));
assert.deepEqual([plan.create.length, plan.update.length, plan.keep.length, plan.remove.length], [0, 0, 2, 0]);
// One edited, one deleted in Obsidian, one new
const edited = { ...a, title: "A changed" };
plan = planPush([edited, c], [{ id: "a", systemId: "S1", sig: sigOf(a) }, { id: "b", systemId: "S2", sig: sigOf(b) }], new Map([["a", "S1"], ["b", "S2"]]));
assert.deepEqual([plan.create.map((i) => i.id), plan.update.map((i) => i.id), plan.remove.map((r) => r.id)], [["c"], ["a"], ["b"]]);
assert.equal(plan.update[0].systemId, "S1");
// The user deleted one in the Calendar app: it is made again
plan = planPush([a], [{ id: "a", systemId: "S1", sig: sigOf(a) }], new Map());
assert.deepEqual(plan.create.map((i) => i.id), ["a"]);
// The local record is lost: the marker pairs them again, and they are updated (not duplicated)
plan = planPush([a, b], [], new Map([["a", "S1"], ["b", "S2"]]));
assert.deepEqual([plan.create.length, plan.update.map((i) => `${i.id}:${i.systemId}`)], [0, ["a:S1", "b:S2"]]);
// "Push everything again"
plan = planPush([a], [{ id: "a", systemId: "S1", sig: sigOf(a) }], new Map([["a", "S1"]]), true);
assert.deepEqual([plan.keep.length, plan.update.length], [0, 1]);
// An entry id seen twice is pushed once
assert.equal(planPush([a, { ...a }], [], new Map()).create.length, 1);

// ---- settings: off by default, and a damaged data.json reads as off ----
assert.deepEqual(normalizeMacosPush(undefined), { enabled: false, calendar: "", confirmed: false, mapping: [] });
assert.equal(normalizeMacosPush({ enabled: true, calendar: "Work", confirmed: false }).enabled, false, "never on without the confirmation");
assert.equal(normalizeMacosPush({ enabled: true, calendar: "", confirmed: true }).enabled, false, "never on without a calendar");
assert.equal(normalizeMacosPush({ enabled: true, calendar: "Work", confirmed: true }).enabled, true);
assert.deepEqual(normalizeMacosPush({ mapping: [{ id: "a", systemId: "S" }, { id: "../", systemId: "S" }, { id: "a", systemId: "T" }, 5, null] }).mapping, [{ id: "a", systemId: "S", sig: "" }]);

// ---- hostile names and titles never reach the script text, only data ----
const hostile = [`Work "quoted"`, "back\\slash", "line one\nline two", "$(touch /tmp/otc_push_should_not_exist)", "`touch /tmp/otc_push_should_not_exist`", "'; do shell script \"x\" --", "-e", "--help"];
assert.ok(!WRITE_SCRIPT.includes("${"));
assert.ok(!/\beval\s*\(|new Function|doShellScript/.test(WRITE_SCRIPT));
for (const name of hostile) {
  const s = scanArgs(name);
  assert.equal(s.length, 6);
  assert.equal(s[3], WRITE_SCRIPT);
  assert.equal(s[5], `${ARG_MARK}${name}`);
  const p = pushArgs(name, { items: [{ ...(allDay as NonNullable<typeof allDay>), title: name, body: "b" }], remove: [] });
  assert.equal(p[3], WRITE_SCRIPT, "the program text is the constant, whatever the title says");
  assert.equal(p.length, 7);
  assert.equal(p[5], `${ARG_MARK}${name}`);
  assert.equal(JSON.parse(p[6].slice(ARG_MARK.length)).items[0].title, name);
}

// ---- the real execFile hands those arguments over byte for byte and runs nothing ----
const marked = hostile.map((h) => `${ARG_MARK}${h}`);
const echo = "console.log(JSON.stringify(process.argv.slice(1)))";

// ---- a model of the Calendar app, to run the write program's guard logic ----
interface FakeEvent { uid: string; description: string; summary: string; mine: boolean; recurrence?: string; gone?: boolean }
const makeApp = (events: FakeEvent[]) => {
  const view = (list: FakeEvent[]) =>
    Object.assign(list.map((e) => proxy(e)), {
      uid: () => list.map((e) => e.uid),
      description: () => list.map((e) => e.description),
    });
  const proxy = (e: FakeEvent) => ({
    description: () => e.description,
    uid: () => {
      if (e.gone) throw new Error("Can't get object.");
      return e.uid;
    },
    set summary(v: string) { e.summary = v; },
    set alldayEvent(_v: boolean) {},
    set startDate(_v: Date) {},
    set endDate(_v: Date) {},
    // Read as ev.recurrence(), written as ev.recurrence = ..., as in JXA
    get recurrence() { return () => e.recurrence ?? ""; },
    set recurrence(v: string) { e.recurrence = v; },
    raw: e,
  });
  let n = 100;
  const cal = {
    events: {
      whose: (q: Record<string, unknown>) => {
        if ("uid" in q) return view(events.filter((e) => e.uid === q.uid));
        const prefix = (q.description as { _beginsWith: string })._beginsWith;
        return view(events.filter((e) => e.description.startsWith(prefix)));
      },
      push: (created: { raw: FakeEvent }) => events.push(created.raw),
    },
  };
  const app = {
    calendars: { byName: () => cal },
    Event: (props: { summary: string; description: string }) => {
      const e: FakeEvent = { uid: `NEW${(n += 1)}`, description: props.description, summary: props.summary, mine: true };
      return proxy(e);
    },
    // As measured in the real app: deleting a repeating event is silently ignored
    // unless the series has been cut down to a single occurrence first
    delete: (p: { raw: FakeEvent }) => {
      if (p.raw.recurrence && !/COUNT=1(;|$)/.test(p.raw.recurrence)) return;
      events.splice(events.indexOf(p.raw), 1);
      p.raw.gone = true;
    },
  };
  return app;
};
const runScript = (events: FakeEvent[], args: string[]): string => {
  const app = makeApp(events);
  const sandbox = { Application: () => app, JSON, Date, String, Error };
  vm.createContext(sandbox);
  vm.runInContext(`${WRITE_SCRIPT}\nthis.out = run(${JSON.stringify(args.slice(4))});`, sandbox);
  return (sandbox as unknown as { out: string }).out;
};
const userEvent: FakeEvent = { uid: "USER1", description: "dentist", summary: "Dentist", mine: false };
const userEventWithMyUid: FakeEvent = { uid: "S9", description: "I wrote this myself", summary: "Mine", mine: false };
const pushedEvent: FakeEvent = { uid: "S1", description: `${noteFor("a")}`, summary: "Old", mine: true };
const pushedElsewhere: FakeEvent = { uid: "S2", description: `${noteFor("zzz")}`, summary: "Other id", mine: true };
const pushedWeekly: FakeEvent = { uid: "S3", description: `${noteFor("w")}`, summary: "Weekly", mine: true, recurrence: "FREQ=WEEKLY;INTERVAL=1" };
const events = [userEvent, userEventWithMyUid, pushedEvent, pushedElsewhere, pushedWeekly];
const item = (id: string, systemId: string | undefined, title: string) => ({ ...(allDay as NonNullable<typeof allDay>), id, systemId, title, body: "b" });

const scanned = parseScan(runScript(events, scanArgs("Work")));
assert.deepEqual([...scanned], [["a", "S1"], ["zzz", "S2"], ["w", "S3"]], "a scan lists only marked events");
const out = parseResults(
  runScript(events, pushArgs("Work", {
    items: [
      item("a", "S1", "Updated"), // ours: updated
      item("q", "S9", "Hijack"), // the uid of the user's own event: must be skipped
      item("zzz", "S1", "Wrong id"), // marker of another id on that uid: skipped
      item("new", undefined, "Fresh"), // created
    ],
    remove: [
      { id: "zzz", systemId: "S2" }, // ours: removed
      { id: "w", systemId: "S3" }, // ours and repeating: removed all the same
      { id: "u", systemId: "USER1" }, // the user's event: skipped
      { id: "u2", systemId: "S9" }, // the user's event with a marker-less note: skipped
    ],
  }))
);
assert.deepEqual(out.map((r) => `${r.id}:${r.result}`), ["a:updated", "q:skipped", "zzz:skipped", "new:created", "zzz:removed", "w:removed", "u:skipped", "u2:skipped"]);
assert.equal(userEvent.summary, "Dentist", "an event the user made is unchanged");
assert.equal(userEventWithMyUid.summary, "Mine");
assert.ok(events.includes(userEvent) && events.includes(userEventWithMyUid), "and still there");
assert.equal(pushedEvent.summary, "Updated");
assert.ok(!events.includes(pushedElsewhere), "the marked one is gone");
assert.ok(!events.includes(pushedWeekly), "a repeating one too");
assert.ok(events.some((e) => e.summary === "Fresh" && e.description.startsWith(markerFor("new"))), "new events carry the marker");

const main = async (): Promise<void> => {
// ---- applyPlan against a fake process: chunks, records, and skipped results left out ----
const calls: string[][] = [];
const many = Array.from({ length: CHUNK * 2 + 1 }, (_, i) => entry({ id: `e${i}` }));
const fake: ExecFile = (_file, args, options, callback) => {
  assert.equal(options.shell, false);
  calls.push(args);
  const payload = JSON.parse(args[6].slice(ARG_MARK.length)) as { items: Array<{ id: string }>; remove: Array<{ id: string; systemId: string }> };
  callback(null, JSON.stringify([...payload.items.map((i) => ({ id: i.id, systemId: `S-${i.id}`, result: "created" })), ...payload.remove.map((r) => ({ ...r, result: "removed" }))]), "");
  return undefined;
};
const bigPlan = planPush(many, [], new Map([["gone", "SG"]]));
const done = await applyPlan(fake, "Work", bigPlan);
assert.equal(calls.length, 3, "50 per process");
assert.deepEqual([done.created, done.removed, done.record.length], [many.length, 1, many.length]);
assert.equal(done.record[0].sig, signature(bigPlan.create[0]));
assert.equal((await removeAllPushed((_f, args, _o, cb) => { cb(null, args[5] === `${ARG_MARK}scan` ? "[]" : "[]", ""); return undefined; }, "Work")), 0);
const scanFake: ExecFile = (_f, args, _o, cb) => {
  if (args[4] === `${ARG_MARK}scan`) cb(null, JSON.stringify([{ systemId: "S1", note: noteFor("a") }, { systemId: "S2", note: "not ours" }]), "");
  else cb(null, JSON.stringify(JSON.parse(args[6].slice(ARG_MARK.length)).remove.map((r: object) => ({ ...r, result: "removed" }))), "");
  return undefined;
};
assert.deepEqual([...(await scanPushed(scanFake, "Work"))], [["a", "S1"]]);
assert.equal(await removeAllPushed(scanFake, "Work"), 1, "remove-all removes only what the marker found");

// ---- what was pushed is not shown back by the read side ----
const shown = expandMacEvents(
  parseMacEvents(JSON.stringify([
    { calendar: "Work", uid: "S1", title: "Pushed", start: "2026-12-29T10:00:00.000Z", end: "2026-12-29T11:00:00.000Z", allDay: false, recurrence: "", ours: true },
    { calendar: "Work", uid: "U1", title: "Mine", start: "2026-12-29T10:00:00.000Z", end: "2026-12-29T11:00:00.000Z", allDay: false, recurrence: "", ours: false },
  ])),
  { from: "2026-12-01", to: "2026-12-31" },
  { id: "m", name: "Mac", color: "#3d5a80" }
);
assert.deepEqual(shown.map((e) => e.title), ["Mine"]);

assert.equal(OSASCRIPT, "/usr/bin/osascript");
const argvBack = await runProcess(execFile as unknown as ExecFile, process.execPath, ["-e", echo, ...marked], { timeoutMs: 10_000, maxBytes: 1_000_000 });
assert.deepEqual(JSON.parse(argvBack), marked);

};

void main().then(() => console.log("macosPush.assert: ok"));
