/* Make smaller in a real headless Chromium: the built Maker page, under its own CSP, on the real hub and
   the fake exe, with the real mouse. The encoder is fetched from its real URL, which this check answers:
   a stand-in encoder pinned to its own hashes (a tiny wasm and a module Worker that hands back the
   ramp.avif fixture for eight 64 x 48 pictures), or bytes that don't match the app's pins. With
   AVIF_SEQUENCE_DIR set to a folder holding the real avif-sequence 0.1.0 files, it also runs the real
   encoder end to end. Part of pnpm test:manager.
     node apps/desktop/tests/browser/smaller.mjs [--shots=dir]
   Needs a Chromium that's already installed: set CHROME_PATH, or it looks in Playwright's cache. */
import crypto from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { playerBundle } from '../../player-bundle.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url)), DESKTOP = path.resolve(HERE, '../..'), REPO = path.resolve(DESKTOP, '../..');
const APP = path.join(DESKTOP, 'dist/app'), ART = path.join(REPO, 'packages/test-support/art');
const RAMP = fs.readFileSync(path.join(REPO, 'packages/test-support/fixtures/ramp.avif'));
const REAL = process.env.AVIF_SEQUENCE_DIR || '';
/* --shots=dir keeps a picture of each state of the dialog */
const SHOTS = (process.argv.find(a => a.startsWith('--shots=')) || '').slice(8);
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = (page, name) => SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null;
const FROM = 'https://cdn.jsdelivr.net/gh/exvanitas/avif-sequence@v0.1.0/';

function chrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  const found = fs.existsSync(cache) ? fs.readdirSync(cache).filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => b.split('-')[1] - a.split('-')[1]) : [];
  if (found.length) return path.join(cache, found[0], 'chrome-linux64/chrome');
  throw new Error('no Chromium found: set CHROME_PATH');
}

/* The stand-in encoder: a wasm that compiles (so the Worker's CSP is tried) and a module that answers
   as avif-sequence's serveWorker() does. It encodes only 64 x 48, slowly, and always into ramp.avif. */
const FAKE_WASM = Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
const FAKE_JS = Buffer.from(`const RAMP = Uint8Array.from(atob(${JSON.stringify(RAMP.toString('base64'))}), c => c.charCodeAt(0));
export function serveWorker() {
  self.addEventListener('message', async e => {
    const m = e.data;
    try {
      if (m.type === 'init') { await WebAssembly.compile(m.wasm); postMessage({ type: 'ready', versions: 'stand-in' }); return; }
      if (m.width !== 64 || m.height !== 48) throw new Error('the stand-in encodes only 64 x 48');
      for (let i = 0; i < m.pictures.length; i++) { await new Promise(r => setTimeout(r, 150)); postMessage({ type: 'progress', id: m.id, done: i + 1, total: m.pictures.length }); }
      const avif = RAMP.slice();
      postMessage({ type: 'done', id: m.id, avif: avif.buffer }, [avif.buffer]);
    } catch (err) { postMessage({ type: 'error', id: m.id, message: String(err.message || err) }); }
  });
}
`);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

/* A picture of our own in Display P3: a v2 ICC profile with P3's primaries (adapted to D50) and a 2.2
   gamma, in a PNG's iCCP chunk, over one flat colour. Shown in an <img> it's turned into sRGB, so its
   pixels there aren't the numbers in the file. */
function p3Png(rgb, side = 16) {
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
  const s15 = v => { const b = Buffer.alloc(4); b.writeInt32BE(Math.round(v * 65536)); return b; };
  const pad = b => Buffer.concat([b, Buffer.alloc((4 - b.length % 4) % 4)]);
  const xyz = (x, y, z) => Buffer.concat([Buffer.from('XYZ '), Buffer.alloc(4), s15(x), s15(y), s15(z)]);
  const curv = pad(Buffer.concat([Buffer.from('curv'), Buffer.alloc(4), u32(1), Buffer.from([2, 0x33])]));
  const text = Buffer.from('Display P3 (test)\0', 'latin1');
  const desc = pad(Buffer.concat([Buffer.from('desc'), Buffer.alloc(4), u32(text.length), text, Buffer.alloc(4 + 4 + 2 + 1 + 67)]));
  const tags = [['desc', desc], ['wtpt', xyz(0.9642, 1, 0.8249)], ['rXYZ', xyz(0.5151, 0.2412, -0.0011)], ['gXYZ', xyz(0.2920, 0.6922, 0.0419)], ['bXYZ', xyz(0.1571, 0.0666, 0.7841)], ['rTRC', curv], ['gTRC', curv], ['bTRC', curv]];
  let at = 128 + 4 + 12 * tags.length;
  const table = [u32(tags.length)], data = [];
  for (const [sig, body] of tags) { table.push(Buffer.from(sig), u32(at), u32(body.length)); data.push(body); at += body.length; }
  const head = Buffer.concat([u32(at), Buffer.alloc(4), Buffer.from([2, 0x10, 0, 0]), Buffer.from('mntrRGB XYZ '), Buffer.alloc(12), Buffer.from('acsp'), Buffer.alloc(4 + 4 + 4 + 4 + 8 + 4), s15(0.9642), s15(1), s15(0.8249), Buffer.alloc(4 + 16 + 28)]);
  const icc = Buffer.concat([head, ...table, ...data]);
  const chunk = (type, body) => Buffer.concat([u32(body.length), Buffer.from(type), body, u32(crc32(Buffer.concat([Buffer.from(type), body])))]);
  const rows = Buffer.concat(Array.from({ length: side }, () => Buffer.concat([Buffer.from([0]), ...Array.from({ length: side }, () => Buffer.from([...rgb, 255]))])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.concat([u32(side), u32(side), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('iCCP', Buffer.concat([Buffer.from('P3\0'), Buffer.from([0]), deflateSync(icc)])), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const FAKE_SPEC = { version: '0.1.0', from: FROM, repo: 'github.com/exvanitas/avif-sequence', folder: 'encoder/stand-in', files: [
  { name: 'avif-sequence.wasm', sha256: sha(FAKE_WASM), size: FAKE_WASM.length }, { name: 'avif-sequence.js', sha256: sha(FAKE_JS), size: FAKE_JS.length }
] };

const HARNESS = fs.mkdtempSync(path.join(os.tmpdir(), 'smaller-'));
await build({
  root: DESKTOP, configFile: false, logLevel: 'error', publicDir: false,
  build: { outDir: HARNESS, emptyOutDir: false, minify: false, lib: { entry: path.join(HERE, 'fake-hub.ts'), formats: ['iife'], name: 'FakeHub', fileName: () => 'hub.js' } }
});
await build({
  root: DESKTOP, configFile: false, logLevel: 'error', publicDir: false, plugins: [playerBundle()],
  build: { outDir: HARNESS, emptyOutDir: false, minify: false, rollupOptions: { input: path.join(HERE, 'maker-page.ts'), output: { format: 'iife', entryFileNames: 'maker-page.js' } } }
});

const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.woff2': 'font/woff2', '.png': 'image/png' };
const server = http.createServer((q, a) => {
  const p = decodeURIComponent(q.url.split('?')[0]);
  if (p === '/__hub.html') { a.writeHead(200, { 'content-type': 'text/html' }); return a.end('<!doctype html><meta charset=utf-8><title>hub</title><script src="__hub.js"></script>'); }
  const f = p === '/__hub.js' ? path.join(HARNESS, 'hub.js') : p === '/maker.js' ? path.join(HARNESS, 'maker-page.js') : p === '/__sample.json' ? path.join(REPO, 'packages/test-support/fixtures/sample.json') : p.startsWith('/__art/') ? path.join(ART, p.slice(7)) : path.join(APP, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { a.writeHead(404); return a.end(); }
  a.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); a.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

const results = [];
const ok = (name, good, detail) => { results.push(!!good); console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`); };

const browser = await chromium.launch({ headless: true, executablePath: chrome(), args: ['--no-sandbox'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 720 } });
  const hub = await ctx.newPage(), lines = [];
  /* What the CDN is asked for, and what it answers: the stand-in, bytes that don't match, or the real files. */
  let mode = 'fake';
  const fetched = [];
  await ctx.route(`${FROM}**`, route => {
    const name = route.request().url().slice(FROM.length);
    fetched.push(name);
    const body = mode === 'wrong' ? Buffer.from('not the encoder') : mode === 'real' ? fs.readFileSync(path.join(REAL, name)) : name === 'avif-sequence.wasm' ? FAKE_WASM : FAKE_JS;
    return route.fulfill({ status: 200, contentType: name.endsWith('.wasm') ? 'application/wasm' : 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body });
  });
  await ctx.route('**/library/**', async route => {
    const p = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)), body = await hub.evaluate(f => H.file(f), p);
    if (!body) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, contentType: 'image/webp', body: Buffer.from(body, 'base64') });
  });
  hub.on('pageerror', e => lines.push('hub pageerror ' + e.message));
  await hub.goto(`${ORIGIN}/__hub.html`);
  const ids = await hub.evaluate(o => H.boot(o), { buddies: [{ name: 'Fake', art: '/__art/pip/main.webp', out: 0 }, { name: 'Pinned', art: '/__art/olive/main.webp', out: 0 }] });
  /* her folder in the library: every file's name and SHA-256 */
  const library = c => hub.evaluate(async i => Promise.all([...H.exe().files].filter(([k]) => k.startsWith(`library/${i}/`)).sort(([a], [b]) => a < b ? -1 : 1)
    .map(async ([k, v]) => [k.slice(k.lastIndexOf('/') + 1), [...new Uint8Array(await crypto.subtle.digest('SHA-256', v))].map(b => b.toString(16).padStart(2, '0')).join('')])), c);
  const onDisk = c => hub.evaluate(i => { const f = H.exe().files.get(`library/${i}/buddy.json`); return f ? JSON.parse(new TextDecoder().decode(f)) : null; }, c);

  /* The Maker on her, with an exe whose data folder is a map in the page. */
  async function opened(id, spec) {
    const page = await ctx.newPage();
    await page.addInitScript(([b, s]) => {
      window.__BUDDIES__ = b;
      if (s) window.__ENCODER_SPEC__ = s;
      const data = window.__DATA__ = new Map();
      window.__TAURI__ = { core: { invoke: async (cmd, args, o) => {
        if (cmd === 'data_write') { data.set(decodeURIComponent(o.headers['x-path']), new Uint8Array(args)); return; }
        if (cmd === 'data_read') { const f = data.get(args.path); if (!f) throw new Error('not found'); return f.slice().buffer; }
        if (cmd === 'data_list') {
          const pre = args.dir ? args.dir + '/' : '', seen = new Map();
          for (const [k, v] of data) if (k.startsWith(pre)) { const rest = k.slice(pre.length), dir = rest.includes('/'), name = dir ? rest.slice(0, rest.indexOf('/')) : rest; seen.set(name, { name, dir, size: dir ? 0 : v.length, modified: 0 }); }
          return [...seen.values()];
        }
        if (cmd === 'data_delete') { for (const k of [...data.keys()]) if (k === args.path || k.startsWith(args.path + '/')) data.delete(k); return; }
        if (cmd === 'data_move') { const f = data.get(args.from); if (!f) throw new Error('not found'); if (data.has(args.to)) throw new Error('there already'); data.delete(args.from); data.set(args.to, f); return; }
        console.log('EXE ' + JSON.stringify({ cmd, args }));
      } }, event: { listen: async () => {} } };
    }, [{ n: 0, id, label: 'maker-' + id }, spec]);
    page.on('pageerror', e => lines.push('pageerror ' + e.message));
    page.on('console', m => {
      const t = m.text();
      if (t.startsWith('EXE ')) { const c = JSON.parse(t.slice(4)); if (c.cmd === 'log_line') lines.push(c.args.line); return; }
      if (m.type() === 'error') lines.push('console ' + t);
    });
    await page.goto(`${ORIGIN}/maker.html`);
    const up = await page.evaluate(() => new Promise(done => {
      const gave = setTimeout(() => done(false), 20000);
      const look = () => window.M && M.maker.state ? M.settled().then(() => { clearTimeout(gave); done(true); }) : setTimeout(look, 20);
      look();
    }));
    if (!up) throw new Error(`the Maker page didn't start: ${lines.slice(-5).join(' | ')}`);
    return page;
  }
  /* Gives her poses, drawn here: noise (big as PNG), flat colour (tiny as PNG), shapes, and a pose of
     ramp.avif with a picture of its own beside it. Then saves. */
  const posed = (page, kinds) => page.evaluate(async ([kinds, ramp]) => {
    const pic = (kind, i, w, h) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d');
      if (kind === 'noise') { const im = x.createImageData(w, h); crypto.getRandomValues(im.data); for (let j = 3; j < im.data.length; j += 4) im.data[j] = 64 + (im.data[j] >> 1); x.putImageData(im, 0, 0); }
      else if (kind === 'flat') { x.fillStyle = `hsl(${i * 40} 70% 50%)`; x.fillRect(8, 4, 48, 40); }
      else { const g = x.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2); g.addColorStop(0, `hsl(${i * 30} 80% 60%)`); g.addColorStop(1, 'transparent'); x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = '#222'; x.beginPath(); x.arc(w * (.3 + i * .05), h * .4, w * .08, 0, 7); x.fill(); x.font = `${h / 4}px sans-serif`; x.fillText(String(i), w * .6, h * .8); }
      return c.toDataURL('image/png');
    };
    const box = { x0: 0, y0: 0, x1: 1, y1: 1 }, p = M.maker.current();
    /* ramp.avif's own pictures, each as a PNG: what the stand-in encoder hands back is then a fair AVIF of them */
    const rampPngs = [];
    if (kinds.some(k => k[1] === 'ramp' || k[1] === 'mixed')) {
      const d = new ImageDecoder({ data: Uint8Array.from(atob(ramp.slice(ramp.indexOf(',') + 1)), c => c.charCodeAt(0)), type: 'image/avif' });
      await d.tracks.ready;
      for (let i = 0; i < 8; i++) {
        const { image } = await d.decode({ frameIndex: i }), px = new Uint8ClampedArray(64 * 48 * 4);
        await image.copyTo(px, { format: 'RGBA', colorSpace: 'srgb' }); image.close();
        const c = document.createElement('canvas'); c.width = 64; c.height = 48; c.getContext('2d').putImageData(new ImageData(px, 64, 48), 0, 0);
        rampPngs.push(c.toDataURL('image/png'));
      }
      d.close();
    }
    for (const [key, kind, n, w, h] of kinds) {
      if (kind === 'mixed') p.poses[key] = { fps: 6, anim: { src: ramp, n: 8 }, frames: [...Array.from({ length: 7 }, (_, i) => ({ src: '', bb: box, at: i })), { src: rampPngs[7], bb: box }] };
      else if (kind === 'ramp') p.poses[key] = { fps: 6, frames: rampPngs.map(src => ({ src, bb: box })) };
      else p.poses[key] = { fps: 6, frames: Array.from({ length: n }, (_, i) => ({ src: pic(kind, i, w, h), bb: box })) };
    }
    M.maker.saveNow(); await M.store.flush();
    /* drawn again, as an edit in the view would */
    M.maker.select(p.id);
  }, [kinds, 'data:image/avif;base64,' + RAMP.toString('base64')]);
  const dialog = page => page.locator('dialog.smaller');
  const words = page => dialog(page).innerText();
  const poseOf = (page, key) => page.evaluate(k => { const p = M.maker.current().poses[k]; return p && { anim: p.anim ? { n: p.anim.n, len: p.anim.src.length } : null, frames: p.frames.map(f => ({ at: f.at, src: f.src.slice(0, 22), srcLen: f.src.length })) }; }, key);
  const cspErrors = () => lines.filter(l => /maker error csp/.test(l));

  /* ---------- the app's own pins: offered on a click, and a download that doesn't match refused ---------- */
  {
    const page = await opened(ids.Pinned, null);
    await posed(page, [['walk', 'noise', 8, 64, 48]]);
    /* Colour: a picture with its own profile is read as an <img> shows it, in sRGB, not as the numbers in the file. */
    const colour = await page.evaluate(async src => {
      const im = new Image(); im.src = src; await im.decode();
      const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
      const shown = [...x.getImageData(8, 8, 1, 1).data].slice(0, 3), read = await window.__pixels(src);
      return { shown, read: read.data.slice((8 * 16 + 8) * 4, (8 * 16 + 8) * 4 + 3) };
    }, 'data:image/png;base64,' + p3Png([200, 100, 50]).toString('base64'));
    const off = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    ok('a Display P3 picture is read in sRGB as the app shows it, not as its raw numbers', off(colour.shown, [200, 100, 50]) > 8 && off(colour.read, colour.shown) <= 3, colour);
    const v2 = (await onDisk(ids.Pinned)).version;
    await page.waitForTimeout(500);
    ok('a format 2 buddy is saved as format 2, and opening the Maker fetches nothing', v2 === 2 && fetched.length === 0, { v2, fetched });
    const button = page.getByRole('button', { name: 'Make smaller', exact: true });
    ok('Make smaller is offered for a buddy with frame poses', await button.isVisible());
    await button.click();
    const offer = await words(page);
    await shot(page, '1-offer');
    ok('the dialog says what is fetched, from where, how big and why, and nothing is fetched yet',
      /avif-sequence 0\.1\.0/.test(offer) && /cdn\.jsdelivr\.net/.test(offer) && /github\.com\/exvanitas\/avif-sequence/.test(offer) && /3\.7 MB/.test(offer) && /sends nothing about your buddies\. Like any download, it shows jsDelivr your IP address\./.test(offer) && fetched.length === 0, offer);
    mode = 'wrong';
    await dialog(page).getByRole('button', { name: /^Download encoder/ }).click();
    await dialog(page).locator('[data-smaller-problem]').waitFor({ timeout: 10000 });
    const said = await words(page), kept = await page.evaluate(() => [...window.__DATA__.keys()]);
    await shot(page, '2-refused');
    ok('a download that doesn\'t match the pinned SHA-256 is refused, in plain words, and nothing is kept', /isn't the one this app expects, so it wasn't kept/.test(said) && kept.length === 0, { said, kept });
    await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
    ok('she\'s unchanged', (await poseOf(page, 'walk')).anim === null && (await onDisk(ids.Pinned)).version === 2);

    if (REAL) {
      /* ---------- the real encoder, end to end ---------- */
      mode = 'real';
      await posed(page, [['walk', 'shapes', 12, 200, 160], ['wave', 'shapes', 6, 200, 160]]);
      await page.getByRole('button', { name: 'Make smaller', exact: true }).click();
      await dialog(page).getByRole('button', { name: /^Download encoder/ }).click();
      await dialog(page).getByRole('button', { name: 'Make smaller', exact: true }).click({ timeout: 20000 });
      await dialog(page).locator('[data-smaller-done]').waitFor({ timeout: 120000 });
      await page.evaluate(() => M.store.flush());
      const done = await words(page), walk = await poseOf(page, 'walk'), disk = await onDisk(ids.Pinned);
      ok('real encoder: the pose is one AVIF of its 12 pictures, shown from its playback, and saved as format 3',
        walk.anim?.n === 12 && walk.frames.every((f, i) => f.at === i && f.src.startsWith('data:image/webp')) && disk.version === 3 && !!disk.buddy.poses.walk.anim, { walk: walk.anim, frames: walk.frames.slice(0, 2), version: disk.version, done });
      ok('real encoder: the page logged what it did', lines.some(l => /make smaller: encoder downloaded and checked/.test(l)) && lines.some(l => /make smaller: \d+ of \d+ poses smaller/.test(l)), lines.filter(l => /make smaller/.test(l)));
      await dialog(page).getByRole('button', { name: 'Done', exact: true }).click();
    } else console.log('note: AVIF_SEQUENCE_DIR not set, so the real encoder wasn\'t run');
    await page.close();
  }

  /* ---------- the stand-in: download, every kind of pose, cancel, and a changed file ---------- */
  {
    mode = 'fake';
    const page = await opened(ids.Fake, FAKE_SPEC);
    await posed(page, [['walk', 'ramp'], ['sit', 'noise', 2, 32, 32], ['wave', 'flat', 8, 64, 48], ['dance', 'mixed']]);
    const before = { walk: await poseOf(page, 'walk'), sit: await poseOf(page, 'sit'), wave: await poseOf(page, 'wave') };
    const lib0 = await library(ids.Fake);
    await page.getByRole('button', { name: 'Make smaller', exact: true }).click();
    await dialog(page).getByRole('button', { name: /^Download encoder/ }).click();
    await dialog(page).getByRole('button', { name: 'Make smaller', exact: true }).click({ timeout: 10000 });
    const kept = await page.evaluate(() => [...window.__DATA__.keys()].sort());
    ok('the download was checked and kept in the data folder', JSON.stringify(kept) === JSON.stringify(['encoder/stand-in/avif-sequence.js', 'encoder/stand-in/avif-sequence.wasm']), kept);
    await dialog(page).locator('[data-smaller-done]').waitFor({ timeout: 30000 });
    await shot(page, '4-done');
    const done = await words(page);
    const walk = await poseOf(page, 'walk'), sit = await poseOf(page, 'sit'), wave = await poseOf(page, 'wave'), dance = await poseOf(page, 'dance');
    ok('a pose that gains becomes one AVIF, each frame pointing at its picture, shown from the AVIF played back', walk.anim?.n === 8 && walk.frames.every((f, i) => f.at === i && f.src.startsWith('data:image/webp')), walk);
    ok('a pose whose encode failed stays exactly as it was, and says why', JSON.stringify(sit) === JSON.stringify(before.sit) && /Kept as it was: the stand-in encodes only 64 x 48/.test(done), sit);
    ok('a pose that doesn\'t gain stays exactly as it was', JSON.stringify(wave) === JSON.stringify(before.wave) && /Kept as it was: it would make her file no smaller/.test(done), wave);
    ok('a mixed pose (AVIF pictures and one of its own) is re-packed into one AVIF', dance.anim?.n === 8 && dance.frames.every((f, i) => f.at === i), dance);
    ok('it shows the sizes before and after', /Done\. Her file is [\d.]+ (KB|MB) now, from [\d.]+ (KB|MB)\./.test(done) && /\d+ KB to \d+ KB/.test(done), done.split('\n').slice(0, 3));
    await dialog(page).getByRole('button', { name: 'Done', exact: true }).click();
    await page.evaluate(() => M.store.flush());
    /* The library keeps her as a manifest and content-addressed files. */
    const disk = await onDisk(ids.Fake), w = disk.buddy.poses.walk, avifFile = await hub.evaluate(([i, n]) => H.file(`library/${i}/${n}`), [ids.Fake, w.anim.src]);
    ok('saving writes format 3: the AVIF bytes as made, frames as {at, bb}, the kept poses as they were',
      disk.version === 3 && /\.avif$/.test(w.anim.src) && avifFile === RAMP.toString('base64') && w.frames.every(f => Object.keys(f).sort().join() === 'at,bb') && !disk.buddy.poses.sit.anim && disk.buddy.poses.sit.frames.every(f => /\.png$/.test(f.src)),
      { version: disk.version, walk: w.anim, sit: disk.buddy.poses.sit.frames.map(f => f.src) });

    /* Undo, from the bar: her library folder is byte for byte what it was before Make smaller. */
    ok('the Done step says it can be undone', /You can Undo this while the Maker is open\./.test(done) && /made again: its AVIF pictures were encoded a second time/.test(done), done.split('\n').slice(0, 8));
    await page.getByRole('button', { name: 'Undo Make smaller', exact: true }).click();
    await page.evaluate(() => M.store.flush());
    const lib1 = await library(ids.Fake);
    ok('Undo Make smaller in the bar puts her back: manifest and every image file the same bytes as before', JSON.stringify(lib1) === JSON.stringify(lib0) && !(await page.getByRole('button', { name: 'Undo Make smaller', exact: true }).isVisible()), { same: JSON.stringify(lib1) === JSON.stringify(lib0), files: lib0.length });
    /* and from the dialog's Done step */
    await page.getByRole('button', { name: 'Make smaller', exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Make smaller', exact: true }).click({ timeout: 10000 });
    await dialog(page).locator('[data-smaller-done]').waitFor({ timeout: 30000 });
    await dialog(page).getByRole('button', { name: 'Undo', exact: true }).click();
    await page.evaluate(() => M.store.flush());
    const lib2 = await library(ids.Fake);
    ok('Undo in the Done step does the same', JSON.stringify(lib2) === JSON.stringify(lib0) && !(await dialog(page).count()), { after: lib2.length });
    /* changed since: Undo says it isn't possible, and changes nothing */
    await page.getByRole('button', { name: 'Make smaller', exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Make smaller', exact: true }).click({ timeout: 10000 });
    await dialog(page).locator('[data-smaller-done]').waitFor({ timeout: 30000 });
    await dialog(page).getByRole('button', { name: 'Done', exact: true }).click();
    await page.evaluate(() => { M.maker.current().poses.walk.fps = 9; M.maker.saveNow(); return M.store.flush(); });
    const edited = await library(ids.Fake);
    await page.getByRole('button', { name: 'Undo Make smaller', exact: true }).click();
    await page.waitForTimeout(300);
    await shot(page, '5-undo-refused');
    const toastSaid = await page.locator('.toast').innerText().catch(() => '');
    await page.evaluate(() => M.store.flush());
    ok('Undo after an edit to one of those poses says it isn\'t possible, asks nothing, and changes nothing',
      toastSaid === "Undo isn't possible: you've changed Walk since." && !(await page.locator('.confirm').count()) && JSON.stringify(await library(ids.Fake)) === JSON.stringify(edited), toastSaid);

    /* Cancel: nothing changes. */
    await posed(page, [['run', 'noise', 8, 64, 48]]);
    const run0 = await poseOf(page, 'run');
    await page.getByRole('button', { name: 'Make smaller', exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Make smaller', exact: true }).click({ timeout: 10000 });
    await dialog(page).locator('[data-pose="run"] [data-state="encoding"]').waitFor({ timeout: 10000 });
    await shot(page, '3-running');
    await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForTimeout(2000);
    const run1 = await poseOf(page, 'run'), toast = await page.locator('.toast').innerText().catch(() => '');
    ok('Cancel mid-encode leaves her unchanged, says so, and closes', JSON.stringify(run1) === JSON.stringify(run0) && /cancelled\. Nothing changed/.test(toast) && !(await dialog(page).count()), toast);

    /* A file in the data folder changed since it was installed: not installed any more, cleared, and offered again. */
    const kept0 = await page.evaluate(() => [...window.__DATA__.entries()].map(([k, v]) => [k, v.slice()]));
    await page.evaluate(() => { const f = window.__DATA__.get('encoder/stand-in/avif-sequence.js'); f[0] ^= 1; });
    await page.getByRole('button', { name: 'Make smaller', exact: true }).click();
    await dialog(page).locator('[data-smaller-offer]').waitFor({ timeout: 10000 });
    ok('an encoder file changed in place counts as not installed: it\'s cleared and the download offered again', (await page.evaluate(() => window.__DATA__.size)) === 0);
    await page.keyboard.press('Escape');
    /* One changed between that check and the load: refused at load. */
    await page.evaluate(k => { for (const [name, v] of k) window.__DATA__.set(name, new Uint8Array(Object.values(v))); }, kept0);
    await page.getByRole('button', { name: 'Make smaller', exact: true }).click();
    const go = dialog(page).getByRole('button', { name: 'Make smaller', exact: true });
    await go.waitFor({ timeout: 10000 });
    await page.evaluate(() => { const f = window.__DATA__.get('encoder/stand-in/avif-sequence.js'); f[0] ^= 1; });
    await go.click();
    await dialog(page).locator('[data-smaller-problem]').waitFor({ timeout: 10000 });
    const said = await words(page);
    ok('an encoder changed in the data folder is refused before it runs', /isn't the one that was downloaded, so it wasn't used/.test(said) && JSON.stringify(await poseOf(page, 'run')) === JSON.stringify(run0), said);
    await dialog(page).getByRole('button', { name: 'Download it again', exact: true }).click();
    await dialog(page).locator('[data-smaller-offer]').waitFor({ timeout: 10000 });
    ok('Download it again takes the changed files away and offers the download', (await page.evaluate(() => window.__DATA__.size)) === 0);
    await page.keyboard.press('Escape');
    ok('Escape closes it', !(await dialog(page).count()));
    await page.close();
  }

  ok('nothing the pages needed was refused by their CSP', cspErrors().length === 0, cspErrors());
  ok('no page errors', !lines.some(l => /pageerror|console /.test(l)), lines.filter(l => /pageerror|console /.test(l)).slice(0, 5));
  ok('only the encoder\'s two files were ever fetched', fetched.every(f => f === 'avif-sequence.wasm' || f === 'avif-sequence.js'), fetched);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(HARNESS, { recursive: true, force: true });
}
const failed = results.filter(g => !g).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
