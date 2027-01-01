// Runs the built index.html the way a browser would, script and all.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { JSDOM, VirtualConsole } from 'jsdom';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function open() {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(e));
  const dom = new JSDOM(html, { runScripts: 'dangerously', virtualConsole, beforeParse(w) {
    w.TextDecoder = TextDecoder;
    w.Element.prototype.scrollIntoView = () => {};
  } });
  const { document } = dom.window;
  const $ = (id) => document.getElementById(id);
  return { dom, $, errors, number: () => Number($('num').textContent.replace(/,/g, '')) };
}

test('opens on the sample with no errors', () => {
  const { $, errors, number } = open();
  assert.deepEqual(errors, []);
  assert.ok(number() > 100);
  assert.match($('say').textContent, /made up sample/);
  assert.equal($('list').children.length, 14);
  assert.equal($('clear').disabled, true);
});

test('suggesting, choosing and starting over update the year', () => {
  const { dom, $, number } = open();
  const booked = number();
  $('suggest').click();
  const won = number();
  assert.ok(won > 0 && won < booked);
  assert.match($('headline').textContent, /won back/);
  assert.ok($('grid').innerHTML.includes('won back'));
  const drop = $('list').querySelector('input[value=drop]');
  drop.checked = true;
  drop.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.ok(number() > won);
  $('clear').click();
  assert.equal(number(), booked);
});

test('reads a file, escapes its titles and explains a bad one', async () => {
  const { dom, $, errors, number } = open();
  const add = async (text) => {
    const file = { arrayBuffer: async () => dom.window.Uint8Array.from(Buffer.from(text)).buffer };
    Object.defineProperty($('file'), 'files', { value: [file], configurable: true });
    $('file').dispatchEvent(new dom.window.Event('change'));
    await new Promise((r) => setTimeout(r, 50));
  };
  const year = $('year').value;
  await add(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:x', 'SUMMARY:<img src=x onerror=alert(1)>', `DTSTART:${Number(year) + 0}1201T100000`, `DTEND:${year}1201T110000`,
    'RRULE:FREQ=DAILY;COUNT=10', 'ATTENDEE:mailto:a@example.com', 'ATTENDEE:mailto:b@example.com', 'END:VEVENT', 'END:VCALENDAR'].join('\n'));
  assert.equal(number(), 10);
  assert.equal($('list').querySelector('img'), null);
  assert.ok(!/sample/.test($('say').textContent));
  await add('not a calendar');
  assert.match($('error').textContent, /not a calendar export/);
  assert.equal(number(), 10);
  assert.deepEqual(errors, []);
});

test('reads a messy Google zip and an Outlook export through the page', async () => {
  const load = async (name) => {
    const { dom, $, errors, number } = open();
    dom.window.DecompressionStream = DecompressionStream;
    dom.window.Blob = Blob;
    const bytes = dom.window.Uint8Array.from(readFileSync(new URL(`./${name}`, import.meta.url)));
    Object.defineProperty($('file'), 'files', { value: [{ arrayBuffer: async () => bytes.buffer }], configurable: true });
    $('year').value = '2027';
    $('year').dispatchEvent(new dom.window.Event('change'));
    $('file').dispatchEvent(new dom.window.Event('change'));
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(errors, []);
    assert.equal($('error').textContent, '');
    return { $, number };
  };
  // Worked out by hand: 15 half hours, 44 of 45 minutes, and 12 monthly hours.
  const google = await load('google-export.zip');
  assert.equal(google.number(), Math.round(15 * 0.5 + 44 * 0.75 + 12));
  assert.equal(google.$('list').querySelector('h3').textContent, 'Weekly <b>sync</b>, ops & more');
  assert.match(google.$('notes').textContent, /1 all day.*1 declined.*1 marked free|1 declined.*1 marked free/);
  const outlook = await load('outlook-export.ics');
  assert.equal(outlook.number(), Math.round(26 * 1 + 6 * 0.75));
  assert.match(outlook.$('notes').textContent, /does not say who was invited/);
});

test('the page is locked down and loads nothing from the network', () => {
  const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.match(policy, /default-src 'none'/);
  assert.ok(!/connect-src|https?:/.test(policy));
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1];
  assert.ok(policy.includes(createHash('sha256').update(script).digest('base64')));
  assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|document\.cookie/.test(script));
  assert.ok(!/(?:src|href)="(?!#|https:\/\/github\.com\/WazukiSan|https:\/\/rivercity-consulting\.com")/.test(html.replace(script, '')));
});
