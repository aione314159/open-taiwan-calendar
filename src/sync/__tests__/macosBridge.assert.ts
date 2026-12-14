import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { BridgeError, looksUnauthorized, runProcess } from "../bridgeProcess";
import type { ExecFile } from "../bridgeProcess";
import { covers, rangeAround } from "../external";
import {
  OSASCRIPT,
  buildOsascriptArgs,
  expandMacEvents,
  listCalendars,
  parseCalendarNames,
  parseMacEvents,
  readCalendarEvents,
} from "../macosBridge";
import { ARG_MARK, READ_SCRIPT } from "../macosScripts";

// The Calendar app shows the machine's clock; fix it so the times below are exact
process.env.TZ = "Asia/Taipei";

// Every nasty thing a calendar name or title could hold. None of it may become
// a command or a piece of the script: it must arrive as one plain argument.
const hostile = [
  `Work "quoted"`,
  `back\\slash`,
  "line one\nline two",
  "$(touch /tmp/otc_should_not_exist)",
  "`touch /tmp/otc_should_not_exist`",
  "; rm -rf / #",
  "' || true; echo '",
  "-e",
  "--help",
  "‮\u0000bidi",
  "a".repeat(5000),
];

// ---- the script is a constant with no place for text to be spliced in ----
assert.ok(!READ_SCRIPT.includes("${"), "no template placeholder in the program");
assert.ok(!/\beval\s*\(|new Function|doShellScript|currentApplication\(\)\.includeStandardAdditions/.test(READ_SCRIPT), "the program runs no shell and evals nothing");
assert.ok(READ_SCRIPT.includes("JSON.parse(args[3])"), "calendar names are read back as data");

// ---- argument arrays: the program verbatim, every user value one marked argument ----
const argv = buildOsascriptArgs(READ_SCRIPT, ["events", "2026-12-01T00:00:00.000Z", "2026-12-31T00:00:00.000Z", JSON.stringify(hostile)]);
assert.deepEqual(argv.slice(0, 3), ["-l", "JavaScript", "-e"]);
assert.equal(argv[3], READ_SCRIPT, "the program text is never altered");
assert.equal(argv.length, 4 + 4);
for (const arg of argv.slice(4)) assert.ok(arg.startsWith(ARG_MARK));
for (const name of hostile) {
  const built = buildOsascriptArgs(READ_SCRIPT, [name]);
  assert.equal(built.length, 5, "one name is one argument, however many lines or quotes it holds");
  assert.equal(built[4], `${ARG_MARK}${name}`);
  assert.equal(built[3], READ_SCRIPT);
  assert.ok(!built[4].startsWith("-"), "nothing a user types can look like an option");
}
assert.equal(OSASCRIPT, "/usr/bin/osascript");

// ---- the real execFile with an argument array: hostile text arrives byte for byte, nothing runs ----
const echoArgs = "console.log(JSON.stringify(process.argv.slice(1)))";
const marked = hostile.map((h) => `${ARG_MARK}${h}`).filter((h) => !h.includes("\u0000"));
const run = async (): Promise<void> => {
  const out = await runProcess(execFile as unknown as ExecFile, process.execPath, ["-e", echoArgs, ...marked], {
    timeoutMs: 10_000,
    maxBytes: 1_000_000,
  });
  assert.deepEqual(JSON.parse(out), marked, "every argument arrived exactly as written");

  // ---- the bridge sends a name list as one JSON argument and reads the answer back ----
  const seen: string[][] = [];
  const fake: ExecFile = (file, args, options, callback) => {
    seen.push([file, ...args]);
    assert.equal(options.shell, false);
    assert.ok(options.timeout > 0 && options.maxBuffer > 0, "a time limit and an output limit are always set");
    callback(null, "[]", "");
    return undefined;
  };
  const range = { from: "2026-12-01", to: "2026-12-31" };
  await readCalendarEvents(fake, hostile, range, { id: "m", name: "Mac", color: "#3d5a80" });
  // One run per calendar, so the time limit is per calendar
  assert.equal(seen.length, hostile.length);
  seen.forEach((call, i) => {
    assert.equal(call[0], OSASCRIPT);
    assert.equal(call[4], READ_SCRIPT);
    assert.equal(call[5], `${ARG_MARK}events`);
    assert.deepEqual(JSON.parse(call[8].slice(ARG_MARK.length)), [hostile[i]], "each name reaches the script as JSON data, unchanged");
  });
  // No names: nothing is run at all
  await readCalendarEvents(fake, [], range, { id: "m", name: "Mac", color: "#3d5a80" });
  assert.equal(seen.length, hostile.length);

  // ---- limits: a process that never ends, or never stops talking, is stopped ----
  await assert.rejects(
    runProcess(execFile as unknown as ExecFile, process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { timeoutMs: 300, maxBytes: 1000 }),
    (e: unknown) => e instanceof BridgeError && e.failure === "unavailable"
  );
  await assert.rejects(
    runProcess(execFile as unknown as ExecFile, process.execPath, ["-e", "process.stdout.write('x'.repeat(200000))"], { timeoutMs: 10_000, maxBytes: 1000 }),
    (e: unknown) => e instanceof BridgeError && e.failure === "unavailable"
  );

  // ---- a refused permission is told apart from a failure ----
  const refuse = (stderr: string): ExecFile => (_f, _a, _o, callback) => {
    callback(Object.assign(new Error("failed"), { code: 1 }), "", stderr);
    return undefined;
  };
  await assert.rejects(
    listCalendars(refuse("execution error: Not authorized to send Apple events to Calendar. (-1743)")),
    (e: unknown) => e instanceof BridgeError && e.failure === "unauthorized"
  );
  await assert.rejects(
    listCalendars(refuse("some other failure (-600)")),
    (e: unknown) => e instanceof BridgeError && e.failure === "unavailable"
  );
  assert.ok(looksUnauthorized("(-1743)") && !looksUnauthorized("fine"));
};

// ---- reading the answer: only usable values survive ----
assert.deepEqual(parseCalendarNames('["Home","Work",3,null,"Home",""]'), ["Home", "Work"]);
assert.throws(() => parseCalendarNames("not json"), (e: unknown) => e instanceof BridgeError && e.failure === "unreadable");
assert.throws(() => parseCalendarNames('{"a":1}'), (e: unknown) => e instanceof BridgeError);
const events = parseMacEvents(
  JSON.stringify([
    { calendar: "Home", uid: "u1", title: "  Dinner\nout ", start: "2026-12-29T10:00:00.000Z", end: "2026-12-29T12:00:00.000Z", allDay: false, recurrence: "" },
    { calendar: "Home", uid: "u2", title: "Bad date", start: "nope", end: "2026-12-29T12:00:00.000Z" },
    { uid: 5, start: "2026-12-29T10:00:00.000Z", end: "2026-12-29T12:00:00.000Z" },
    "junk",
    null,
  ])
);
assert.equal(events.length, 1);
assert.equal(events[0].title, "Dinner out");

// ---- expansion: times on the local clock, all-day end handling, repeating events ----
const src = { id: "m", name: "Mac", color: "#3d5a80" };
const range = { from: "2026-12-01", to: "2026-12-31" };
const one = expandMacEvents(events, range, src);
assert.deepEqual(one.map((e) => [e.uid, e.start, e.end, e.startTime, e.endTime]), [["u1@2026-12-29", "2026-12-29", "2026-12-29", "18:00", "20:00"]]);
// All-day, ending at the start of the next day (exclusive) or at the last second of its own day
const allDay = expandMacEvents(
  parseMacEvents(
    JSON.stringify([
      { calendar: "H", uid: "a", title: "Trip", start: "2026-12-19T16:00:00.000Z", end: "2026-12-22T16:00:00.000Z", allDay: true, recurrence: "" },
      { calendar: "H", uid: "b", title: "Day", start: "2026-12-19T16:00:00.000Z", end: "2026-12-20T15:59:59.000Z", allDay: true, recurrence: "" },
    ])
  ),
  range,
  src
);
assert.deepEqual(allDay.map((e) => [e.start, e.end, e.startTime]), [["2026-12-20", "2026-12-22", undefined], ["2026-12-20", "2026-12-20", undefined]]);
// A weekly event that began long before the range: one marker per week inside it
const weekly = expandMacEvents(
  parseMacEvents(
    JSON.stringify([{ calendar: "H", uid: "w", title: "Standup", start: "2026-06-01T01:00:00.000Z", end: "2026-06-01T02:00:00.000Z", allDay: false, recurrence: "FREQ=WEEKLY;INTERVAL=1" }])
  ),
  range,
  src
);
assert.deepEqual(weekly.map((e) => e.start), ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
assert.equal(new Set(weekly.map((e) => e.uid)).size, 4, "the system id plus the day is unique per occurrence");
assert.deepEqual([weekly[0].startTime, weekly[0].endTime], ["09:00", "10:00"]);
// A rule the plugin cannot express: only the event's own first occurrence
const odd = expandMacEvents(
  parseMacEvents(
    JSON.stringify([{ calendar: "H", uid: "o", title: "Odd", start: "2026-12-10T01:00:00.000Z", end: "2026-12-10T02:00:00.000Z", allDay: false, recurrence: "FREQ=DAILY;COUNT=5" }])
  ),
  range,
  src
);
assert.deepEqual(odd.map((e) => e.start), ["2026-12-10"]);
// Outside the range: nothing
assert.deepEqual(expandMacEvents(events, { from: "2027-01-01", to: "2027-01-31" }, src), []);

// ---- the range a month needs, and when it has to be read again ----
assert.deepEqual(rangeAround("2026-12-14"), { from: "2026-10-20", to: "2027-02-11" });
assert.equal(covers(rangeAround("2026-12-14"), rangeAround("2026-12-02")), true);
assert.equal(covers(rangeAround("2026-12-14"), rangeAround("2027-01-10")), false);
assert.equal(covers(undefined, rangeAround("2026-12-14")), false);

void run().then(() => console.log("macosBridge.assert: ok"));
