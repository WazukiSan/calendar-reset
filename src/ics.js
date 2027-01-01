// Reads iCalendar text into plain event objects. Only the fields the analysis
// needs are kept: descriptions, locations and links are never read out.

import { resolveZone } from './tz.js';

const unescapeText = (s) => s.replace(/\\([nN,;\\])/g, (_, c) => (c === 'n' || c === 'N' ? ' ' : c));

/** Splits "NAME;PARAM=VALUE:content" while respecting quoted parameter values. */
export function parseLine(line) {
  let quoted = false;
  let colon = -1;
  const cuts = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && c === ';') cuts.push(i);
    else if (!quoted && c === ':') { colon = i; break; }
  }
  if (colon < 0) return null;
  const edges = [...cuts, colon];
  const params = {};
  for (let i = 0; i < edges.length - 1; i++) {
    const piece = line.slice(edges[i] + 1, edges[i + 1]);
    const eq = piece.indexOf('=');
    if (eq > 0) params[piece.slice(0, eq).toUpperCase()] = piece.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: line.slice(0, edges[0]).toUpperCase(), params, value: line.slice(colon + 1) };
}

/** {wall, zone, dateOnly}. zone is null for floating times, which follow the viewer's clock. */
export function parseDate(value, params = {}, fallbackZone = null, onUnknownZone = () => {}) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (m[4] === undefined) return { wall, zone: null, dateOnly: true };
  if (m[7]) return { wall, zone: 'UTC', dateOnly: false };
  let zone = fallbackZone;
  if (params.TZID) {
    const found = resolveZone(params.TZID);
    if (found) zone = found;
    else onUnknownZone(params.TZID);
  }
  return { wall, zone, dateOnly: false };
}

/** ISO 8601 durations such as PT30M or P1DT2H, in milliseconds. */
export function parseDuration(text) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(text.trim());
  if (!m) return null;
  const [w, d, h, min, s] = m.slice(2).map((v) => +(v || 0));
  return ((((w * 7 + d) * 24 + h) * 60 + min) * 60 + s) * 1000 * (m[1] === '-' ? -1 : 1);
}

const email = (value) => value.replace(/^mailto:/i, '').trim().toLowerCase();

export function parseCalendar(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const calendar = { name: '', zone: null, events: [], unknownZones: new Set() };
  const noteZone = (z) => calendar.unknownZones.add(z);
  if (!lines.some((l) => l.trim().toUpperCase() === 'BEGIN:VCALENDAR')) {
    throw new Error('This file is not a calendar export. Look for a file that ends in .ics or .zip.');
  }
  const stack = [];
  let ev = null;
  for (const line of lines) {
    const p = line && parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      stack.push(p.value.trim().toUpperCase());
      if (stack.at(-1) === 'VEVENT') ev = { title: '', attendees: [], exdates: [], rdates: [], rules: [] };
      continue;
    }
    if (p.name === 'END') {
      if (stack.pop() === 'VEVENT' && ev) { if (ev.start) calendar.events.push(ev); ev = null; }
      continue;
    }
    if (stack.length === 1) {
      if (p.name === 'X-WR-CALNAME') calendar.name = unescapeText(p.value).trim();
      if (p.name === 'X-WR-TIMEZONE') calendar.zone = resolveZone(p.value);
      continue;
    }
    if (!ev || stack.at(-1) !== 'VEVENT') continue; // alarms and time zone blocks
    const date = (v) => parseDate(v, p.params, null, noteZone);
    switch (p.name) {
      case 'UID': ev.uid = p.value.trim(); break;
      case 'SUMMARY': ev.title = unescapeText(p.value).trim(); break;
      case 'DTSTART': ev.start = date(p.value); break;
      case 'DTEND': ev.end = date(p.value); break;
      case 'DURATION': ev.duration = parseDuration(p.value); break;
      case 'RRULE': ev.rules.push(p.value.trim()); break;
      case 'EXDATE': ev.exdates.push(...p.value.split(',').map(date).filter(Boolean)); break;
      case 'RDATE': ev.rdates.push(...p.value.split(',').map((v) => date(v.split('/')[0])).filter(Boolean)); break;
      case 'RECURRENCE-ID': ev.recurrenceId = date(p.value); break;
      case 'STATUS': ev.status = p.value.trim().toUpperCase(); break;
      case 'TRANSP': ev.free = p.value.trim().toUpperCase() === 'TRANSPARENT'; break;
      case 'X-MICROSOFT-CDO-BUSYSTATUS': ev.busy = p.value.trim().toUpperCase(); break;
      case 'ORGANIZER': ev.organizer = email(p.value); break;
      case 'ATTENDEE': ev.attendees.push({
        email: email(p.value),
        status: (p.params.PARTSTAT || '').toUpperCase(),
        room: /^(ROOM|RESOURCE)$/i.test(p.params.CUTYPE || ''),
      }); break;
      default:
    }
  }
  return calendar;
}
