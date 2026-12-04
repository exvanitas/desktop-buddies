/* What reaches the site from the art folder, and what a page lets a reader do: files read only from
   inside --art, every file's pin checked before anything decodes it, the gallery's files in a folder of
   their own, every published buddy held to the app's caps, every picture a browser loads made by us
   within a budget, downloads bound to their digest, the licence list, and names and headings a screen
   reader can use. */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { buildSite, claimer, fileRules, publishBuddy } from '../build.mjs';
import { PYTHON, runsPython, withAvif, withPictures } from './python.mjs';
import { checkRecords, galleryIndex, LICENCES } from '../gallery.mjs';
import { tallest } from '../stage/surfaces.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-safety-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const sha = b => createHash('sha256').update(b).digest('hex');
const SAMPLE = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'packages/test-support/fixtures/sample.json'));
const renamed = (bytes, name) => { const f = JSON.parse(bytes.toString('utf8')); f.buddy.name = name; return Buffer.from(JSON.stringify(f)); };
const record = (over = {}) => ({
  slug: 'olive', name: 'Olive', file: 'gallery/olive.buddy', bytes: SAMPLE.length, sha256: sha(SAMPLE),
  artist: { name: 'Someone', link: 'https://example.com/someone' }, licence: 'cc-by-4.0', artNotMine: false,
  about: 'A test buddy.', pose: 'wave', added: '2026-12-04', ...over
});
const dirOf = (name, files) => {
  const dir = path.join(tmp, name);
  for (const [f, bytes] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), bytes); }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const cardOf = r => galleryIndex([{ ...r, version: 2, poses: 1, data: '/d.json', download: '/d.buddy', still: null, stills: [] }]).body;
const build = (name, art, more = {}) => buildSite({ out: path.join(tmp, `out-${name}`), art, version: '1.0.1', ga: '', noStage: true, ...more });

describe('files are read only from inside --art', () => {
  const outside = dirOf('outside', { 'olive.buddy': SAMPLE });
  it('refuses a listed file that is a link', async () => {
    const art = dirOf('art-link-file', {});
    fs.mkdirSync(path.join(art, 'gallery'));
    fs.symlinkSync(path.join(outside, 'olive.buddy'), path.join(art, 'gallery/olive.buddy'));
    await expect(build('link-file', art, { gallery: [record()] })).rejects.toThrow(/link/);
  });
  it('refuses a listed file whose folder is a link', async () => {
    const art = dirOf('art-link-dir', {});
    fs.symlinkSync(outside, path.join(art, 'gallery'));
    await expect(build('link-dir', art, { gallery: [record({ file: 'gallery/olive.buddy' })] })).rejects.toThrow(/link/);
  });
  it('refuses the landing page\'s rumi.buddy as a link too', async () => {
    const art = dirOf('art-link-rumi', {});
    fs.symlinkSync(path.join(outside, 'olive.buddy'), path.join(art, 'rumi.buddy'));
    await expect(build('link-rumi', art, { gallery: [record({ slug: 'rumi', file: 'rumi.buddy' })] })).rejects.toThrow(/link/);
  });
});

/* a Python that only notes it was run: anything that reaches it would have been decoded */
const spy = name => {
  const dir = path.join(tmp, `spy-${name}`), log = path.join(dir, 'ran');
  fs.mkdirSync(dir, { recursive: true });
  const py = path.join(dir, 'python');
  fs.writeFileSync(py, `#!/bin/sh\necho ran >> '${log}'\nexit 1\n`, { mode: 0o755 });
  return { python: py, ran: () => fs.existsSync(log) };
};

describe('every file is checked against its pin before anything decodes it', () => {
  const RUMI = renamed(SAMPLE, 'Rumi');
  const rumi = (bytes = RUMI) => record({ slug: 'rumi', name: 'Rumi', file: 'rumi.buddy', bytes: bytes.length, sha256: sha(bytes) });
  it('a swapped rumi.buddy stops the build before her pictures are made, for the landing page too', async () => {
    const swapped = renamed(SAMPLE, 'Rumi ');
    const s = spy('swap');
    await expect(build('swap', dirOf('art-swap', { 'rumi.buddy': swapped }), { gallery: [rumi()], python: s.python })).rejects.toThrow(/rumi\.buddy isn't the file rumi's record approves/);
    expect(s.ran()).toBe(false);
  });
  it('one bad file among many stops the build before any of them is decoded', async () => {
    const s = spy('many');
    const art = dirOf('art-many', { 'rumi.buddy': RUMI, 'gallery/olive.buddy': Buffer.concat([SAMPLE, Buffer.from(' ')]) });
    await expect(build('many', art, { gallery: [rumi(), record()], python: s.python })).rejects.toThrow(/olive\.buddy isn't the file olive's record approves/);
    expect(s.ran()).toBe(false);
  });
  it('a rumi.buddy no record pins never reaches a page', async () => {
    const s = spy('unpinned');
    const out = path.join(tmp, 'out-unpinned');
    const r = await build('unpinned', dirOf('art-unpinned', { 'rumi.buddy': RUMI }), { gallery: [], python: s.python });
    expect(r.buddy).toBe(false);
    expect(s.ran()).toBe(false);
    expect(read(out, 'index.html')).toContain('data-buddy=""');
  });
  withPictures('the landing page and the gallery show one Rumi, from the one checked file', async () => {
    const out = path.join(tmp, 'out-one-rumi');
    const r = await build('one-rumi', dirOf('art-one-rumi', { 'rumi.buddy': RUMI }), { gallery: [rumi()] });
    expect(r.buddy).toBe(true);
    expect(r.gallery).toEqual(['rumi']);
    expect(fs.existsSync(path.join(out, 'buddy'))).toBe(false);
    const landing = read(out, 'index.html');
    expect(landing).toContain('data-buddy="/gallery/rumi/art/buddy.json"');
    for (const src of landing.match(/src="\/gallery\/[^"]+"/g)) expect(src).toMatch(/^src="\/gallery\/rumi\/art\//);
    expect(read(out, 'gallery/rumi/index.html')).toContain('data-buddy="/gallery/rumi/art/buddy.json"');
    expect(JSON.parse(read(out, 'gallery/rumi/art/buddy.json')).name).toBe('Rumi');
  });
});

describe('the gallery\'s files have a folder of their own', () => {
  it('two parts of the build can never claim one path', () => {
    const claim = claimer();
    claim('gallery/rumi/art/', 'the gallery\'s rumi');
    claim('gallery/rumi/index.html', 'her page');
    expect(() => claim('gallery/rumi/art/buddy.json', 'x')).toThrow(/over gallery\/rumi\/art\/ for the gallery's rumi/);
    expect(() => claim('gallery/rumi/', 'y')).toThrow(/over gallery\/rumi\/art\//);
    expect(() => claim('gallery/rumi/index.html', 'z')).toThrow(/over gallery\/rumi\/index\.html/);
    expect(() => claim('gallery/rumi/c4bf986d/Rumi.buddy', 'the download')).not.toThrow();
  });
});

describe('a download is bound to the bytes its page shows', () => {
  withPictures('lives under its whole SHA-256, so an open page never gets other bytes than it shows', async () => {
    const out = path.join(tmp, 'out-digest');
    await build('digest', dirOf('art-digest', { 'gallery/olive.buddy': SAMPLE }), { gallery: [record()] });
    const href = `/gallery/olive/${sha(SAMPLE)}/Olive.buddy`;
    expect(fs.readFileSync(path.join(out, href)).equals(SAMPLE)).toBe(true);
    expect(fs.existsSync(path.join(out, 'gallery/olive/Olive.buddy'))).toBe(false);
    for (const f of ['gallery/index.html', 'gallery/olive/index.html']) {
      const html = read(out, f);
      expect(html.match(/href="[^"]+\.buddy"/g), f).toEqual([`href="${href}"`]);
    }
    expect(read(out, 'gallery/olive/index.html')).toContain(`<code>${sha(SAMPLE)}</code>`);
  });
});

describe('every picture a browser loads is ours', () => {
  withPictures('her pictures are remade as WebP: none of her file\'s own picture bytes is served', async () => {
    const out = path.join(tmp, 'out-ours');
    await build('ours', dirOf('art-ours', { 'gallery/olive.buddy': SAMPLE }), { gallery: [record()] });
    const dir = path.join(out, 'gallery/olive/art');
    const pictures = fs.readdirSync(dir).filter(f => f !== 'buddy.json');
    expect(pictures.length).toBeGreaterThan(0);
    for (const f of pictures) {
      expect(f).toMatch(/\.webp$/);
      expect(fs.readFileSync(path.join(dir, f)).subarray(8, 12).toString(), f).toBe('WEBP');
    }
    /* not one of her file's pictures, byte for byte */
    const theirs = new Set(), file = JSON.parse(SAMPLE.toString('utf8')).buddy;
    for (const src of [file.base.src, ...Object.values(file.poses).flatMap(p => p.frames.map(x => x.src))]) if (src) theirs.add(sha(Buffer.from(src.split(',')[1], 'base64')));
    for (const f of pictures) expect(theirs.has(sha(fs.readFileSync(path.join(dir, f)))), f).toBe(false);
    /* and her JSON points at them only */
    const json = read(dir, 'buddy.json');
    expect(json).not.toMatch(/data:|\.avif|"anim"/);
    for (const m of json.match(/"src":"[^"]+"/g)) expect(m).toMatch(/^"src":"\/gallery\/olive\/art\/[\w-]+\.webp"$/);
  });
  withPictures('the remaking runs within a memory budget, and says so when a picture is over it', () => {
    /* the least this Python needs for a small picture, then 16 MB more: a 2048 x 2048 picture needs more */
    const dir = fs.mkdtempSync(path.join(tmp, 'mem-'));
    fs.writeFileSync(path.join(dir, 'small.png'), png(64, 64, 6));
    fs.writeFileSync(path.join(dir, 'big.png'), png(2048, 2048, 6));
    const run = (mb, f) => spawnSync(PYTHON, [path.join(import.meta.dirname, '..', 'reencode.py')], {
      input: JSON.stringify({ limits: { cpu: 60, memory: mb * 1024 ** 2, threads: 2, side: 2048, pixels: 2048 * 2048 }, jobs: [{ kind: 'image', in: path.join(dir, f), out: path.join(dir, `${f}.webp`) }] }), encoding: 'utf8'
    });
    let base = 32;
    while (run(base, 'small.png').status !== 0) { base += 8; if (base > 1024) throw new Error('this Python needs over 1 GB for a small picture'); }
    const r = run(base + 16, 'big.png');
    expect(r.stderr.trim().split('\n').pop()).toBe('ran out of its memory budget');
    expect(r.status).toBe(4);
    expect(run(base + 16, 'small.png').status).toBe(0);
  });
  withPictures('and stops on a picture over the side cap before decoding it', () => {
    const dir = fs.mkdtempSync(path.join(tmp, 'wide-'));
    const wide = path.join(dir, 'wide.png');
    fs.writeFileSync(wide, png(4096, 1));
    const work = { limits: { cpu: 30, memory: 1024 ** 3, threads: 2, side: 2048, pixels: 2048 * 2048 }, jobs: [{ kind: 'image', in: wide, out: path.join(dir, 'out.webp') }] };
    let said = '';
    try { execFileSync(PYTHON, [path.join(import.meta.dirname, '..', 'reencode.py')], { input: JSON.stringify(work), stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (e) { said = String(e.stderr); }
    expect(said).toMatch(/4096 x 1, more than 2048 a side/);
    expect(fs.existsSync(path.join(dir, 'out.webp'))).toBe(false);
  });
});

describe('every buddy the site publishes is held to the app\'s caps', () => {
  it('the landing page\'s rumi.buddy goes through the app\'s checks too, even pinned', async () => {
    const bad = Buffer.from(JSON.stringify({ app: 'desktop-buddies', version: 2, buddy: { name: 'Rumi', base: { src: 'data:image/png;base64,ZmFrZQ==', bb: {} }, poses: {} } }));
    const pinned = record({ slug: 'rumi', name: 'Rumi', file: 'rumi.buddy', bytes: bad.length, sha256: sha(bad) });
    await expect(build('bad-rumi', dirOf('art-bad-rumi', { 'rumi.buddy': bad }), { gallery: [pinned] })).rejects.toThrow(/rumi\.buddy fails the buddy checks/);
  });
  const avif = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'two.avif'));
  const animated = { app: 'desktop-buddies', version: 3, buddy: { name: 'T', base: { src: JSON.parse(SAMPLE.toString('utf8')).buddy.base.src }, poses: { wave: { frames: [{ at: 0, bb: {} }, { at: 1, bb: {} }], anim: { src: 'data:image/avif;base64,' + avif.toString('base64'), n: 2 } } } } };
  withAvif('an animated pose plays from an AVIF the build wrote, never from hers', async () => {
    const dir = path.join(tmp, 'u-ok'), rules = await fileRules();
    const r = publishBuddy(JSON.stringify(animated), dir, '/u', rules);
    expect(r.pictures).toBe(2);
    const ours = fs.readFileSync(path.join(dir, path.basename(r.buddy.poses.wave.anim.src)));
    expect(ours.equals(avif)).toBe(false);
    expect(rules.avifHeader(new Uint8Array(ours.buffer, ours.byteOffset, ours.length)).frames).toBe(2);
    expect(r.buddy.poses.wave.frames.map(f => f.at)).toEqual([0, 1]);
  });
  it('walks each pose\'s animation header first, and refuses one that isn\'t an AVIF it can play', async () => {
    const rules = await fileRules(), s = spy('header');
    const wrongCount = structuredClone(animated); wrongCount.buddy.poses.wave.anim.n = 3;
    expect(() => publishBuddy(JSON.stringify(wrongCount), path.join(tmp, 'u-n'), '/u', rules, { python: s.python })).toThrow(/says 3 pictures but holds 2/);
    const notAvif = structuredClone(animated); notAvif.buddy.poses.wave.anim.src = 'data:image/avif;base64,' + Buffer.from('not an avif at all, not at all').toString('base64');
    expect(() => publishBuddy(JSON.stringify(notAvif), path.join(tmp, 'u-bad'), '/u', rules, { python: s.python })).toThrow(/wave/);
    expect(s.ran()).toBe(false);
  });
  it('refuses a picture over the reader\'s size for one image, before writing it', async () => {
    const rules = await fileRules();
    const big = 'data:image/png;base64,' + 'A'.repeat(rules.LIMIT.image);
    const file = { app: 'desktop-buddies', version: 2, buddy: { name: 'T', base: { src: big }, poses: {} } };
    expect(() => publishBuddy(JSON.stringify(file), path.join(tmp, 'u-big'), '/u', rules)).toThrow(/bigger than/);
    expect(fs.existsSync(path.join(tmp, 'u-big'))).toBe(false);
  });
  it('uses the reader\'s own caps, one set for the app, the validator, the build and the stage', async () => {
    const rules = await fileRules();
    expect(rules.CAPS).toMatchObject({ side: 2048, animFrames: 120 });
    expect(rules.LIMIT.image).toBe(8e6);
    const stage = fs.readFileSync(path.join(import.meta.dirname, '..', 'stage', 'stage.ts'), 'utf8');
    expect(stage).toMatch(/import \{[^}]*LIMIT[^}]*\} from '@buddies\/buddy-file'/);
  });
});

describe('the licence list', () => {
  it('takes only its own names, never one every object has', () => {
    for (const licence of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(() => checkRecords([record({ licence })]), licence).toThrow(/licence is one of/);
  });
  it('says what NonCommercial means in the licence\'s own terms, and links its deed', () => {
    expect(LICENCES['cc-by-nc-4.0'].note).toMatch(/commercial advantage/);
    expect(LICENCES['cc-by-nc-4.0'].link).toBe('https://creativecommons.org/licenses/by-nc/4.0/');
  });
});

describe('the pages, read without seeing them', () => {
  withPictures('every control names her, and every window\'s title that heads a section is a heading', async () => {
    const out = path.join(tmp, 'out-names');
    await build('names', dirOf('art-names', { 'gallery/olive.buddy': SAMPLE }), { gallery: [record()] });
    const index = read(out, 'gallery/index.html'), page = read(out, 'gallery/olive/index.html');
    expect(index).toMatch(/>Download<span class="vh"> Olive<\/span><\/a>/);
    expect(index).toMatch(/>Let her out<span class="vh">: Olive<\/span><\/button>/);
    expect(index).toContain('<img class="pose" src="/gallery/olive/art/');
    expect(index).toMatch(/alt="Olive"/);
    expect(index).toContain('<h2>Share your own</h2>');
    expect(page).toContain('<h2>About this file</h2>');
    expect(page).toMatch(/>Let another out<span class="vh">: Olive<\/span><\/button>/);
  });
});

describe('the near-top band is her tallest drawing', () => {
  it('her size times her biggest pose scale', () => {
    expect(tallest({ size: 140, poses: { stand: { scale: 1 }, sit: { scale: 1.8 }, walk: {} } })).toBeCloseTo(252);
    expect(tallest({ size: 120, poses: {} })).toBe(120);
    expect(tallest({ size: 120, poses: { a: { scale: 0.5 } } })).toBe(120);
  });
});

describe('the gallery with its stage', () => {
  withPictures('builds stage.js, with bring, when the gallery has a buddy', async () => {
    const out = path.join(tmp, 'out-stage');
    await buildSite({ out, art: dirOf('art-stage', { 'gallery/olive.buddy': SAMPLE }), version: '1.0.1', ga: '', gallery: [record()] });
    expect(read(out, 'gallery/index.html')).toContain('<script defer src="/stage.js"></script>');
    const stage = read(out, 'stage.js');
    expect(stage).toContain('BuddyStage');
    expect(stage).toContain('bring');
  });
});

describe('controls the page can\'t run stay hidden', () => {
  /* With reduced motion the stage never starts, so its buttons keep `hidden`: no display a class gives
     them may show them. */
  it('[hidden] wins over every display the site\'s CSS gives', () => {
    const css = fs.readFileSync(path.join(import.meta.dirname, '..', 'pages', 'base.css'), 'utf8');
    expect(css).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
  });
  it('the try buttons start hidden, and only the stage shows them', () => {
    /* the stage starts nothing under reduced motion, and the page shows them only once it has started */
    expect(fs.readFileSync(path.join(import.meta.dirname, '..', 'stage', 'stage.ts'), 'utf8')).toMatch(/prefers-reduced-motion: reduce\)'\)\.matches\) return null/);
    expect(fs.readFileSync(path.join(import.meta.dirname, '..', 'pages', 'gallery.js'), 'utf8')).toMatch(/\.then\(function \(s\) \{\s*if \(!s\) return;[\s\S]*b\.hidden = false/);
    const html = cardOf(record());
    expect(html).toMatch(/<button class="btn sm" type="button" data-call="[^"]+" hidden>/);
  });
});

/* a PNG of w x h pixels, grey (type 0) or clear RGBA (6), made here so the test needs no picture library */
function png(w, h, type = 0) {
  const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const t = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(t)); return Buffer.concat([len, t, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = type;
  const rows = Buffer.alloc(((type === 6 ? 4 : 1) * w + 1) * h);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
