// Turns parsed calendars into meetings, and meetings into hours.

import { epochToWall, wallToEpoch } from './tz.js';
import { expandRule, isSupported, parseRule } from './rrule.js';

export const DAY = 86400000;
export const HOUR = 3600000;
const MAX_MEETING = 12 * HOUR;

const isPerson = (e) => e.includes('@')
  && !/@(group|resource)\.calendar\.google\.com$/.test(e)
  && !/@import\.calendar\.google\.com$/.test(e);

/** The addresses that belong to the person whose calendar this is. */
export function findOwner(calendars, override = '') {
  if (override.trim()) return new Set(override.toLowerCase().split(/[\s,;]+/).filter(Boolean));
  const named = calendars.map((c) => c.name.toLowerCase()).filter((n) => /^\S+@\S+$/.test(n) && isPerson(n));
  if (named.length) return new Set(named);
  const seen = new Map();
  for (const ev of calendars.flatMap((c) => c.events)) {
    for (const who of new Set([...ev.attendees.filter((a) => !a.room).map((a) => a.email), ev.organizer])) {
      if (who && isPerson(who)) seen.set(who, (seen.get(who) || 0) + 1);
    }
  }
  const top = [...seen].sort((a, b) => b[1] - a[1])[0];
  return new Set(top ? [top[0]] : []);
}

/** True when no event says who was invited, as in some Outlook exports. */
export const hasNoGuests = (calendars) => calendars.every((c) => c.events.every((e) => !e.attendees.length && !e.organizer));

/** Why an event is left out, or '' when it counts as a meeting. */
export function skipReason(ev, owner, countSolo) {
  if (ev.start.dateOnly) return 'all day';
  if (ev.status === 'CANCELLED') return 'cancelled';
  if (ev.free || ev.busy === 'FREE') return 'marked free';
  if (ev.attendees.some((a) => owner.has(a.email) && a.status === 'DECLINED')) return 'declined';
  const length = lengthOf(ev);
  if (!(length > 0)) return 'no length';
  if (length > MAX_MEETING) return 'longer than 12 hours';
  if (!countSolo && peopleIn(ev, owner) < 2) return 'nobody else invited';
  return '';
}

function lengthOf(ev) {
  if (ev.duration) return ev.duration;
  if (!ev.end || ev.end.dateOnly) return 0;
  if (ev.end.zone === ev.start.zone) return ev.end.wall - ev.start.wall;
  return wallToEpoch(ev.end.wall, ev.end.zone || 'UTC') - wallToEpoch(ev.start.wall, ev.start.zone || 'UTC');
}

/** Everyone in the meeting, including the calendar's owner. Rooms do not count. */
export function peopleIn(ev, owner) {
  const others = new Set(ev.attendees.filter((a) => !a.room && !owner.has(a.email)).map((a) => a.email));
  if (ev.organizer && isPerson(ev.organizer) && !owner.has(ev.organizer)) others.add(ev.organizer);
  return others.size + 1;
}

const titleKey = (t) => t.toLowerCase().replace(/\s+/g, ' ').trim();
const baseUid = (uid = '') => uid.replace(/_R\d{8}(T\d{6}Z?)?(?=@|$)/, '');

/**
 * Every meeting between two wall clock times in the viewer's zone.
 * Returns {meetings, skipped, warnings}.
 */
export function listMeetings(calendars, { from, to, zone, owner, countSolo = false }) {
  const warnings = new Set();
  const skipped = {};
  const meetings = [];
  const seen = new Set();
  const overrides = new Map();
  const masters = new Map();
  const unique = [];
  for (const c of calendars) {
    for (const z of c.unknownZones) warnings.add(`Time zone "${z}" was not recognised, so those meetings use your own time zone.`);
    for (const ev of c.events) {
      const id = `${ev.uid}|${ev.recurrenceId ? ev.recurrenceId.wall : ''}|${ev.uid ? '' : ev.start.wall + ev.title}`;
      if (seen.has(id)) continue;
      seen.add(id);
      unique.push(ev);
      if (ev.recurrenceId) {
        if (!overrides.has(ev.uid)) overrides.set(ev.uid, new Set());
        const r = ev.recurrenceId;
        overrides.get(ev.uid).add(r.dateOnly ? r.wall : wallToEpoch(r.wall, r.zone || zone));
      } else masters.set(ev.uid, ev);
    }
  }
  const add = (ev, epoch) => {
    const start = epochToWall(epoch, zone);
    if (start < from || start >= to) return;
    const why = skipReason(ev, owner, countSolo);
    if (why) { skipped[why] = (skipped[why] || 0) + 1; return; }
    const repeats = ev.rules.length > 0 || ev.rdates.length > 0 || Boolean(ev.recurrenceId);
    const title = (ev.recurrenceId && masters.get(ev.uid)?.title) || ev.title || 'Untitled meeting';
    meetings.push({
      start, end: start + lengthOf(ev), title, people: peopleIn(ev, owner),
      series: repeats ? `r:${baseUid(ev.uid)}` : `t:${titleKey(title)}`, repeats,
    });
  };
  for (const ev of unique) {
    const evZone = ev.start.zone || zone;
    const epochOf = (wall) => wallToEpoch(wall, evZone);
    if (ev.recurrenceId || (!ev.rules.length && !ev.rdates.length)) { add(ev, epochOf(ev.start.wall)); continue; }
    if (ev.start.dateOnly) continue;
    const taken = new Set(overrides.get(ev.uid) || []);
    for (const x of ev.exdates) {
      // A date with no time removes whatever falls on that day.
      if (x.dateOnly) taken.add(`day${x.wall}`);
      else taken.add(wallToEpoch(x.wall, x.zone || evZone));
    }
    const walls = new Set(ev.rdates.map((r) => (r.zone && r.zone !== evZone
      ? epochToWall(wallToEpoch(r.wall, r.zone), evZone) : r.wall)));
    for (const text of ev.rules) {
      const rule = parseRule(text);
      if (!isSupported(rule)) { warnings.add(`"${ev.title}" repeats in a way this tool does not read, so only its first date counts.`); walls.add(ev.start.wall); continue; }
      const until = rule.until && /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(rule.until);
      const limit = until && Date.UTC(+until[1], until[2] - 1, +until[3], +(until[4] ?? 23), +(until[5] ?? 59), +(until[6] ?? 59));
      const inside = !until ? undefined : (w) => (until[7] ? epochOf(w) : w) <= limit;
      for (const w of expandRule(rule, ev.start.wall, from - 2 * DAY, to + 2 * DAY, inside)) walls.add(w);
    }
    for (const w of walls) {
      const epoch = epochOf(w);
      if (!taken.has(epoch) && !taken.has(`day${Math.floor(w / DAY) * DAY}`)) add(ev, epoch);
    }
  }
  meetings.sort((a, b) => a.start - b.start || a.end - b.end);
  return { meetings, skipped, warnings: [...warnings] };
}

/** Hours per day, with overlapping meetings counted once. Keys are wall clock midnights. */
export function hoursByDay(meetings) {
  const days = new Map();
  const reach = new Map();
  for (const m of [...meetings].sort((a, b) => a.start - b.start)) {
    const day = Math.floor(m.start / DAY) * DAY;
    const from = Math.max(m.start, reach.get(day) ?? -Infinity);
    if (m.end > from) {
      days.set(day, (days.get(day) || 0) + (m.end - from) / HOUR);
      reach.set(day, m.end);
    }
  }
  return days;
}

export const totalHours = (meetings) => [...hoursByDay(meetings).values()].reduce((a, b) => a + b, 0);

/** Groups meetings into repeating series plus whatever happens only once or twice. */
export function groupSeries(meetings) {
  const groups = new Map();
  for (const m of meetings) {
    if (!groups.has(m.series)) groups.set(m.series, []);
    groups.get(m.series).push(m);
  }
  const series = [];
  let oneOffs = [];
  for (const [key, list] of groups) {
    if (list.length < 3 && !(list[0].repeats && list.length > 1)) { oneOffs = oneOffs.concat(list); continue; }
    const lengths = list.map((m) => (m.end - m.start) / 60000).sort((a, b) => a - b);
    const weeks = Math.max(1, (list.at(-1).start - list[0].start) / (7 * DAY) + 1);
    const hours = list.reduce((a, m) => a + (m.end - m.start) / HOUR, 0);
    const people = Math.max(...list.map((m) => m.people));
    series.push({
      key, title: list[0].title, count: list.length, minutes: lengths[lengths.length >> 1],
      perWeek: list.length / weeks, hours, people,
      peopleHours: list.reduce((a, m) => a + (m.end - m.start) / HOUR * m.people, 0),
    });
  }
  series.sort((a, b) => b.hours - a.hours || a.title.localeCompare(b.title));
  return { series, oneOffs };
}

/** What last year looked like. Work hours are 9 to 5, Monday to Friday. */
export function lookBack(meetings) {
  if (!meetings.length) return null;
  const byDay = new Map();
  for (const m of meetings) {
    const d = Math.floor(m.start / DAY) * DAY;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(m);
  }
  const hours = hoursByDay(meetings);
  let backToBack = 0;
  let noRoom = 0;
  let meetingDays = 0;
  for (const [day, list] of byDay) {
    let latest = -Infinity;
    for (const m of list) {
      if (latest > -Infinity && m.start - latest <= 5 * 60000) backToBack += 1;
      latest = Math.max(latest, m.end);
    }
    const wd = new Date(day).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    meetingDays += 1;
    let cursor = day + 9 * HOUR;
    let gap = 0;
    for (const m of list) { gap = Math.max(gap, Math.min(m.start, day + 17 * HOUR) - cursor); cursor = Math.max(cursor, m.end); }
    if (Math.max(gap, day + 17 * HOUR - cursor) < 2 * HOUR) noRoom += 1;
  }
  const [busiest, busiestHours] = [...hours].sort((a, b) => b[1] - a[1])[0];
  return {
    hours: totalHours(meetings), count: meetings.length, busiest, busiestHours,
    backToBack: backToBack / meetings.length, noRoom, meetingDays, first: meetings[0].start,
  };
}
