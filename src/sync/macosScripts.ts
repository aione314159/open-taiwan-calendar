/**
 * The JavaScript-for-Automation programs the macOS bridge runs.
 *
 * They are constants. Nothing is ever concatenated into them: every value that
 * comes from the user (a calendar name) or from the calendar (a date range) goes
 * in as a separate command-line argument and is read back with `JSON.parse`
 * after the fixed marker is removed (see macosBridge.ts), so no text anyone can
 * type is ever part of the program text.
 *
 * These only read. The write program (issue 0090) is separate.
 */

import { MARKER_PREFIX } from "./macosPush";

/** Every argument starts with this, so none can ever look like an option to osascript. */
export const ARG_MARK = "a:";

/**
 * argv[0] is the operation:
 * - `list`: the names of the calendars in the Calendar app, as a JSON array.
 * - `events`: argv[1] and argv[2] are the first and last instants of the range
 *   (ISO 8601), argv[3] is a JSON array of calendar names; prints a JSON array of
 *   `{ calendar, uid, title, start, end, allDay, recurrence, ours }`, where `ours`
 *   marks an event this plugin pushed (so it is not shown back to its author). Events that start
 *   before the end of the range and have not ended before its start are kept, and
 *   so is every repeating event (the caller expands those).
 */
export const READ_SCRIPT = `
var MARKER = ${JSON.stringify(MARKER_PREFIX)};
function run(argv) {
  var args = argv.map(function (a) { return String(a).slice(2); });
  var op = args[0];
  var app = Application('Calendar');
  if (op === 'list') {
    return JSON.stringify(app.calendars.name());
  }
  if (op === 'events') {
    var from = new Date(args[1]);
    var to = new Date(args[2]);
    var wanted = JSON.parse(args[3]);
    var out = [];
    var cals = app.calendars();
    for (var i = 0; i < cals.length; i++) {
      var name = cals[i].name();
      if (wanted.indexOf(name) < 0) continue;
      var found = cals[i].events.whose({ startDate: { _lessThan: to } });
      var uids = found.uid();
      var titles = found.summary();
      var starts = found.startDate();
      var ends = found.endDate();
      var allDay = found.alldayEvent();
      var recs = found.recurrence();
      var notes = found.description();
      for (var k = 0; k < uids.length; k++) {
        if (!recs[k] && ends[k] < from) continue;
        out.push({
          calendar: name,
          uid: String(uids[k]),
          title: titles[k] === null ? '' : String(titles[k]),
          start: starts[k].toISOString(),
          end: ends[k].toISOString(),
          allDay: !!allDay[k],
          recurrence: recs[k] ? String(recs[k]) : '',
          ours: typeof notes[k] === 'string' && notes[k].indexOf(MARKER) === 0
        });
      }
    }
    return JSON.stringify(out);
  }
  throw new Error('unknown operation');
}
`;

/**
 * The program that writes. argv[0] is the operation, argv[1] the target calendar:
 * - `scan`: every event of that calendar whose notes start with the plugin's
 *   marker, as `[{ systemId, note }]`.
 * - `push`: argv[2] is JSON `{ items, remove }`. `items` are created (no
 *   `systemId`) or updated (with one); `remove` lists `{ id, systemId }`. An
 *   existing event is only ever changed or deleted after its notes are found to
 *   start with the marker of that very id; anything else is reported as
 *   `skipped` and left alone, so an event the user made can never be touched.
 *   Prints `[{ id, systemId, result }]`.
 *
 * The marker is the only constant inserted into the text, and it is fixed here.
 */
export const WRITE_SCRIPT = `
var MARKER = ${JSON.stringify(MARKER_PREFIX)};
function markerFor(id) { return MARKER + id + ']'; }
function owned(ev, id) {
  var note = ev.description();
  return typeof note === 'string' && note.indexOf(markerFor(id)) === 0;
}
function findById(cal, systemId) {
  var found = cal.events.whose({ uid: systemId });
  return found.length > 0 ? found[0] : null;
}
function run(argv) {
  var args = argv.map(function (a) { return String(a).slice(2); });
  var op = args[0];
  var app = Application('Calendar');
  var cal = app.calendars.byName(args[1]);
  if (op === 'scan') {
    var marked = cal.events.whose({ description: { _beginsWith: MARKER } });
    var uids = marked.uid();
    var notes = marked.description();
    var out = [];
    for (var i = 0; i < uids.length; i++) {
      out.push({ systemId: String(uids[i]), note: String(notes[i]).slice(0, 200) });
    }
    return JSON.stringify(out);
  }
  if (op === 'push') {
    var plan = JSON.parse(args[2]);
    var results = [];
    plan.items.forEach(function (item) {
      var ev = item.systemId ? findById(cal, item.systemId) : null;
      if (item.systemId && (!ev || !owned(ev, item.id))) {
        results.push({ id: item.id, systemId: item.systemId, result: 'skipped' });
        return;
      }
      if (ev) {
        ev.summary = item.title;
        ev.alldayEvent = item.allDay;
        ev.startDate = new Date(item.start);
        ev.endDate = new Date(item.end);
        if (item.recurrence) ev.recurrence = item.recurrence;
        results.push({ id: item.id, systemId: String(ev.uid()), result: 'updated' });
        return;
      }
      var created = app.Event({
        summary: item.title,
        startDate: new Date(item.start),
        endDate: new Date(item.end),
        alldayEvent: item.allDay,
        description: markerFor(item.id) + '\\n' + String(item.body)
      });
      cal.events.push(created);
      if (item.recurrence) created.recurrence = item.recurrence;
      results.push({ id: item.id, systemId: String(created.uid()), result: 'created' });
    });
    plan.remove.forEach(function (gone) {
      var ev = findById(cal, gone.systemId);
      if (!ev || !owned(ev, gone.id)) {
        results.push({ id: gone.id, systemId: gone.systemId, result: 'skipped' });
        return;
      }
      app.delete(ev);
      results.push({ id: gone.id, systemId: gone.systemId, result: 'removed' });
    });
    return JSON.stringify(results);
  }
  throw new Error('unknown operation');
}
`;
