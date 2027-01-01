import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import { parseCalendar, parseDuration, parseLine } from '../src/ics.js';
import { epochToWall, resolveZone, wallToEpoch } from '../src/tz.js';
import { expandRule, parseRule } from '../src/rrule.js';
import { readZip } from '../src/zip.js';
import { findOwner, groupSeries, hoursByDay, listMeetings, lookBack, totalHours } from '../src/analyze.js';
import { applyChoices, focusCalendar, focusSlots, planText, result, shorterMinutes, suggest } from '../src/plan.js';
import { pictureSVG, yearGrid } from '../src/grid.js';
import { sampleCalendar } from '../src/sample.js';

const DAY = 86400000;
const YEAR = { from: Date.UTC(2027, 0, 1), to: Date.UTC(2028, 0, 1), zone: 'America/New_York' };
const ME = 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.com';
const YOU = 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:you@example.com';
const wrap = (...events) => ['BEGIN:VCALENDAR', 'X-WR-CALNAME:me@example.com',
  ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
const run = (text, more = {}) => {
  const calendars = [].concat(text).map(parseCalendar);
  return listMeetings(calendars, { ...YEAR, owner: findOwner(calendars), ...more });
};
const at = (m) => new Date(m.start).toISOString().slice(0, 16);

test('recurrence rules match python-dateutil on 600 random rules', () => {
  const cases = JSON.parse(readFileSync(new URL('./rrule_cases.json', import.meta.url)));
  assert.equal(cases.length, 600);
  for (const c of cases) {
    const rule = parseRule(c.rule);
    const start = Date.parse(`${c.start}Z`);
    const limit = rule.until && Date.parse(rule.until.replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/, '$1-$2-$3T$4:$5:$6Z'));
    const got = expandRule(rule, start, Date.UTC(2026, 0, 1), Date.UTC(2028, 0, 1), limit ? (w) => w <= limit : undefined)
      .map((t) => new Date(t).toISOString().slice(0, 16).replace(/[-:]/g, ''));
    assert.deepEqual(got, c.dates, `${c.rule} from ${c.start}`);
  }
});

test('reads folded lines, quoted parameters and escaped text', () => {
  const cal = parseCalendar(wrap(['UID:a', 'SUMMARY:Plan\\, review \\; and a long ti', ' tle', 'DTSTART:20270104T150000Z', 'DURATION:PT45M',
    'ATTENDEE;CN="Lee: Ops; West";PARTSTAT=ACCEPTED:mailto:Lee@Example.com']));
  assert.equal(cal.events[0].title, 'Plan, review ; and a long title');
  assert.deepEqual(cal.events[0].attendees[0], { email: 'lee@example.com', status: 'ACCEPTED', room: false });
  assert.equal(cal.events[0].duration, 45 * 60000);
  assert.equal(parseLine('no colon here'), null);
  assert.equal(parseDuration('P1DT2H'), 26 * 3600000);
  assert.throws(() => parseCalendar('hello'), /not a calendar export/);
});

test('ignores alarms and time zone blocks inside an export', () => {
  const text = ['BEGIN:VCALENDAR', 'BEGIN:VTIMEZONE', 'TZID:America/New_York', 'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD', 'END:VTIMEZONE',
    'BEGIN:VEVENT', 'UID:a', 'SUMMARY:Real title', 'DTSTART:20270104T150000Z', 'DTEND:20270104T160000Z', 'BEGIN:VALARM', 'SUMMARY:Alarm', 'DURATION:PT5M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
  const cal = parseCalendar(text);
  assert.equal(cal.events.length, 1);
  assert.equal(cal.events[0].title, 'Real title');
  assert.equal(cal.events[0].duration, undefined);
});

test('a weekly meeting keeps its clock time across a daylight saving change', () => {
  const { meetings } = run(wrap(['UID:a', 'SUMMARY:Sync', 'DTSTART;TZID=America/New_York:20270301T090000', 'DTEND;TZID=America/New_York:20270301T100000', 'RRULE:FREQ=WEEKLY;COUNT=4', ME, YOU]));
  assert.deepEqual(meetings.map(at), ['2027-03-01T09:00', '2027-03-08T09:00', '2027-03-15T09:00', '2027-03-22T09:00']);
});

test('a London meeting moves on a New York calendar while the clocks disagree', () => {
  const { meetings } = run(wrap(['UID:a', 'SUMMARY:Sync', 'DTSTART;TZID=GMT Standard Time:20270308T140000', 'DTEND;TZID=GMT Standard Time:20270308T150000', 'RRULE:FREQ=WEEKLY;COUNT=4', ME, YOU]));
  assert.deepEqual(meetings.map(at), ['2027-03-08T09:00', '2027-03-15T10:00', '2027-03-22T10:00', '2027-03-29T09:00']);
});

test('time zone conversions survive the gap and the repeat', () => {
  const ny = 'America/New_York';
  assert.equal(epochToWall(wallToEpoch(Date.UTC(2027, 2, 14, 2, 30), ny), ny), Date.UTC(2027, 2, 14, 3, 30));
  assert.equal(epochToWall(wallToEpoch(Date.UTC(2027, 10, 7, 1, 30), ny), ny), Date.UTC(2027, 10, 7, 1, 30));
  for (let t = Date.UTC(2027, 0, 1); t < YEAR.to; t += 7 * 3600000) assert.equal(epochToWall(wallToEpoch(epochToWall(t, ny), ny), ny), epochToWall(t, ny));
  assert.equal(resolveZone('Pacific Standard Time'), 'America/Los_Angeles');
  assert.equal(resolveZone('Nowhere/Nothing'), null);
});

test('removed, moved and cancelled dates in a series are honoured', () => {
  const base = ['DTSTART;TZID=America/New_York:20270104T100000', 'DTEND;TZID=America/New_York:20270104T110000'];
  const { meetings, skipped } = run(wrap(
    ['UID:a', 'SUMMARY:Sync', ...base, 'RRULE:FREQ=WEEKLY;COUNT=5', 'EXDATE;TZID=America/New_York:20270111T100000', ME, YOU],
    ['UID:a', 'SUMMARY:Sync moved', 'RECURRENCE-ID;TZID=America/New_York:20270118T100000', 'DTSTART;TZID=America/New_York:20270119T140000', 'DTEND;TZID=America/New_York:20270119T143000', ME, YOU],
    ['UID:a', 'SUMMARY:Sync', 'RECURRENCE-ID:20270125T150000Z', 'STATUS:CANCELLED', 'DTSTART:20270125T150000Z', 'DTEND:20270125T160000Z', ME, YOU],
  ));
  assert.deepEqual(meetings.map(at), ['2027-01-04T10:00', '2027-01-19T14:00', '2027-02-01T10:00']);
  assert.equal(new Set(meetings.map((m) => m.series)).size, 1);
  assert.equal(skipped.cancelled, 1);
});

test('only real meetings count by default', () => {
  const when = ['DTSTART:20270104T150000Z', 'DTEND:20270104T160000Z'];
  const text = wrap(
    ['UID:1', 'SUMMARY:Counts', ...when, ME, YOU],
    ['UID:2', 'SUMMARY:All day', 'DTSTART;VALUE=DATE:20270104', 'DTEND;VALUE=DATE:20270105', ME, YOU],
    ['UID:3', 'SUMMARY:Declined', ...when, 'ATTENDEE;PARTSTAT=DECLINED:mailto:me@example.com', YOU],
    ['UID:4', 'SUMMARY:Free', ...when, 'TRANSP:TRANSPARENT', ME, YOU],
    ['UID:5', 'SUMMARY:Solo block', ...when, ME],
    ['UID:6', 'SUMMARY:Just a room', ...when, ME, 'ATTENDEE;CUTYPE=RESOURCE:mailto:room@resource.calendar.google.com'],
    ['UID:7', 'SUMMARY:Overnight', 'DTSTART:20270104T150000Z', 'DTEND:20270106T160000Z', ME, YOU],
  );
  const { meetings, skipped } = run(text);
  assert.deepEqual(meetings.map((m) => m.title), ['Counts']);
  assert.deepEqual(skipped, { 'all day': 1, declined: 1, 'marked free': 1, 'nobody else invited': 2, 'longer than 12 hours': 1 });
  assert.equal(run(text, { countSolo: true }).meetings.length, 3);
});

test('the same event in two calendars counts once, and overlaps are not double counted', () => {
  const one = wrap(['UID:a', 'SUMMARY:One', 'DTSTART:20270104T150000Z', 'DTEND:20270104T160000Z', ME, YOU]);
  assert.equal(run([one, one]).meetings.length, 1);
  const { meetings } = run(wrap(
    ['UID:a', 'SUMMARY:One', 'DTSTART:20270104T150000Z', 'DTEND:20270104T170000Z', ME, YOU],
    ['UID:b', 'SUMMARY:Inside', 'DTSTART:20270104T153000Z', 'DTEND:20270104T160000Z', ME, YOU],
    ['UID:c', 'SUMMARY:Overlaps', 'DTSTART:20270104T163000Z', 'DTEND:20270104T180000Z', ME, YOU],
  ));
  assert.equal(totalHours(meetings), 3);
});

test('a series split with "this and following" stays one line', () => {
  const { meetings } = run(wrap(
    ['UID:abc@google.com', 'SUMMARY:Sync', 'DTSTART:20270104T150000Z', 'DTEND:20270104T160000Z', 'RRULE:FREQ=WEEKLY;UNTIL=20270125T145959Z', ME, YOU],
    ['UID:abc_R20270125T150000@google.com', 'SUMMARY:Sync', 'DTSTART:20270125T150000Z', 'DTEND:20270125T153000Z', 'RRULE:FREQ=WEEKLY;COUNT=3', ME, YOU],
  ));
  assert.equal(meetings.length, 6);
  assert.equal(groupSeries(meetings).series.length, 1);
});

test('unreadable rules and zones are reported, not hidden', () => {
  const { meetings, warnings } = run(wrap(['UID:a', 'SUMMARY:Odd', 'DTSTART;TZID=Made Up Time:20270104T100000', 'DTEND;TZID=Made Up Time:20270104T110000', 'RRULE:FREQ=HOURLY', ME, YOU]));
  assert.equal(meetings.length, 1);
  assert.equal(warnings.length, 2);
});

test('finds the owner from the calendar name or from who is in everything', () => {
  const text = wrap(['UID:a', 'DTSTART:20270104T150000Z', ME, YOU], ['UID:b', 'DTSTART:20270105T150000Z', ME]).replace('X-WR-CALNAME:me@example.com', 'X-WR-CALNAME:Work');
  assert.deepEqual([...findOwner([parseCalendar(text)])], ['me@example.com']);
  assert.deepEqual([...findOwner([parseCalendar(text)], ' Other@Example.com ')], ['other@example.com']);
});

test('reads both stored and compressed files out of a zip', async () => {
  const entry = (name, text, pack) => {
    const raw = Buffer.from(text);
    const data = pack ? deflateRawSync(raw) : raw;
    const meta = Buffer.alloc(26);
    meta.writeUInt16LE(20, 0); meta.writeUInt16LE(pack ? 8 : 0, 4);
    meta.writeUInt32LE(data.length, 14); meta.writeUInt32LE(raw.length, 18); meta.writeUInt16LE(name.length, 22);
    return { name: Buffer.from(name), data, meta };
  };
  const entries = [entry('a.ics', 'first', false), entry('b.ics', 'second '.repeat(500), true), entry('notes.txt', 'skip me', true)];
  const parts = []; const index = []; let offset = 0;
  for (const e of entries) {
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), e.meta, e.name, e.data]);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(offset, 10);
    index.push(Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.alloc(2), e.meta, tail, e.name]));
    parts.push(local); offset += local.length;
  }
  const dir = Buffer.concat(index);
  const end = Buffer.alloc(22); end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(3, 8); end.writeUInt16LE(3, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  const files = await readZip(Buffer.concat([...parts, dir, end]));
  assert.deepEqual(files.map((f) => f.name), ['a.ics', 'b.ics']);
  assert.equal(files[1].text, 'second '.repeat(500));
  await assert.rejects(readZip(Buffer.from('PK nope')), /could not be read/);
});

const sample = () => {
  const calendars = [parseCalendar(sampleCalendar(2027))];
  return listMeetings(calendars, { ...YEAR, owner: findOwner(calendars) }).meetings;
};

test('each choice changes the year by the amount it says', () => {
  const { meetings } = run(wrap(['UID:a', 'SUMMARY:Sync', 'DTSTART:20270104T150000Z', 'DTEND:20270104T160000Z', 'RRULE:FREQ=WEEKLY;COUNT=10', ME, YOU]));
  const key = meetings[0].series;
  const won = (c) => result(meetings, { [key]: c }).wonBack;
  assert.deepEqual([won('keep'), won('shorter'), won('less'), won('drop')], [0, 5, 5, 10]);
  assert.deepEqual([15, 25, 30, 45, 60, 90].map(shorterMinutes), [10, 15, 15, 25, 30, 45]);
  assert.equal(applyChoices(meetings, {}).length, 10);
});

test('the suggestion never touches one on ones or rare meetings', () => {
  const meetings = sample();
  const { series } = groupSeries(meetings);
  const choices = suggest(series);
  for (const s of series) if (s.people === 2 || s.perWeek < 0.4) assert.equal(choices[s.key], undefined, s.title);
  const o = result(meetings, choices);
  assert.ok(o.wonBack > 0 && o.wonBack < o.before);
  assert.ok(Math.abs(o.before - o.after - o.wonBack) < 1e-9);
});

test('focus blocks are real weekly events inside the year', () => {
  const meetings = sample();
  const { series } = groupSeries(meetings);
  const o = result(meetings, Object.fromEntries(series.map((s) => [s.key, 'drop'])));
  const slots = focusSlots(o.left, YEAR, o.wonBack);
  assert.ok(slots.length >= 3);
  assert.equal(new Set(slots.map((s) => s.weekday)).size, slots.length);
  const text = focusCalendar(slots, YEAR, 0);
  const back = listMeetings([parseCalendar(text)], { ...YEAR, owner: new Set(), countSolo: true }).meetings;
  assert.ok(back.length >= slots.length * 52);
  assert.equal(totalHours(back), back.length * 2);
  assert.deepEqual(focusSlots(meetings, YEAR, 10), []);
});

test('looking back counts tight turnarounds and days with no room', () => {
  const m = (h1, h2, d = 4) => ({ start: Date.UTC(2027, 0, d, h1), end: Date.UTC(2027, 0, d, h2) });
  const r = lookBack([m(9, 10), m(10, 11), m(12, 13), m(14, 16), m(9, 10, 5)]);
  assert.equal(r.hours, 6);
  assert.equal(r.backToBack, 1 / 5);
  assert.equal(r.noRoom, 1);
  assert.equal(r.meetingDays, 2);
  assert.equal(lookBack([]), null);
});

test('the grid draws every weekday and the picture leaks no meeting details', () => {
  const meetings = sample();
  const { series } = groupSeries(meetings);
  const o = result(meetings, suggest(series));
  const grid = yearGrid({ year: 2027, from: YEAR.from, before: o.daysBefore, after: o.daysAfter, width: 1000 });
  assert.equal(grid.svg.match(/<g/g).length, 261);
  assert.equal(grid.svg.match(/<text/g).length, 12);
  const picture = pictureSVG({ year: 2027, from: YEAR.from, outcome: o, sample: false });
  for (const s of series) assert.ok(!picture.includes(s.title), s.title);
  assert.ok(!/@|NaN|undefined/.test(picture));
  for (let y = 2024; y < 2034; y++) assert.ok(yearGrid({ year: y, from: 0, before: new Map(), after: new Map(), width: 900, bands: 2 }).svg.match(/<text/g).length === 12, String(y));
  assert.match(planText(series, suggest(series), o, 2027), /Could we try/);
  assert.equal([...hoursByDay(meetings).keys()].every((d) => d % DAY === 0), true);
});
