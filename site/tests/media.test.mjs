/* Round 2: one way for every picture onto the site, and what the build reads and writes around it. Every
   picture a page loads comes out of reencode.py and is checked by the build before anything names it;
   art files are opened once and pinned before anything looks inside; a failed build leaves the last one;
   downloads and the version are what the page says they are; the stage's band follows who's out. */
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { artFolder, buildSite, emitted, fileRules, publishBuddy, staging } from '../build.mjs';
import { needs } from '../gallery.mjs';
import { band, tallest } from '../stage/surfaces.ts';
import { PYTHON, withAvif, withPictures } from './python.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-media-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const sha = b => createHash('sha256').update(b).digest('hex');
const SAMPLE = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'packages/test-support/fixtures/sample.json'));
const AVIF_FIXTURE = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'two.avif'));
const renamed = (bytes, name) => { const f = JSON.parse(bytes.toString('utf8')); f.buddy.name = name; return Buffer.from(JSON.stringify(f)); };
const record = (over = {}) => ({
  slug: 'olive', name: 'Olive', file: 'gallery/olive.buddy', bytes: SAMPLE.length, sha256: sha(SAMPLE),
  artist: { name: 'Someone' }, licence: 'cc-by-4.0', artNotMine: false, about: 'A test buddy.', pose: 'wave', added: '2026-12-05', ...over
});
const dirOf = (name, files) => {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, bytes] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), bytes); }
  return dir;
};
const build = (name, art, more = {}) => buildSite({ out: path.join(tmp, `out-${name}`), art, version: '1.0.1', ga: '', noStage: true, gallery: [], ...more });
/* pictures made with this Python's Pillow, for inputs no fixture holds */
const pillow = (code, dir) => execFileSync(PYTHON, ['-c', `from PIL import Image\nimport os\nos.chdir(${JSON.stringify(dir)})\n${code}`]);
/* a stand-in for Python that writes `what` to every job's out and says it's done */
const fakeWorker = (name, what) => {
  const f = path.join(tmp, `worker-${name}.mjs`);
  fs.writeFileSync(f, `#!/usr/bin/env node
import fs from 'node:fs';
const w = JSON.parse(fs.readFileSync(0, 'utf8'));
for (const j of w.jobs) { const out = j.out; ${what} }
console.log('{"done": 1}');
`, { mode: 0o755 });
  return f;
};
/* the loop count in an animated WebP's ANIM chunk */
const webpLoop = b => { const i = b.indexOf('ANIM'); return i < 0 ? null : b.readUInt16LE(i + 8 + 4); };

describe('every picture a page loads comes out of reencode.py', () => {
  withPictures('the landing page\'s screenshots too: made again, named by their bytes, sized from the file', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'shot-'));
    pillow("Image.new('RGB', (320, 180), (200, 120, 80)).save('desktop.webp', quality=100)", dir);
    const given = fs.readFileSync(path.join(dir, 'desktop.webp'));
    const out = path.join(tmp, 'out-shots');
    const r = await build('shots', dirOf('art-shots', { 'shots/desktop.webp': given }));
    expect(r.shots).toEqual(['desktop']);
    const served = fs.readdirSync(path.join(out, 'shots'));
    expect(served).toHaveLength(1);
    expect(served[0]).toMatch(/^[0-9a-f]{16}\.webp$/);
    const bytes = fs.readFileSync(path.join(out, 'shots', served[0]));
    expect(bytes.equals(given)).toBe(false);
    expect(served[0].slice(0, 16)).toBe(sha(bytes).slice(0, 16));
    expect(read(out, 'index.html')).toContain(`src="/shots/${served[0]}" width="320" height="180"`);
  });
  withPictures('a screenshot that isn\'t a picture stops the build; nothing of it is served', async () => {
    await expect(build('bad-shot', dirOf('art-bad-shot', { 'shots/desktop.webp': Buffer.from('RIFF\0\0\0\0WEBPnot really') }))).rejects.toThrow(/couldn't make the pictures/);
    expect(fs.existsSync(path.join(tmp, 'out-bad-shot'))).toBe(false);
  });
  it('a screenshot over one picture\'s cap isn\'t read', async () => {
    const r = await fileRules();
    const art = dirOf('art-big-shot', {});
    fs.mkdirSync(path.join(art, 'shots'));
    fs.writeFileSync(path.join(art, 'shots/desktop.webp'), Buffer.alloc(r.LIMIT.image + 1));
    await expect(build('big-shot', art)).rejects.toThrow(/more than the 8000000 one picture may be/);
  });
});

describe('the build checks what the worker wrote before anything names it', () => {
  it('a file it should have written and didn\'t', async () => {
    const r = await fileRules();
    expect(() => emitted(path.join(tmp, 'nothing.webp'), 'webp', r)).toThrow(/not written/);
  });
  it('a file over the stage\'s cap for one picture', async () => {
    const r = await fileRules();
    const f = path.join(tmp, 'huge.webp');
    fs.writeFileSync(f, Buffer.alloc(r.LIMIT.image + 1));
    expect(() => emitted(f, 'webp', r)).toThrow(/more than the 8000000 a page takes/);
  });
  it('a file that isn\'t what it should be, or an AVIF without the frames her JSON will say', async () => {
    const r = await fileRules();
    const f = path.join(tmp, 'png.webp');
    fs.writeFileSync(f, AVIF_FIXTURE);
    expect(() => emitted(f, 'webp', r)).toThrow(/not a webp the app reads/);
    const a = path.join(tmp, 'two.avif');
    fs.writeFileSync(a, AVIF_FIXTURE);
    expect(() => emitted(a, 'avif', r, 3)).toThrow(/holds 2 pictures, not the 3/);
    const ok = emitted(a, 'avif', r, 2);
    expect(ok).toMatchObject({ name: `${sha(AVIF_FIXTURE).slice(0, 16)}.avif`, w: 20, h: 10 });
  });
  it('a worker that says it\'s done but wrote nothing stops the build before her JSON is written', async () => {
    const r = await fileRules(), dir = path.join(tmp, 'fake-none');
    expect(() => publishBuddy(SAMPLE.toString('utf8'), dir, '/x', r, { python: fakeWorker('none', '') })).toThrow(/not written/);
    expect(fs.existsSync(path.join(dir, 'buddy.json'))).toBe(false);
  });
  it('a worker that writes something else, or markup, stops it too: sizes come only from the files', async () => {
    const r = await fileRules();
    const garbage = fakeWorker('garbage', `fs.writeFileSync(out, '<img src=x onerror=alert(1)>');`);
    expect(() => publishBuddy(SAMPLE.toString('utf8'), path.join(tmp, 'fake-garbage'), '/x', r, { python: garbage })).toThrow(/not a webp the app reads/);
  });
  withAvif('names follow what was made: a pose using other frames of the same animation is a new address', async () => {
    const r = await fileRules();
    const one = { app: 'desktop-buddies', version: 3, buddy: { name: 'T', base: { src: JSON.parse(SAMPLE.toString('utf8')).buddy.base.src }, poses: { wave: { frames: [{ at: 0 }, { at: 1 }], anim: { src: 'data:image/avif;base64,' + AVIF_FIXTURE.toString('base64'), n: 2 } } } } };
    const other = structuredClone(one); other.buddy.poses.wave.frames = [{ at: 1 }];
    const a = publishBuddy(JSON.stringify(one), path.join(tmp, 'names-a'), '/x', r).buddy.poses.wave.anim.src;
    const again = publishBuddy(JSON.stringify(one), path.join(tmp, 'names-a2'), '/x', r).buddy.poses.wave.anim.src;
    const b = publishBuddy(JSON.stringify(other), path.join(tmp, 'names-b'), '/x', r).buddy.poses.wave.anim.src;
    expect(again).toBe(a);
    expect(b).not.toBe(a);
    for (const [dir, src] of [['names-a', a], ['names-b', b]]) expect(path.basename(src).slice(0, 16)).toBe(sha(fs.readFileSync(path.join(tmp, dir, path.basename(src)))).slice(0, 16));
  });
  withAvif('a version 4 file publishes, her blink naming the same frames, and the gallery knows which release opens it', async () => {
    const r = await fileRules();
    expect(r.VERSION).toBe(4);
    const four = { app: 'desktop-buddies', version: 4, buddy: { name: 'T', base: { src: JSON.parse(SAMPLE.toString('utf8')).buddy.base.src }, poses: { watch_cursor: { frames: [{ at: 1 }, { at: 1 }, { at: 0 }], blink: [2], anim: { src: 'data:image/avif;base64,' + AVIF_FIXTURE.toString('base64'), n: 2 } } } } };
    const pose = publishBuddy(JSON.stringify(four), path.join(tmp, 'four'), '/x', r).buddy.poses.watch_cursor;
    expect(pose.blink).toEqual([2]);
    expect(pose.frames.map(f => f.at)).toEqual([1, 1, 0]);
    const newer = { ...four, version: r.VERSION + 1 };
    expect(() => publishBuddy(JSON.stringify(newer), path.join(tmp, 'newer'), '/x', r)).toThrow(/not a Desktop Buddies file this build knows/);
    /* a version with no release of its own in gallery.mjs would read as one 1.0.1 opens */
    expect(needs(r.VERSION)).not.toBe(needs(undefined));
  });
  withAvif('an animation carries no time it was written, so the same frames are the same bytes any second', async () => {
    const r = await fileRules();
    const one = { app: 'desktop-buddies', version: 3, buddy: { name: 'T', base: { src: JSON.parse(SAMPLE.toString('utf8')).buddy.base.src }, poses: { wave: { frames: [{ at: 0 }, { at: 1 }], anim: { src: 'data:image/avif;base64,' + AVIF_FIXTURE.toString('base64'), n: 2 } } } } };
    const src = publishBuddy(JSON.stringify(one), path.join(tmp, 'times'), '/x', r).buddy.poses.wave.anim.src;
    const d = fs.readFileSync(path.join(tmp, 'times', path.basename(src)));
    /* every mvhd, tkhd and mdhd: creation and modification times, 0 */
    const times = [];
    const walk = (s, e) => {
      while (s + 8 <= e) {
        let size = d.readUInt32BE(s), h = 8;
        const kind = d.toString('latin1', s + 4, s + 8);
        if (size === 1) { size = Number(d.readBigUInt64BE(s + 8)); h = 16; } else if (size === 0) size = e - s;
        if (['moov', 'trak', 'mdia'].includes(kind)) walk(s + h, s + size);
        if (['mvhd', 'tkhd', 'mdhd'].includes(kind)) {
          const n = d[s + h] === 1 ? 8 : 4;
          times.push([kind, d.subarray(s + h + 4, s + h + 4 + 2 * n).every(x => x === 0)]);
        }
        s += size;
      }
    };
    walk(0, d.length);
    expect(times.map(t => t[0])).toContain('mvhd');
    expect(times.filter(t => t[0] === 'tkhd').length).toBeGreaterThan(0);
    expect(times.filter(t => !t[1])).toEqual([]);
  });
});

describe('reencode.py decodes what the app plays, as the app plays it', () => {
  const run = jobs => spawnSync(PYTHON, [path.join(import.meta.dirname, '..', 'reencode.py')], {
    input: JSON.stringify({ limits: { cpu: 60, memory: 1024 ** 3, threads: 2, side: 2048, pixels: 2048 * 2048 }, jobs }), encoding: 'utf8'
  });
  withPictures('an APNG\'s separate default image isn\'t a frame, and its loop count stays', async () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'apng-'));
    /* a default image (red) shown only where APNG isn't played, then two frames that loop twice */
    pillow("f = [Image.new('RGBA', (8, 8), c) for c in [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255)]]\nf[0].save('a.png', save_all=True, append_images=f[1:], default_image=True, loop=2, duration=100)", dir);
    expect(run([{ kind: 'image', in: path.join(dir, 'a.png'), out: path.join(dir, 'a.webp') }]).status).toBe(0);
    const out = fs.readFileSync(path.join(dir, 'a.webp'));
    const r = await fileRules();
    expect(r.imageHeader(new Uint8Array(out)).frames).toBe(2);
    expect(r.imageHeader(new Uint8Array(fs.readFileSync(path.join(dir, 'a.png')))).frames).toBe(2);
    expect(webpLoop(out)).toBe(2);
  });
  withPictures('a GIF that plays once still plays once; one that loops forever still does', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'gif-'));
    pillow("f = [Image.new('RGB', (8, 8), c) for c in [(255, 0, 0), (0, 255, 0)]]\nf[0].save('once.gif', save_all=True, append_images=f[1:], duration=100)\nf[0].save('ever.gif', save_all=True, append_images=f[1:], duration=100, loop=0)", dir);
    expect(run([{ kind: 'image', in: path.join(dir, 'once.gif'), out: path.join(dir, 'once.webp') }, { kind: 'image', in: path.join(dir, 'ever.gif'), out: path.join(dir, 'ever.webp') }]).status).toBe(0);
    expect(webpLoop(fs.readFileSync(path.join(dir, 'once.webp')))).toBe(1);
    expect(webpLoop(fs.readFileSync(path.join(dir, 'ever.webp')))).toBe(0);
  });
  it('decodes every picture of an animation, not only the ones her poses use', () => {
    const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'reencode.py'), 'utf8');
    const avif = src.slice(src.indexOf("elif kind == 'avif'"), src.indexOf("elif kind == 'still'"));
    expect(avif).toMatch(/for a in range\(n\):\s*im\.seek\(a\)\s*fits\(im, job\['in'\]\)\s*pic = im\.convert\('RGBA'\)\s*if a in keep:/);
  });
});

describe('the art folder: opened once, pinned before anything looks inside', () => {
  it('refuses a folder given as a link', async () => {
    const real = dirOf('art-real', { 'gallery/olive.buddy': SAMPLE });
    const link = path.join(tmp, 'art-link');
    fs.symlinkSync(real, link);
    await expect(build('art-link', link, { gallery: [record()] })).rejects.toThrow(/is a link; give the folder itself/);
    expect(() => artFolder(link)).toThrow(/link/);
  });
  it('doesn\'t read a file bigger than its pin', async () => {
    const big = Buffer.concat([SAMPLE, Buffer.alloc(1024, 32)]);
    await expect(build('bigger', dirOf('art-bigger', { 'gallery/olive.buddy': big }), { gallery: [record()] })).rejects.toThrow(new RegExp(`isn't the file olive's record approves \\(${big.length} bytes\\)`));
  });
  it('reads from the file it opened, and only regular files', () => {
    const art = artFolder(dirOf('art-read', { 'a/b.txt': Buffer.from('hello') }));
    expect(art.read('a/b.txt', 100)).toEqual({ bytes: Buffer.from('hello'), size: 5 });
    expect(art.read('a/b.txt', 4)).toEqual({ bytes: null, size: 5 });
    expect(art.read('a/none.txt', 100)).toBe(null);
    expect(() => art.read('a', 100)).toThrow(/isn't a file/);
    expect(() => art.read('a/../a/b.txt', 100)).toThrow(/plain path/);
  });
  it('checks every pin before the validator looks at any file', async () => {
    /* the first file is the one its record pins, but no buddy; the second isn't the one its record pins */
    const notBuddy = Buffer.from('{"app":"desktop-buddies","version":2,"buddy":{}}');
    const art = dirOf('art-order', { 'gallery/first.buddy': notBuddy, 'gallery/olive.buddy': Buffer.concat([SAMPLE, Buffer.from(' ')]) });
    const gallery = [record({ slug: 'first', name: 'First', file: 'gallery/first.buddy', bytes: notBuddy.length, sha256: sha(notBuddy) }), record()];
    await expect(build('order', art, { gallery })).rejects.toThrow(/olive\.buddy isn't the file olive's record approves/);
  });
});

describe('a failed build leaves the last one', () => {
  it('keeps the old site whole when the new build stops, and leaves no half-built folder', async () => {
    const out = path.join(tmp, 'out-keep');
    await build('keep', dirOf('art-keep', {}));
    const before = read(out, 'index.html');
    await expect(build('keep', dirOf('art-keep-bad', { 'gallery/olive.buddy': Buffer.from('changed') }), { gallery: [record()] })).rejects.toThrow(/record approves/);
    await expect(build('keep', null, { version: 'nope' })).rejects.toThrow(/--version/);
    expect(read(out, 'index.html')).toBe(before);
    expect(fs.readdirSync(tmp).filter(f => f.startsWith('.out-keep-'))).toEqual([]);
  });
  it('swaps a good build in, whole', async () => {
    const out = path.join(tmp, 'out-swap');
    await build('swap', null, { version: '1.0.1' });
    await build('swap', null, { version: '1.0.2' });
    expect(read(out, 'index.html')).toContain('desktop-buddies-1.0.2-setup-x64.exe');
    expect(read(out, 'index.html')).not.toContain('desktop-buddies-1.0.1-setup-x64.exe');
    expect(fs.statSync(out).mode & 0o777).toBe(0o755);
  });
  it('puts the old site back when the new one can\'t be moved in, and leaves nothing beside it', () => {
    const parent = fs.mkdtempSync(path.join(tmp, 'swap-fail-')), out = path.join(parent, 'site');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'index.html'), 'old');
    let calls = 0;
    const st = staging(out, (from, to) => {
      calls++;
      /* the second rename, the new build into place, fails */
      if (calls === 2) throw Object.assign(new Error('EXDEV: injected'), { code: 'EXDEV' });
      fs.renameSync(from, to);
    });
    fs.writeFileSync(path.join(st.dir, 'index.html'), 'new');
    expect(() => st.done()).toThrow(/injected/);
    expect(calls).toBe(3);
    expect(fs.readFileSync(path.join(out, 'index.html'), 'utf8')).toBe('old');
    expect(fs.readdirSync(parent).filter(f => f.startsWith('.site-old-'))).toEqual([]);
    st.failed();
    expect(fs.readdirSync(parent)).toEqual(['site']);
  });
  it('refuses an --out that is a link', async () => {
    const real = path.join(tmp, 'real-out');
    fs.mkdirSync(real);
    fs.symlinkSync(real, path.join(tmp, 'out-linked'));
    await expect(build('linked', null)).rejects.toThrow(/--out: .* is a link/);
  });
});

describe('the landing page\'s Rumi download', () => {
  const RUMI = renamed(SAMPLE, 'Rumi');
  const rumi = record({ slug: 'rumi', name: 'Rumi', file: 'rumi.buddy', bytes: RUMI.length, sha256: sha(RUMI) });
  withPictures('is her verified gallery file, at its real size, when the build has her', async () => {
    const out = path.join(tmp, 'out-dl');
    await build('dl', dirOf('art-dl', { 'rumi.buddy': RUMI }), { gallery: [rumi] });
    const index = read(out, 'index.html');
    expect(index).toContain(`<a class="btn" href="/gallery/rumi/${sha(RUMI)}/Rumi.buddy" download>Download Rumi</a>`);
    expect(index).toMatch(/Rumi\.buddy, [\d.]+ [KM]B, for Desktop Buddies 1\.0\.0 or later/);
    expect(index).not.toContain('releases/download/v1.1.0/Rumi.buddy');
  });
  it('is the release\'s file when the build has no art', async () => {
    const out = path.join(tmp, 'out-dl-none');
    await build('dl-none', null);
    expect(read(out, 'index.html')).toContain('releases/download/v1.1.0/Rumi.buddy');
  });
});

describe('--version', () => {
  it('is a release\'s version or the build stops', async () => {
    for (const version of ['1.0.1"><script>alert(1)</script>', 'v1.0.1', '1.0', '1.0.1 ', '../1.0.1', '1.0.1-', '1.0.1-beta..2'])
      await expect(build('version', null, { version }), version).rejects.toThrow(/--version must be a release's version/);
    for (const version of ['1.0.1', '2.10.0', '1.1.0-beta.2']) await expect(build('version-ok', null, { version })).resolves.toBeTruthy();
  });
});

describe('the band at the top of the screen', () => {
  it('counts her lift off a floor when it raises her', () => {
    expect(tallest({ size: 140, lift: { floor: 0.5 }, poses: { stand: { scale: 1 } } })).toBeCloseTo(210);
    expect(tallest({ size: 140, lift: { floor: -0.2 }, poses: {} })).toBe(140);
    expect(tallest({ size: 100, lift: { floor: 0.25 }, poses: { sleep: { scale: 1.6 } } })).toBeCloseTo(185);
  });
  it('follows who\'s out: it grows with a tall buddy, and shrinks when she goes home', () => {
    const tall = { size: 140, poses: { sleep: { scale: 1.8 } } }, small = { size: 104, poses: {} };
    expect(band([small, tall], 150)).toBeCloseTo(252);
    expect(band([small], 150)).toBe(104);
    expect(band([], 150)).toBe(150);
  });
});
