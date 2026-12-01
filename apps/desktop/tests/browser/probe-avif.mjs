/* Format 3 in a real headless Chromium: our test animation decodes with its colours and alpha,
   a decode fails what it should, one runs at a time, and the view draws each frame or says it can't. Part of pnpm test:manager.
   Needs a Chromium that's already installed: set CHROME_PATH, or it looks in Playwright's cache. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const HERE = path.dirname(fileURLToPath(import.meta.url)), DESKTOP = path.resolve(HERE, '../..'), REPO = path.resolve(DESKTOP, '../..');
const RAMP = fs.readFileSync(path.join(REPO, 'packages/test-support/fixtures/ramp.avif'));

function chrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  const found = fs.existsSync(cache) ? fs.readdirSync(cache).filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => b.split('-')[1] - a.split('-')[1]) : [];
  if (found.length) return path.join(cache, found[0], 'chrome-linux64/chrome');
  throw new Error('no Chromium found: set CHROME_PATH');
}

const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-avif-'));
await build({
  root: DESKTOP, configFile: false, logLevel: 'error', publicDir: false,
  build: { outDir: OUT, emptyOutDir: false, minify: false, lib: { entry: path.join(HERE, 'probe-avif-page.ts'), formats: ['iife'], name: 'ProbeAvif', fileName: () => 'page.js' } }
});
const PAGE = fs.readFileSync(path.join(OUT, 'page.js'), 'utf8');
fs.rmSync(OUT, { recursive: true, force: true });

const browser = await chromium.launch({ headless: true, executablePath: chrome(), args: ['--no-sandbox'] });
const results = [];
const ok = (name, good, detail) => { results.push(!!good); console.log(`${good ? 'ok  ' : 'FAIL'} probe-avif ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`); };
try {
  /* https, so the page is a secure context: WebCodecs needs one, as the app's own pages are */
  const page = await browser.newPage();
  await page.route('https://probe.test/**', async r => {
    const p = new URL(r.request().url()).pathname;
    if (p === '/') return r.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset=utf-8><body></body><script src="/page.js"></script>' });
    if (p === '/page.js') return r.fulfill({ contentType: 'text/javascript', body: PAGE });
    if (p === '/ramp.avif') return r.fulfill({ contentType: 'application/octet-stream', body: RAMP });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto('https://probe.test/');
  await page.waitForFunction(() => !!window.ProbeAvif);
  const run = name => page.evaluate(n => window.ProbeAvif.CASES[n](), name);

  ok('supported: this Chromium decodes AVIF with ImageDecoder', (await run('supported')).ok);
  let t = await run('decode');
  ok('decode: 8 pictures of 64 x 48, each its colour, alpha 0 to 255 across', t.ok, t);
  t = await run('plays');
  ok('plays: our animation plays', t.ok, t);
  t = await run('maker_pictures');
  ok('maker_pictures: the Maker\'s previews are 8 WebPs that load back as the same pictures', t.ok && t.webp, t);
  t = await run('one_at_a_time');
  ok('one_at_a_time: three decodes run one by one, a failure between them stops nothing, nothing stored', t.most === 1 && t.played.join() === 'true,false,true' && t.stored === 0, t);
  t = await run('refuses');
  ok('refuses: cut short, too wide, no AV1 inside, a PNG', !t.cut.ok && /wide|2048/.test(t.wide.why) && !t.lying.ok && /not-avif/.test(t.png.why), t);
  t = await run('too_slow');
  ok('too_slow: a decode past its time is a failure', !t.ok && /took more than/.test(t.why), t);
  t = await run('view_draws');
  ok('view_draws: each frame drawn on her canvas, from one load', t.ok, t);
  t = await run('view_fails');
  ok('view_fails: a pose it can\'t draw is said once, by name, and stays blank', t.broken.join() === 'bad.avif' && !t.picture, t);
  t = await run('cache_budget');
  const pose = 64 * 48 * 4 * 8;
  ok('cache_budget: past the budget the pose on show stays and the other goes, once it has decoded', t.one.join() === `true,false,${pose}` && t.two.join() === `false,true,${pose}`, t);
} finally {
  await browser.close();
}
const failed = results.filter(r => !r).length;
console.log(`probe-avif: ${results.length - failed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
