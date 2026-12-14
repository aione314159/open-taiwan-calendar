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
 *   `{ calendar, uid, title, start, end, allDay, recurrence }`. Two queries per
 *   calendar, merged by uid: the events that overlap the range, and the repeating
 *   events that start before its end (the caller expands those). One query on
 *   "starts before the end" alone also returned every past event of the calendar,
 *   and fetching their fields took over 60 s on a holiday calendar (measured).
 *   Each query is resolved once and its events read one by one: asking a query
 *   for a field re-runs it per field (about 5 s each on the same calendar).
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
      var seen = {};
      var queries = [
        cals[i].events.whose({ _and: [{ endDate: { _greaterThan: from } }, { startDate: { _lessThan: to } }] }),
        cals[i].events.whose({ _and: [{ recurrence: { _beginsWith: 'FREQ' } }, { startDate: { _lessThan: to } }] })
      ];
      for (var q = 0; q < queries.length; q++) {
        // Resolved once, then read event by event: asking the query for a
        // field re-runs the query in the Calendar app for every field
        var found = queries[q]();
        for (var k = 0; k < found.length; k++) {
          var p = found[k].properties();
          var uid = String(p.uid);
          if (seen[uid]) continue;
          seen[uid] = true;
          out.push({
            calendar: name,
            uid: uid,
            title: p.summary === null || p.summary === undefined ? '' : String(p.summary),
            start: p.startDate.toISOString(),
            end: p.endDate.toISOString(),
            allDay: !!p.alldayEvent,
            recurrence: p.recurrence ? String(p.recurrence) : ''
          });
        }
      }
    }
    return JSON.stringify(out);
  }
  throw new Error('unknown operation');
}
`;
