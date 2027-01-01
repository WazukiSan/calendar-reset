// Expands the recurrence rules that calendars really write: daily, weekly,
// monthly and yearly, with interval, count, until and the common BY parts.
// Works on wall clock values (see tz.js), so a 9:00 meeting stays at 9:00.

const DAY = 86400000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const SUPPORTED = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'WKST']);

export function parseRule(text) {
  const raw = {};
  for (const part of text.split(';')) {
    const at = part.indexOf('=');
    if (at > 0) raw[part.slice(0, at).trim().toUpperCase()] = part.slice(at + 1).trim();
  }
  const numbers = (v) => (v ? v.split(',').map(Number) : null);
  return {
    freq: raw.FREQ,
    interval: Math.max(1, parseInt(raw.INTERVAL || '1', 10) || 1),
    count: raw.COUNT ? parseInt(raw.COUNT, 10) : null,
    until: raw.UNTIL || null,
    byDay: raw.BYDAY ? raw.BYDAY.split(',').map((d) => {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d.trim().toUpperCase());
      return m && { nth: m[1] ? parseInt(m[1], 10) : 0, day: WEEKDAYS.indexOf(m[2]) };
    }).filter(Boolean) : null,
    byMonthDay: numbers(raw.BYMONTHDAY),
    byMonth: numbers(raw.BYMONTH),
    bySetPos: numbers(raw.BYSETPOS),
    weekStart: WEEKDAYS.indexOf(raw.WKST || 'MO'),
    unsupported: Object.keys(raw).filter((k) => !SUPPORTED.has(k)),
  };
}

export function isSupported(rule) {
  return ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(rule.freq) && rule.unsupported.length === 0;
}

const weekdayOf = (ms) => new Date(ms).getUTCDay();
const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** Days of one month that satisfy BYMONTHDAY and BYDAY. */
function monthDays(y, m, rule, fallbackDay) {
  const last = daysInMonth(y, m);
  const days = [];
  for (let d = 1; d <= last; d++) {
    if (rule.byMonthDay && !rule.byMonthDay.some((n) => (n > 0 ? n : last + 1 + n) === d)) continue;
    if (rule.byDay) {
      const wd = weekdayOf(Date.UTC(y, m, d));
      const fromStart = Math.ceil(d / 7);
      const fromEnd = -Math.ceil((last - d + 1) / 7);
      if (!rule.byDay.some((b) => b.day === wd && (!b.nth || b.nth === fromStart || b.nth === fromEnd))) continue;
    }
    if (!rule.byMonthDay && !rule.byDay && d !== fallbackDay) continue;
    days.push(Date.UTC(y, m, d));
  }
  return days;
}

/** Days of one year for BYDAY with no BYMONTH, where 2MO means the year's second Monday. */
function yearDays(y, rule) {
  const first = Date.UTC(y, 0, 1);
  const last = Date.UTC(y, 11, 31);
  const days = [];
  for (let t = first; t <= last; t += DAY) {
    const fromStart = Math.floor((t - first) / DAY / 7) + 1;
    const fromEnd = -(Math.floor((last - t) / DAY / 7) + 1);
    const wd = weekdayOf(t);
    if (rule.byDay.some((b) => b.day === wd && (!b.nth || b.nth === fromStart || b.nth === fromEnd))) days.push(t);
  }
  return days;
}

/** The candidate days in the nth period after the start. */
function periodDays(rule, startDay, n) {
  const s = new Date(startDay);
  const y = s.getUTCFullYear();
  const m = s.getUTCMonth();
  const d = s.getUTCDate();
  const step = n * rule.interval;
  if (rule.freq === 'DAILY') {
    const t = startDay + step * DAY;
    const at = new Date(t);
    const last = daysInMonth(at.getUTCFullYear(), at.getUTCMonth());
    const ok = (!rule.byMonth || rule.byMonth.includes(at.getUTCMonth() + 1))
      && (!rule.byMonthDay || rule.byMonthDay.some((k) => (k > 0 ? k : last + 1 + k) === at.getUTCDate()))
      && (!rule.byDay || rule.byDay.some((b) => b.day === at.getUTCDay()));
    return ok ? [t] : [];
  }
  if (rule.freq === 'WEEKLY') {
    const weekBegin = startDay - ((weekdayOf(startDay) - rule.weekStart + 7) % 7) * DAY + step * 7 * DAY;
    const wanted = rule.byDay ? rule.byDay.map((b) => b.day) : [weekdayOf(startDay)];
    const days = [];
    for (let i = 0; i < 7; i++) {
      const t = weekBegin + i * DAY;
      if (!wanted.includes(weekdayOf(t))) continue;
      if (rule.byMonth && !rule.byMonth.includes(new Date(t).getUTCMonth() + 1)) continue;
      days.push(t);
    }
    return days;
  }
  if (rule.freq === 'MONTHLY') {
    const at = new Date(Date.UTC(y, m + step, 1));
    if (rule.byMonth && !rule.byMonth.includes(at.getUTCMonth() + 1)) return [];
    return monthDays(at.getUTCFullYear(), at.getUTCMonth(), rule, d);
  }
  const year = y + step;
  if (!rule.byMonth && rule.byDay && !rule.byMonthDay) return yearDays(year, rule);
  const months = rule.byMonth ? rule.byMonth.map((k) => k - 1)
    : rule.byMonthDay ? [...Array(12).keys()] : [m];
  return months.sort((a, b) => a - b).flatMap((k) => monthDays(year, k, rule, d));
}

/**
 * Wall clock starts of a rule that fall in [from, to).
 * untilTest(wall) says whether a start is still inside the rule's UNTIL.
 */
export function expandRule(rule, start, from, to, untilTest = () => true) {
  const startDay = Math.floor(start / DAY) * DAY;
  const time = start - startDay;
  const out = [];
  let made = 0;
  let empty = 0;
  for (let n = 0; n < 40000 && empty < 1500; n++) {
    let days = periodDays(rule, startDay, n);
    if (rule.bySetPos && days.length) {
      const all = days;
      days = [...new Set(rule.bySetPos.map((p) => all[p > 0 ? p - 1 : all.length + p]))]
        .filter((t) => t !== undefined).sort((a, b) => a - b);
    }
    empty = days.length ? 0 : empty + 1;
    for (const day of days) {
      const t = day + time;
      if (t < start) continue;
      if (t >= to || !untilTest(t)) return out;
      made += 1;
      if (t >= from) out.push(t);
      if (rule.count && made >= rule.count) return out;
    }
  }
  return out;
}
