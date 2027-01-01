// An invented calendar, so anyone can try the tool before using their own.
// Every name, title and address here is made up.

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');

const SERIES = [
  // title, weekday rule, hour, minutes, people, optional rule
  ['Daily standup', 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 9.25, 15, 9],
  ['Team sync', 'FREQ=WEEKLY;BYDAY=MO', 10, 60, 12],
  ['Leadership update prep', 'FREQ=WEEKLY;BYDAY=MO', 15, 30, 4],
  ['Pipeline review', 'FREQ=WEEKLY;BYDAY=TU', 11, 60, 10],
  ['1:1 with Jordan', 'FREQ=WEEKLY;BYDAY=TU', 14, 30, 2],
  ['Project status update', 'FREQ=WEEKLY;BYDAY=WE', 13, 60, 14],
  ['Budget check in', 'FREQ=WEEKLY;BYDAY=WE', 15.5, 45, 5],
  ['Roadmap planning', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TH', 10, 90, 9],
  ['Hiring debrief', 'FREQ=WEEKLY;BYDAY=TH', 14, 45, 5],
  ['All hands', 'FREQ=MONTHLY;BYDAY=1TH', 16, 60, 30],
  ['Retro', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', 11, 60, 8],
  ['1:1 with Sam', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', 14, 30, 2],
  ['Vendor check in', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE', 10, 30, 6],
  ['Quarterly business review', 'FREQ=MONTHLY;INTERVAL=3;BYDAY=2TU', 15, 120, 16],
];
const EXTRAS = ['Quick question', 'Contract walkthrough', 'Customer call', 'Launch checklist', 'Interview', 'Design feedback', 'Data cleanup', 'Coffee chat'];

const stamp = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;
};

/** Calendar text covering the year before `year` and running on with no end date. */
export function sampleCalendar(year) {
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//calendar-reset//Sample//EN', 'X-WR-CALNAME:you@example.com'];
  const event = (uid, title, start, minutes, people, rule) => {
    out.push('BEGIN:VEVENT', `UID:${uid}@example.com`, `SUMMARY:${title}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(start + minutes * 60000)}`);
    if (rule) out.push(`RRULE:${rule}`);
    out.push('ORGANIZER:mailto:you@example.com');
    for (let i = 1; i < people; i++) out.push(`ATTENDEE;PARTSTAT=ACCEPTED:mailto:person${i}@example.com`);
    out.push('ATTENDEE;PARTSTAT=ACCEPTED:mailto:you@example.com', 'END:VEVENT');
  };
  const firstMonday = (() => { let t = Date.UTC(year - 1, 0, 5); while (new Date(t).getUTCDay() !== 1) t += DAY; return t; })();
  SERIES.forEach(([title, rule, hour, minutes, people], i) => {
    const names = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const day = names.indexOf(/BYDAY=\d?([A-Z]{2})/.exec(rule)[1]);
    let first = firstMonday + (day - 1) * DAY;
    const nth = /BYDAY=(\d)/.exec(rule);
    if (nth) { first = Date.UTC(year - 1, 0, 1); while (new Date(first).getUTCDay() !== day) first += DAY; first += (nth[1] - 1) * 7 * DAY; }
    event(`series${i}`, title, first + hour * 3600000, minutes, people, rule);
  });
  let seed = 7;
  const next = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let t = firstMonday, i = 0; t < Date.UTC(year, 0, 20); t += DAY) {
    const wd = new Date(t).getUTCDay();
    if (wd === 0 || wd === 6 || next(10) < 4) continue;
    event(`extra${i}`, EXTRAS[next(EXTRAS.length)] + (i % 3 ? '' : ` ${1 + next(9)}`), t + (9 + next(15) / 2) * 3600000, [25, 30, 45, 60][next(4)], 2 + next(4));
    i += 1;
  }
  return `${[...out, 'END:VCALENDAR'].join('\r\n')}\r\n`;
}
