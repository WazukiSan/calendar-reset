// The reset: what each choice does to the year, and where the freed time goes.

import { DAY, HOUR, hoursByDay, totalHours } from './analyze.js';

/** About half the length, rounded to five minutes, so 45 becomes 25 and 60 becomes 30. */
export const shorterMinutes = (minutes) => Math.max(5, Math.round(minutes / 10) * 5);

export const choiceLabels = (minutes) => ({
  keep: 'Keep',
  shorter: `Cut to ${shorterMinutes(minutes)} min`,
  less: 'Every other one',
  drop: 'Drop',
});

/** Meetings left after the choices. choices is {seriesKey: 'keep' | 'shorter' | 'less' | 'drop'}. */
export function applyChoices(meetings, choices) {
  const turn = new Map();
  const left = [];
  for (const m of meetings) {
    const choice = choices[m.series] || 'keep';
    if (choice === 'drop') continue;
    if (choice === 'less') {
      const n = turn.get(m.series) || 0;
      turn.set(m.series, n + 1);
      if (n % 2) continue;
    }
    left.push(choice === 'shorter' ? { ...m, end: m.start + shorterMinutes((m.end - m.start) / 60000) * 60000 } : m);
  }
  return left;
}

export function result(meetings, choices) {
  const left = applyChoices(meetings, choices);
  const before = totalHours(meetings);
  const after = totalHours(left);
  return { before, after, wonBack: before - after, daysBefore: hoursByDay(meetings), daysAfter: hoursByDay(left), left };
}

/**
 * A starting point, on rules simple enough to argue with:
 * one on ones stay, and so does anything rarer than every two weeks.
 * Meetings of eight or more people, and short ones held most days, go to every other one.
 * Weekly meetings of 45 minutes or more get cut to about half.
 */
export function suggest(series) {
  const choices = {};
  for (const s of series) {
    if (s.people === 2 || s.perWeek < 0.4) continue;
    if (s.people >= 8 || (s.perWeek >= 3 && s.minutes <= 30)) choices[s.key] = 'less';
    else if (s.minutes >= 45 && s.perWeek >= 0.8) choices[s.key] = 'shorter';
  }
  return choices;
}

/** Weekly two hour slots, Monday to Friday between 9 and 5, that clash with the fewest weeks. */
export function focusSlots(left, { from, to }, wonBack) {
  const weeks = Math.max(1, (to - from) / (7 * DAY));
  const wanted = Math.min(5, Math.floor(wonBack / (2 * weeks)));
  const days = new Map();
  for (const m of left) {
    const d = Math.floor(m.start / DAY) * DAY;
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(m);
  }
  const best = [];
  for (let wd = 1; wd <= 5; wd++) {
    let pick = null;
    for (let h = 9; h <= 15; h += 0.5) {
      let clashes = 0;
      for (const [d, list] of days) {
        if (new Date(d).getUTCDay() !== wd) continue;
        const a = d + h * HOUR;
        if (list.some((m) => m.start < a + 2 * HOUR && m.end > a)) clashes += 1;
      }
      if (!pick || clashes < pick.clashes) pick = { weekday: wd, hour: h, clashes };
    }
    best.push(pick);
  }
  return best.sort((a, b) => a.clashes - b.clashes || a.weekday - b.weekday)
    .slice(0, wanted).sort((a, b) => a.weekday - b.weekday);
}

const pad = (n) => String(n).padStart(2, '0');
const stamp = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;
};

/** An .ics file with one weekly focus block per slot. Times float, so they land in the reader's own zone. */
export function focusCalendar(slots, { from, to }, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//calendar-reset//EN', 'CALSCALE:GREGORIAN'];
  for (const s of slots) {
    const first = from + ((s.weekday - new Date(from).getUTCDay() + 7) % 7) * DAY + s.hour * HOUR;
    lines.push(
      'BEGIN:VEVENT', `UID:focus-${s.weekday}-${stamp(first)}@calendar-reset`, `DTSTAMP:${stamp(now)}Z`,
      `DTSTART:${stamp(first)}`, `DTEND:${stamp(first + 2 * HOUR)}`,
      `RRULE:FREQ=WEEKLY;UNTIL=${stamp(to - 1000).slice(0, 9)}235959`,
      'SUMMARY:Focus time I won back', 'TRANSP:OPAQUE', 'END:VEVENT',
    );
  }
  return `${[...lines, 'END:VCALENDAR'].join('\r\n')}\r\n`;
}

const upper = (t) => t[0].toUpperCase() + t.slice(1);

const ASK = {
  shorter: (s) => `could we try ${s.title} at ${shorterMinutes(s.minutes)} minutes instead of ${Math.round(s.minutes)}?`,
  less: (s) => `could we try holding ${s.title} half as often?`,
  drop: (s) => `I'd like to step out of ${s.title}. Could you send me the notes instead?`,
};

/** Notes to send to whoever runs each meeting. */
export function planText(series, choices, outcome, year) {
  const changed = series.filter((s) => (choices[s.key] || 'keep') !== 'keep');
  const head = `My ${year} calendar reset: ${Math.round(outcome.before)} hours already booked, ${Math.round(outcome.wonBack)} won back.`;
  const body = changed.map((s) => `${s.title}: ${choiceLabels(s.minutes)[choices[s.key]].toLowerCase()}\n`
    + `  Note to send: "Hi, I'm resetting my calendar for ${year}. ${upper(ASK[choices[s.key]](s))} `
    + 'Happy to go back if it doesn\'t work."');
  return [head, ...body].join('\n\n');
}
