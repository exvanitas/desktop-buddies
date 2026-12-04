/* The site in headless Chromium, built with the real stage script: the repo's sample buddy twice, as a
   gallery buddy and as Rumi. On /gallery/, press "Let her out" and see her come out onto the page; on the
   landing page, see Rumi come out by herself. No page error and no request off the site. Needs a Python with Pillow (SITE_PYTHON) for the build, and an installed Chromium: set
   CHROME_PATH, or it looks in Playwright's cache. Run: pnpm test:site-browser */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { buildSite } from '../../build.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = path.resolve(HERE, '../../..');
function chrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  const found = fs.existsSync(cache) ? fs.readdirSync(cache).filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => b.split('-')[1] - a.split('-')[1]) : [];
  if (found.length) return path.join(cache, found[0], 'chrome-linux64/chrome');
  throw new Error('no Chromium found: set CHROME_PATH');
}
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.webp': 'image/webp', '.avif': 'image/avif', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-browser-'));
let server, browser, failed = false;
try {
  const sample = fs.readFileSync(path.join(REPO, 'packages/test-support/fixtures/sample.json'));
  fs.mkdirSync(path.join(tmp, 'art/gallery'), { recursive: true });
  const rumi = (f => { f.buddy.name = 'Rumi'; return Buffer.from(JSON.stringify(f)); })(JSON.parse(sample.toString('utf8')));
  fs.writeFileSync(path.join(tmp, 'art/gallery/olive.buddy'), sample);
  fs.writeFileSync(path.join(tmp, 'art/rumi.buddy'), rumi);
  const record = (slug, name, file, bytes) => ({
    slug, name, file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    artist: { name: 'Someone' }, licence: 'cc-by-4.0', artNotMine: false, about: 'A test buddy.', pose: 'wave', added: '2026-12-05'
  });
  const gallery = [record('olive', 'Olive', 'gallery/olive.buddy', sample), record('rumi', 'Rumi', 'rumi.buddy', rumi)];
  const { out } = await buildSite({ out: path.join(tmp, 'site'), art: path.join(tmp, 'art'), version: '1.0.1', ga: '', gallery });

  server = http.createServer((q, a) => {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(out, p);
    if (!f.startsWith(out + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { a.writeHead(404); return a.end(); }
    a.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
    a.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;

  browser = await chromium.launch({ headless: true, executablePath: chrome(), args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  await ctx.route('**/*', r => r.request().url().startsWith(origin) ? r.continue() : (errors.push(`outside request ${r.request().url()}`), r.abort()));
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`pageerror ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') errors.push(`console ${m.text()}`); });
  /* the landing page: Rumi comes out by herself */
  await page.goto(`${origin}/`, { waitUntil: 'networkidle' });
  await page.locator('.db-pet').first().waitFor({ state: 'visible', timeout: 15000 });
  const landed = await page.locator('.db-pet').count();
  if (errors.length) throw new Error(errors.join('\n'));

  await page.goto(`${origin}/gallery/`, { waitUntil: 'networkidle' });
  if (await page.locator('.db-pet').count()) throw new Error('a buddy was out before anyone asked');
  const call = page.locator('button[data-call="/gallery/olive/art/buddy.json"]');
  await call.waitFor({ state: 'visible', timeout: 15000 }).catch(e => { throw new Error(`${e.message.split('\n')[0]}\n${errors.join('\n')}`); });
  await call.click();
  await page.locator('.db-pet').first().waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(1500);
  const box = await page.locator('.db-pet').first().boundingBox();
  if (!box || box.width < 10 || box.height < 10) throw new Error(`she came out with no size: ${JSON.stringify(box)}`);
  const home = page.locator('#home');
  await home.click();
  await page.waitForFunction(() => !document.querySelector('.db-pet'), null, { timeout: 15000 });
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(`landing: Rumi came out by herself (${landed} on the page); gallery: Let her out brought Olive out (${Math.round(box.width)} x ${Math.round(box.height)}), Send them home took her back, no errors`);
} catch (e) {
  failed = true;
  console.error(`gallery browser test failed: ${e instanceof Error ? e.message : e}`);
} finally {
  await browser?.close();
  server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
