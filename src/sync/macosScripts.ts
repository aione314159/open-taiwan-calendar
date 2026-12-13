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

/** Every argument starts with this, so none can ever look like an option to osascript. */
export const ARG_MARK = "a:";

/**
 * argv[0] is the operation:
 * - `list`: the names of the calendars in the Calendar app, as a JSON array.
 * - `events`: argv[1] and argv[2] are the first and last instants of the range
 *   (ISO 8601), argv[3] is a JSON array of calendar names; prints a JSON array of
 *   `{ calendar, uid, title, start, end, allDay, recurrence }`. Events that start
 *   before the end of the range and have not ended before its start are kept, and
 *   so is every repeating event (the caller expands those).
 */
export const READ_SCRIPT = `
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
      for (var k = 0; k < uids.length; k++) {
        if (!recs[k] && ends[k] < from) continue;
        out.push({
          calendar: name,
          uid: String(uids[k]),
          title: titles[k] === null ? '' : String(titles[k]),
          start: starts[k].toISOString(),
          end: ends[k].toISOString(),
          allDay: !!allDay[k],
          recurrence: recs[k] ? String(recs[k]) : ''
        });
      }
    }
    return JSON.stringify(out);
  }
  throw new Error('unknown operation');
}
`;
