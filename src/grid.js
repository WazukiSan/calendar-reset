// Draws the year as one square per workday. The same code draws the page and
// the picture people can save, so the two can never disagree.

import { DAY } from './analyze.js';

export const COLORS = { field: '#f04a2a', ink: '#1f0b06', won: '#ffffff', free: '#d93d1f' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const dayName = (ms) => {
  const d = new Date(ms);
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};
export const hoursText = (h) => {
  const n = h >= 100 ? Math.round(h) : Math.round(h * 10) / 10;
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'hour' : 'hours'}`;
};

/** {svg, width, height, full}: the markup inside an <svg>, its size, and the hours a full square stands for. */
export function yearGrid({ year, from, before, after, width, bands = 1, font = 14, tips = true }) {
  const first = Date.UTC(year, 0, 1);
  const last = Date.UTC(year, 11, 31);
  const monday = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY;
  const weeks = Math.floor((last - monday) / (7 * DAY)) + 1;
  const weekends = [...before.keys()].some((d) => [0, 6].includes(new Date(d).getUTCDay()));
  const rows = weekends ? 7 : 5;
  const perBand = Math.ceil(weeks / bands);
  const pitch = width / perBand;
  const gap = Math.max(1.5, pitch * 0.14);
  const cell = pitch - gap;
  const top = font * 1.7;
  const bandHeight = top + rows * pitch;
  // A full square is a heavy day (the 95th percentile), so one marathon does not flatten the rest.
  const sorted = [...before.values()].sort((a, b) => a - b);
  const full = Math.max(1, Math.ceil((sorted[Math.floor(sorted.length * 0.95)] || 0) * 2) / 2);
  const box = (x, y, w, h, fill) => `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="${fill}"/>`;
  let svg = '';
  for (let d = monday; d <= last; d += DAY) {
    const row = (new Date(d).getUTCDay() + 6) % 7;
    if (d < first || row >= rows) continue;
    const week = Math.floor((d - monday) / (7 * DAY));
    const band = Math.floor(week / perBand);
    const x = (week % perBand) * pitch;
    const y = band * (bandHeight + font) + top + row * pitch;
    if (new Date(d).getUTCDate() === 1 || (row === 0 && new Date(d - 3 * DAY).getUTCMonth() !== new Date(d).getUTCMonth() && [2, 3].includes(new Date(d).getUTCDate()))) {
      const tight = x + font * 2 > width;
      svg += `<text x="${(tight ? width : x).toFixed(1)}"${tight ? ' text-anchor="end"' : ''} y="${(band * (bandHeight + font) + font).toFixed(1)}" font-size="${font}" fill="${COLORS.ink}">${MONTHS[new Date(d).getUTCMonth()]}</text>`;
    }
    const had = before.get(d) || 0;
    const has = after.get(d) || 0;
    const scale = cell / Math.max(had, full);
    const usedH = has * scale;
    const wonH = Math.max(0, had - has) * scale;
    svg += `<g${d < from ? ' opacity=".35"' : ''}>${tips ? `<title>${dayName(d)}: ${hoursText(has)} booked${had - has > 0.01 ? `, ${hoursText(had - has)} won back` : ''}</title>` : ''}`
      + box(x, y, cell, cell, COLORS.free)
      + (usedH ? box(x, y + cell - usedH, cell, usedH, COLORS.ink) : '')
      + (wonH ? box(x, y + cell - usedH - wonH, cell, wonH, COLORS.won) : '')
      + '</g>';
  }
  return { svg, width, height: bands * bandHeight + (bands - 1) * font, full };
}

/** A 1080 by 1350 picture with totals only: no titles, names or dates of any meeting. */
export function pictureSVG({ year, from, outcome, sample, fontCSS = '' }) {
  const won = Math.round(outcome.wonBack);
  const booked = Math.round(outcome.before);
  const grid = yearGrid({ year, from, before: outcome.daysBefore, after: outcome.daysAfter, width: 936, bands: 2, font: 24, tips: false });
  const big = (won || booked).toLocaleString('en-US');
  const size = big.length > 3 ? 300 : 380;
  const workdays = Math.round((won || booked) / 8);
  const line1 = won ? `hours won back in ${year}` : `hours already booked in ${year}`;
  const line2 = won ? `That is ${workdays} full workdays. ${sample ? 'This sample calendar' : 'My calendar'} started the year with ${booked.toLocaleString('en-US')} hours on it.`
    : `That is ${workdays} full workdays, before anyone sends a new invite.`;
  const words = line2.split(' ');
  const lines = [''];
  for (const w of words) {
    if ((lines.at(-1) + w).length > 46) lines.push('');
    lines[lines.length - 1] += `${w} `;
  }
  const gridTop = 1350 - 130 - grid.height;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350" font-family="Archivo, Arial, sans-serif" font-weight="500">`
    + `<style>${fontCSS}</style><rect width="1080" height="1350" fill="${COLORS.field}"/>`
    + `<text x="58" y="${72 + size * 0.74}" font-size="${size}" font-weight="800" letter-spacing="${-size * 0.04}" fill="${won ? COLORS.won : COLORS.ink}">${big}</text>`
    + `<text x="72" y="${72 + size * 0.74 + 92}" font-size="62" font-weight="800" letter-spacing="-1" fill="${COLORS.ink}">${line1}</text>`
    + lines.map((l, i) => `<text x="72" y="${72 + size * 0.74 + 160 + i * 46}" font-size="35" fill="${COLORS.ink}">${l.trim()}</text>`).join('')
    + `<g transform="translate(72 ${gridTop})">${grid.svg}</g>`
    + `<text x="72" y="1290" font-size="27" font-weight="800" fill="${COLORS.ink}">calendar reset</text>`
    + `<text x="1008" y="1290" text-anchor="end" font-size="27" fill="${COLORS.ink}">${sample ? 'made up sample calendar' : 'one square is one day'}</text></svg>`;
}
