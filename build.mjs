// Folds src/ into one index.html that works from a web host or straight off disk.
// node build.mjs            writes index.html
// node build.mjs --check    fails if index.html is out of date

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const ORDER = ['tz', 'rrule', 'ics', 'zip', 'analyze', 'plan', 'grid', 'sample', 'app'];

export function bundle() {
  return ORDER.map((name) => {
    const source = read(`src/${name}.js`);
    const names = [...source.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]);
    const body = source
      .replace(/^import \{([^}]+)\} from '\.\/(\w+)\.js';$/gm, (_, list, from) => `const {${list}} = m_${from};`)
      .replace(/^export /gm, '');
    if (/^import /m.test(body)) throw new Error(`${name}.js has an import this build does not understand`);
    return `const m_${name} = (() => {\n${body}\nreturn { ${names.join(', ')} };\n})();`;
  }).join('\n');
}

export function page({ csp = true } = {}) {
  const script = `\n${bundle()}\n`;
  const fonts = [500, 800].map((w) => `@font-face{font-family:Archivo;font-weight:${w};src:url(data:font/woff2;base64,${readFileSync(new URL(`src/fonts/archivo-latin-${w}-normal.woff2`, import.meta.url)).toString('base64')}) format("woff2")}`).join('\n');
  const hash = createHash('sha256').update(script).digest('base64');
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; base-uri 'none'; form-action 'none'">`;
  return read('src/page.html')
    .replace('<!--CSP-->', () => (csp ? policy : ''))
    .replace('/*FONTS*/', () => fonts)
    .replace('<!--SCRIPT-->', () => `<script>${script}</script>`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').at(-1))) {
  const html = page();
  if (process.argv.includes('--check')) {
    if (read('index.html') !== html) { console.error('index.html is out of date. Run: node build.mjs'); process.exit(1); }
    console.log('index.html is up to date');
  } else {
    writeFileSync(new URL('index.html', import.meta.url), html);
    console.log(`index.html written, ${Math.round(html.length / 1024)} KB`);
  }
}
