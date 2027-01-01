// The page. All the arithmetic lives in the other files, where it is tested.

import { epochToWall } from './tz.js';
import { parseCalendar } from './ics.js';
import { readZip } from './zip.js';
import { DAY, findOwner, groupSeries, listMeetings, lookBack } from './analyze.js';
import { choiceLabels, focusCalendar, focusSlots, planText, result, suggest } from './plan.js';
import { dayName, hoursText, pictureSVG, yearGrid } from './grid.js';
import { sampleCalendar } from './sample.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const whole = (n) => Math.round(n).toLocaleString('en-US');
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const today = Math.floor(epochToWall(Date.now(), zone) / DAY) * DAY;
const thisYear = new Date(today).getUTCFullYear();

const state = { calendars: [], sample: true, choices: {}, year: thisYear };
let view = null;

// In January the whole year is ahead. Later on, only what is left can be won back.
function rangeFor(year) {
  const from = Date.UTC(year, 0, 1);
  return { from: year === thisYear && today > from + 30 * DAY ? today : from, to: Date.UTC(year + 1, 0, 1) };
}

function measure() {
  const owner = findOwner(state.calendars, $('me').value);
  const noGuests = state.calendars.every((c) => c.events.every((e) => !e.attendees.length && !e.organizer));
  const countSolo = Boolean($('solo').value) || noGuests;
  const range = rangeFor(state.year);
  const ahead = listMeetings(state.calendars, { ...range, zone, owner, countSolo });
  const past = listMeetings(state.calendars, { from: Date.UTC(state.year - 1, 0, 1), to: Date.UTC(state.year, 0, 1), zone, owner, countSolo });
  view = { range, noGuests, owner, ahead, past: lookBack(past.meetings), ...groupSeries(ahead.meetings) };
}

function rhythm(s) {
  if (s.perWeek >= 4) return 'most days';
  if (s.perWeek >= 1.5) return `${Math.round(s.perWeek)} times a week`;
  if (s.perWeek >= 0.8) return 'weekly';
  if (s.perWeek >= 0.4) return 'every two weeks';
  return `${s.count} times`;
}

function drawList() {
  const most = Math.max(1, ...view.series.map((s) => s.hours));
  $('list').innerHTML = view.series.map((s, i) => {
    const labels = choiceLabels(s.minutes);
    const now = state.choices[s.key] || 'keep';
    return `<li><div><h3>${esc(s.title)}</h3><small>${Math.round(s.minutes)} minutes, ${rhythm(s)}${s.people > 1 ? `, ${s.people} people` : ''}</small></div>`
      + `<div class="len">${hoursText(s.hours)}<span><i style="width:${(s.hours / most * 100).toFixed(1)}%"></i></span></div>`
      + `<fieldset class="pick" aria-label="${esc(s.title)}">${Object.entries(labels).map(([k, label]) => `<label><input type="radio" name="s${i}" value="${k}" data-i="${i}"${k === now ? ' checked' : ''}><span>${label}</span></label>`).join('')}</fieldset></li>`;
  }).join('');
  const once = view.oneOffs.reduce((a, m) => a + (m.end - m.start) / 3600000, 0);
  $('once').textContent = !view.ahead.meetings.length ? 'No meetings found for this year. Try another year or count everything with a time on it, under Add your calendar.'
    : view.oneOffs.length ? `Plus ${view.oneOffs.length} that ${view.oneOffs.length === 1 ? 'does' : 'do'} not repeat, ${hoursText(once)} in all.` : '';
}

function drawYear() {
  const { range } = view;
  const o = view.outcome = result(view.ahead.meetings, state.choices);
  const won = o.wonBack >= 0.5;
  const ahead = range.from > Date.UTC(state.year, 0, 1) ? 'the rest of ' : '';
  $('num').textContent = whole(won ? o.wonBack : o.before);
  $('num').classList.toggle('won', won);
  $('headline').textContent = won ? `hours won back in ${state.year}` : `hours of ${ahead}${state.year} are already booked`;
  const days = Math.round((won ? o.wonBack : o.before) / 8);
  $('say').textContent = (won ? `That is ${days} full ${days === 1 ? 'workday' : 'workdays'}. ${hoursText(o.after)} of meetings stay on the calendar.`
    : `That is ${days} full ${days === 1 ? 'workday' : 'workdays'} in meetings, before anyone sends you a new invite.`)
    + (state.sample ? ' This is a made up sample calendar. Add yours to see your own year.' : '');
  const svg = $('grid');
  const width = svg.clientWidth || 1000;
  const grid = yearGrid({ year: state.year, from: range.from, before: o.daysBefore, after: o.daysAfter, width, bands: width > 700 ? 1 : 2, font: 14 });
  svg.setAttribute('viewBox', `0 0 ${grid.width} ${grid.height}`);
  svg.setAttribute('height', grid.height);
  svg.setAttribute('aria-label', `${state.year} by day. ${hoursText(o.after)} booked, ${hoursText(o.wonBack)} won back.`);
  svg.innerHTML = grid.svg;
  $('full').textContent = `One square is one day. A full one is ${hoursText(grid.full)} or more.`;
  $('tally').innerHTML = `<b>${whole(o.before)}</b> hours booked, <b>${whole(o.wonBack)}</b> won back`;
  view.slots = focusSlots(o.left, range, o.wonBack);
  const names = ['', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays'];
  const clock = (h) => `${((Math.floor(h) + 11) % 12) + 1}:${h % 1 ? '30' : '00'} ${h < 12 ? 'AM' : 'PM'}`;
  $('slots').innerHTML = view.slots.map((s) => `${names[s.weekday]}, ${clock(s.hour)} to ${clock(s.hour + 2)}`).join('<br>');
  $('slotlead').textContent = view.slots.length ? 'Open time fills back up unless something is on it. These weekly slots clash with the fewest meetings you kept.'
    : 'Win back two hours a week and this finds the best weekly slots to protect.';
  $('focus').disabled = !view.slots.length;
  $('copy').disabled = !won;
  $('clear').disabled = !Object.keys(state.choices).length;
}

function drawPast() {
  const p = view.past;
  $('past').hidden = !p;
  if (!p) return;
  $('pasthead').textContent = `What ${state.year - 1} looked like`;
  const figures = [
    [whole(p.hours), `hours in ${p.count.toLocaleString('en-US')} meetings${p.first > Date.UTC(state.year - 1, 1, 1) ? `, counting from ${dayName(p.first)}` : ''}`],
    [hoursText(p.busiestHours).replace(/ hours?/, 'h'), `on your fullest day, ${dayName(p.busiest)}`],
    [`${Math.round(p.backToBack * 100)}%`, 'of meetings started within five minutes of the last one ending'],
    [String(p.noRoom), `of ${p.meetingDays} weekdays with meetings had no free two hours between 9 and 5`],
  ];
  $('figs').innerHTML = figures.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
}

function drawNotes() {
  const skipped = Object.entries(view.ahead.skipped).map(([why, n]) => `${n.toLocaleString('en-US')} ${why}`);
  const notes = [...view.ahead.warnings];
  if (view.noGuests && !state.sample) notes.push('This file does not say who was invited, so everything with a time on it is counted.');
  if (skipped.length) notes.push(`Left out of ${state.year}: ${skipped.join(', ')}.`);
  $('notes').innerHTML = notes.map((n) => `<li>${esc(n)}</li>`).join('');
}

function draw() {
  measure();
  drawList();
  drawYear();
  drawPast();
  drawNotes();
}

async function open(files) {
  $('error').textContent = '';
  try {
    const texts = [];
    for (const f of files) {
      const buffer = await f.arrayBuffer();
      const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
      if (head[0] === 0x50 && head[1] === 0x4b) texts.push(...(await readZip(buffer)).map((z) => z.text));
      else texts.push(new TextDecoder().decode(buffer));
    }
    if (!texts.length) throw new Error('There was no .ics calendar inside that zip file.');
    const calendars = texts.map(parseCalendar);
    Object.assign(state, { calendars, sample: false, choices: {} });
    draw();
    $('hero').scrollIntoView();
  } catch (e) {
    $('error').textContent = e.message;
    $('hero').scrollIntoView();
  }
}

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function savePicture() {
  const fontCSS = [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r.type === 5).map((r) => r.cssText).join('');
  const svg = pictureSVG({ year: state.year, from: view.range.from, outcome: view.outcome, sample: state.sample, fontCSS });
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: 1080, height: 1350 });
  canvas.getContext('2d').drawImage(img, 0, 0);
  canvas.toBlob((blob) => download(`calendar-reset-${state.year}.png`, blob));
}

$('file').addEventListener('change', (e) => { if (e.target.files.length) open([...e.target.files]); e.target.value = ''; });
$('hero').addEventListener('dragover', (e) => { e.preventDefault(); $('hero').classList.add('over'); });
$('hero').addEventListener('dragleave', () => $('hero').classList.remove('over'));
$('hero').addEventListener('drop', (e) => { e.preventDefault(); $('hero').classList.remove('over'); open([...e.dataTransfer.files]); });
$('suggest').addEventListener('click', () => { state.choices = suggest(view.series); drawList(); drawYear(); });
$('clear').addEventListener('click', () => { state.choices = {}; drawList(); drawYear(); });
$('list').addEventListener('change', (e) => {
  const key = view.series[e.target.dataset.i].key;
  if (e.target.value === 'keep') delete state.choices[key];
  else state.choices[key] = e.target.value;
  drawYear();
});
for (const id of ['year', 'solo', 'me']) {
  $(id).addEventListener('change', () => { state.year = +$('year').value; state.choices = {}; draw(); });
}
$('focus').addEventListener('click', () => download(`focus-blocks-${state.year}.ics`, new Blob([focusCalendar(view.slots, view.range)], { type: 'text/calendar' })));
$('copy').addEventListener('click', async () => {
  const text = planText(view.series, state.choices, view.outcome, state.year);
  try { await navigator.clipboard.writeText(text); $('done').textContent = 'Copied. Paste it anywhere and edit it to sound like you.'; }
  catch { $('done').textContent = 'Your browser blocked copying. Try again after clicking the page.'; }
});
$('save').addEventListener('click', () => savePicture().catch(() => { $('done').textContent = 'The picture could not be made in this browser.'; }));

$('year').innerHTML = [thisYear - 1, thisYear, thisYear + 1].map((y) => `<option${y === thisYear ? ' selected' : ''}>${y}</option>`).join('');
// In December most people are already looking at next year.
if (new Date(today).getUTCMonth() === 11) { state.year = thisYear + 1; $('year').value = String(state.year); }
state.calendars = [parseCalendar(sampleCalendar(state.year))];
draw();
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; drawYear(); } });
