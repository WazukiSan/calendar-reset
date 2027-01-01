#!/usr/bin/env node
// The same numbers in a terminal: node cli.mjs calendar.ics [--year 2027] [--solo] [--me you@example.com]

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseCalendar } from './src/ics.js';
import { readZip } from './src/zip.js';
import { findOwner, groupSeries, hasNoGuests, listMeetings } from './src/analyze.js';
import { result, suggest } from './src/plan.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { year: { type: 'string' }, solo: { type: 'boolean' }, me: { type: 'string' } },
});
if (!positionals.length) {
  console.error('Usage: node cli.mjs calendar.ics [--year 2027] [--solo] [--me you@example.com]');
  process.exit(1);
}
const texts = [];
for (const file of positionals) {
  const data = readFileSync(file);
  if (data[0] === 0x50 && data[1] === 0x4b) texts.push(...(await readZip(data)).map((z) => z.text));
  else texts.push(data.toString('utf8'));
}
const calendars = texts.map(parseCalendar);
const year = Number(values.year) || new Date().getFullYear();
const { meetings, warnings } = listMeetings(calendars, {
  from: Date.UTC(year, 0, 1), to: Date.UTC(year + 1, 0, 1),
  zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  owner: findOwner(calendars, values.me), countSolo: values.solo || hasNoGuests(calendars),
});
const { series } = groupSeries(meetings);
const plan = result(meetings, suggest(series));
console.log(`${Math.round(plan.before)} hours of ${year} are already booked. The suggested reset wins back ${Math.round(plan.wonBack)}.\n`);
for (const s of series) console.log(`${String(Math.round(s.hours)).padStart(5)} h  ${s.title} (${s.count} x ${Math.round(s.minutes)} min, ${s.people} people)`);
for (const w of warnings) console.log(`\nNote: ${w}`);
