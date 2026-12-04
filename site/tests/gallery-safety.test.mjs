/* What reaches the site from the art folder, and what a page lets a reader do: files read only from
   inside --art, the gallery's files in a folder of their own, every published buddy held to the app's
   caps, the licence list, and names and headings a screen reader can use. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildSite, claimer, fileRules, unpackBuddy } from '../build.mjs';
import { checkRecords, LICENCES } from '../gallery.mjs';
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
    await expect(build('link-rumi', art, { gallery: [] })).rejects.toThrow(/link/);
  });
});

describe('the gallery\'s files have a folder of their own', () => {
  it('a gallery buddy named rumi never writes over the landing page\'s Rumi', async () => {
    const other = renamed(SAMPLE, 'Rumi');
    const art = dirOf('art-two-rumis', { 'rumi.buddy': SAMPLE, 'gallery/rumi.buddy': other });
    const out = path.join(tmp, 'out-two-rumis');
    const r = await build('two-rumis', art, { gallery: [record({ slug: 'rumi', name: 'Rumi', file: 'gallery/rumi.buddy', bytes: other.length, sha256: sha(other) })] });
    expect(r.buddy).toBe(true);
    expect(r.gallery).toEqual(['rumi']);
    /* the landing's stage still loads the landing's file, and the gallery's is under /gallery/rumi/ */
    expect(JSON.parse(read(out, 'buddy/rumi/buddy.json')).name).toBe('Olive');
    expect(JSON.parse(read(out, 'gallery/rumi/art/buddy.json')).name).toBe('Rumi');
    expect(read(out, 'gallery/rumi/index.html')).toContain('data-buddy="/gallery/rumi/art/buddy.json"');
    expect(read(out, 'index.html')).toContain('data-buddy="/buddy/rumi/buddy.json"');
  });
  it('two parts of the build can never claim one path', () => {
    const claim = claimer();
    claim('buddy/rumi/', 'the landing\'s Rumi');
    claim('gallery/rumi/art/', 'the gallery\'s rumi');
    claim('gallery/rumi/index.html', 'her page');
    expect(() => claim('buddy/rumi/buddy.json', 'x')).toThrow(/over buddy\/rumi\/ for the landing's Rumi/);
    expect(() => claim('gallery/rumi/', 'y')).toThrow(/over gallery\/rumi\/art\//);
    expect(() => claim('gallery/rumi/index.html', 'z')).toThrow(/over gallery\/rumi\/index\.html/);
    expect(() => claim('gallery/rumi/Rumi.buddy', 'the download')).not.toThrow();
  });
});

describe('every buddy the site publishes is held to the app\'s caps', () => {
  it('the landing page\'s rumi.buddy goes through the app\'s checks too', async () => {
    const bad = Buffer.from(JSON.stringify({ app: 'desktop-buddies', version: 2, buddy: { name: 'Rumi', base: { src: 'data:image/png;base64,ZmFrZQ==', bb: {} }, poses: {} } }));
    await expect(build('bad-rumi', dirOf('art-bad-rumi', { 'rumi.buddy': bad }), { gallery: [] })).rejects.toThrow(/rumi\.buddy fails the buddy checks/);
  });
  it('unpacking walks each pose\'s animation header, and refuses one that isn\'t an AVIF it can play', async () => {
    const rules = await fileRules();
    const png = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'two.avif'));
    const ok = { app: 'desktop-buddies', version: 3, buddy: { name: 'T', base: { src: 'data:image/png;base64,' + Buffer.from('x').toString('base64') }, poses: { wave: { frames: [{ at: 0, bb: {} }, { at: 1, bb: {} }], anim: { src: 'data:image/avif;base64,' + png.toString('base64'), n: 2 } } } } };
    expect(unpackBuddy(JSON.stringify(ok), path.join(tmp, 'u-ok'), '/u', rules).pictures).toBe(2);
    const wrongCount = structuredClone(ok); wrongCount.buddy.poses.wave.anim.n = 3;
    expect(() => unpackBuddy(JSON.stringify(wrongCount), path.join(tmp, 'u-n'), '/u', rules)).toThrow(/says 3 pictures but holds 2/);
    const notAvif = structuredClone(ok); notAvif.buddy.poses.wave.anim.src = 'data:image/avif;base64,' + Buffer.from('not an avif at all, not at all').toString('base64');
    expect(() => unpackBuddy(JSON.stringify(notAvif), path.join(tmp, 'u-bad'), '/u', rules)).toThrow(/wave/);
  });
  it('refuses a picture over the reader\'s size for one image, before writing it', async () => {
    const rules = await fileRules();
    const big = 'data:image/png;base64,' + 'A'.repeat(rules.LIMIT.image);
    const file = { app: 'desktop-buddies', version: 2, buddy: { name: 'T', base: { src: big }, poses: {} } };
    expect(() => unpackBuddy(JSON.stringify(file), path.join(tmp, 'u-big'), '/u', rules)).toThrow(/bigger than/);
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
  it('every control names her, and every window\'s title that heads a section is a heading', async () => {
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
  it('builds stage.js, with bring, when the gallery has a buddy', async () => {
    const out = path.join(tmp, 'out-stage');
    await buildSite({ out, art: dirOf('art-stage', { 'gallery/olive.buddy': SAMPLE }), version: '1.0.1', ga: '', gallery: [record()] });
    expect(read(out, 'gallery/index.html')).toContain('<script defer src="/stage.js"></script>');
    const stage = read(out, 'stage.js');
    expect(stage).toContain('BuddyStage');
    expect(stage).toContain('bring');
  }, 60000);
});
