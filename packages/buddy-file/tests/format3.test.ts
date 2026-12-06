/* Format 3: a pose's pictures as one animated AVIF. What reads, what's refused at each edge, what's
   written (always the oldest version that holds her), and that a format 2 buddy is written byte for
   byte as before. */
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { LIMIT, VERSION, located, pack, read, readManifest, unpack, versionOf, write, type Buddy } from '../src/index';
import { avif } from './avif-make';
import { chunk, png as walkablePng } from '../../validate-buddy/tests/make';
import { CAPS } from '../src/index';

type Loose = any; // eslint-disable-line
const fixture = (name: string) => new URL(`../../test-support/fixtures/${name}`, import.meta.url);
const RAMP = readFileSync(fixture('ramp.avif'));
const ANIM = 'data:image/avif;base64,' + RAMP.toString('base64');
/* a real 1 x 1 PNG: a format 3 buddy's pictures are walked too */
const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=';
const box = (y1 = 1) => ({ x0: 0, y0: 0, x1: 1, y1 });
/* a buddy as a version 3 file holds her: Walk as an animation of 8 pictures, Stand as pictures */
const filed = (): Loose => ({
  character: 'c3', name: 'Ramp', size: 120, base: { src: IMG, bb: box() },
  poses: {
    stand: { frames: [{ src: IMG, bb: box() }] },
    walk: { frames: [{ at: 0, bb: box() }, { at: 0, bb: box(.9) }, { at: 7, bb: box() }, { at: 3, bb: box() }], fps: 8, scale: 1.2, anim: { src: ANIM, n: 8 } }
  }
});
const file = (buddy: unknown, version = 3) => JSON.stringify({ app: 'desktop-buddies', version, buddy });
const rejects = (mutate: (b: Loose) => void, what?: string | RegExp, version = 3) => {
  const b = filed(); mutate(b);
  assert.throws(() => read(file(b, version)), (e: Error) => { if (what) assert.match(e.message, typeof what === 'string' ? new RegExp(what) : what); return true; });
};

test('a version 3 file reads: the pose holds its AVIF once, and each frame only which picture', () => {
  const b = read(file(filed()));
  assert.ok(VERSION >= 3);
  assert.deepStrictEqual(b.poses.walk!.anim, { src: ANIM, n: 8 });
  assert.deepStrictEqual(b.poses.walk!.frames.map(f => [f.src, f.at, f.bb.y1]), [['', 0, 1], ['', 0, .9], ['', 7, 1], ['', 3, 1]]);
  assert.deepStrictEqual(b.poses.stand!.frames, [{ src: IMG, bb: box() }]);
});

test('it writes back as the same file, AVIF bytes unchanged, and settles at once', () => {
  const text = file(filed()), once = write(read(text));
  assert.deepStrictEqual(JSON.parse(once), JSON.parse(text));
  assert.strictEqual(write(read(once)), once);
});

test('a buddy is written in the oldest version that holds her', () => {
  const b = read(file(filed()));
  assert.strictEqual(versionOf(b), 3);
  delete b.poses.walk;
  assert.strictEqual(versionOf(b), 2);
  assert.strictEqual(JSON.parse(write(b)).version, 2);
  /* a version 3 file with no animation reads, and goes back as 2 */
  const plain = filed(); delete plain.poses.walk;
  assert.strictEqual(JSON.parse(write(read(file(plain)))).version, 2);
});

test('an animation in a version 1 or 2 file is refused, as 1.0.0 refuses it', () => {
  rejects(() => {}, 'unknown field in walk: anim', 2);
  rejects(() => {}, 'unknown field in walk: anim', 1);
});

test('newer versions say so; anything else is an unknown version', () => {
  for (const v of [VERSION + 1, 9, 1000]) assert.throws(() => read(file(filed(), v)), /^Error: newer version$/);
  for (const v of [0, -1, 2.5, 3.0000001, '3', null, Number.MAX_VALUE]) assert.throws(() => read(JSON.stringify({ app: 'desktop-buddies', version: v, buddy: filed() })), /^Error: unknown version$/);
});

test('at: from 0 to n - 1, whole numbers only', () => {
  rejects(b => { b.poses.walk.frames[0].at = 8; }, 'walk frame 1 is out of range');
  rejects(b => { b.poses.walk.frames[0].at = -1; }, 'out of range');
  rejects(b => { b.poses.walk.frames[0].at = 1.5; }, 'out of range');
  rejects(b => { b.poses.walk.frames[0].at = '1'; }, 'out of range');
  rejects(b => { delete b.poses.walk.frames[0].at; }, 'walk frame 1 is not an image');
  const b = filed(); b.poses.walk.frames[0].at = 7;
  assert.strictEqual(read(file(b)).poses.walk!.frames[0]!.at, 7);
});

test('n: 1 to 120, whole numbers only, and what the AVIF holds', () => {
  for (const n of [0, LIMIT.frames + 1, 2.5, '8']) rejects(b => { b.poses.walk.anim.n = n; }, 'walk animation is out of range');
  /* the field's own range, the AVIF's count aside (the validator's way) */
  const b = filed(); b.poses.walk.anim.n = LIMIT.frames;
  assert.strictEqual(read(file(b), { walk: false }).poses.walk!.anim!.n, 120);
  const one = filed(); one.poses.walk.anim.n = 1; one.poses.walk.frames = [{ at: 0, bb: box() }];
  assert.strictEqual(read(file(one), { walk: false }).poses.walk!.anim!.n, 1);
  /* read walks the AVIF: n must be its 8, so no frame can point past what's there */
  rejects(x => { x.poses.walk.anim.n = 9; x.poses.walk.frames[0].at = 8; }, 'walk animation is not an animated AVIF this app can play: it says 9 pictures but holds 8');
  rejects(x => { x.poses.walk.anim.n = 7; x.poses.walk.frames = [{ at: 0, bb: box() }]; }, 'it says 7 pictures but holds 8');
});

test('frames of an animated pose: at most 120, at least one of the AVIF, each {at, bb} or {src, bb}', () => {
  const b = filed(); b.poses.walk.frames = Array(LIMIT.frames).fill({ at: 1, bb: box() });
  assert.strictEqual(read(file(b)).poses.walk!.frames.length, 120);
  rejects(x => { x.poses.walk.frames = Array(LIMIT.frames + 1).fill({ at: 1, bb: box() }); }, 'too many frames');
  rejects(x => { x.poses.walk.frames = []; }, 'an animation no frame uses');
  rejects(x => { x.poses.walk.frames = [{ src: IMG, bb: box() }]; }, 'an animation no frame uses');
  rejects(x => { x.poses.walk.frames[1].src = ANIM; }, 'unknown field in walk frame 2: src');
  rejects(x => { x.poses.walk.frames[1] = { src: ANIM, bb: box() }; }, 'walk frame 2 is not an image');
  /* a picture of its own beside the AVIF's: the Maker's way to add or replace one */
  const mixed = filed(); mixed.poses.walk.frames[1] = { src: IMG, bb: box() };
  const m = read(file(mixed));
  assert.deepStrictEqual(m.poses.walk!.frames[1], { src: IMG, bb: box() });
  assert.deepStrictEqual(JSON.parse(write(m)).buddy.poses.walk.frames[1], { src: IMG, bb: box() });
  rejects(x => { x.poses.walk.frames[1].bb = { x0: 1, y0: 0, x1: 0, y1: 1 }; }, 'inside out');
  rejects(x => { x.poses.walk.anim.extra = 1; }, 'unknown field in walk animation: extra');
  rejects(x => { x.poses.walk.anim = 'x'; }, 'walk animation must be an object');
});

test('the animation is an AVIF data URL, and pictures never are', () => {
  rejects(b => { b.poses.walk.anim.src = IMG; }, 'walk animation is not an animated AVIF');
  rejects(b => { b.poses.walk.anim.src = 'https://example.com/a.avif'; }, 'not an animated AVIF');
  rejects(b => { b.poses.walk.anim.src = 'data:image/avif;base64,AA$='; }, 'not an animated AVIF');
  /* base64 atob refuses: one letter over a group, or padding short of a whole group */
  for (const body of ['AAAAA', 'AAAAAA=', 'AA=', 'AAAAAAA==']) {
    assert.throws(() => atob(body));
    rejects(b => { b.poses.walk.anim.src = 'data:image/avif;base64,' + body; }, 'not an animated AVIF');
  }
  /* read takes exactly what atob takes, for every length and padding the pattern allows */
  for (let n = 1; n <= 12; n++) for (let p = 0; p <= 2; p++) {
    const body = 'A'.repeat(n) + '='.repeat(p), b = filed();
    b.poses.walk.anim.src = 'data:image/avif;base64,' + body;
    let atobs = true; try { atob(body); } catch { atobs = false; }
    let reads = true; try { read(file(b), { walk: false }); } catch (e) { reads = !/not an animated AVIF/.test((e as Error).message); }
    assert.strictEqual(reads, atobs, body);
  }
  rejects(b => { b.poses.stand.frames[0].src = ANIM; }, 'stand frame 1 is not an image');
  rejects(b => { b.base.src = ANIM; }, 'main image is not an image');
});

test('the animation is held to the image cap: at the cap passes, one over is refused', () => {
  const head = 'data:image/avif;base64,', at = (n: number) => head + 'A'.repeat(n - head.length);
  const b = filed(); b.poses.walk.anim.src = at(LIMIT.image - (LIMIT.image - head.length) % 4);
  assert.ok(read(file(b), { walk: false }));
  rejects(x => { x.poses.walk.anim.src = at(LIMIT.image + 4 - (LIMIT.image + 4 - head.length) % 4); }, 'not an animated AVIF');
});

test('write never writes a page\'s preview of an AVIF picture, and refuses an `at` the AVIF doesn\'t have', () => {
  const b = read(file(filed()));
  b.poses.walk!.frames[0]!.src = 'data:image/webp;base64,UklGRgAAAABXRUJQ';
  assert.deepStrictEqual(JSON.parse(write(b)).buddy.poses.walk.frames[0], { at: 0, bb: box() });
  const c = read(file(filed()));
  c.poses.walk!.frames[0]!.at = 8;
  assert.throws(() => write(c), /walk frame 1 is not part of its animation/);
});

test('a mixed pose on disk: its AVIF and its own pictures each a file, and back again', () => {
  const b = filed(); b.poses.walk.frames.push({ src: IMG, bb: box(.5) });
  const r = read(file(b)), u = unpack(r);
  assert.deepStrictEqual(u.images.map(i => i.name), ['base.png', 'walk-anim.avif']);
  const m = JSON.parse(u.manifest);
  assert.deepStrictEqual(m.buddy.poses.walk.frames[4], { src: 'base.png', bb: box(.5) });
  assert.deepStrictEqual(pack(u.manifest, n => u.images.find(i => i.name === n)?.bytes), r);
});

test('on disk: the AVIF is one file, its bytes as they were, and back again', () => {
  const b = read(file(filed())), u = unpack(b);
  const names = u.images.map(i => i.name);
  /* Stand's one picture is the main image's, so one file */
  assert.deepStrictEqual(names, ['base.png', 'walk-anim.avif']);
  const m = JSON.parse(u.manifest);
  assert.strictEqual(m.version, 3);
  assert.deepStrictEqual(m.buddy.poses.walk.anim, { src: 'walk-anim.avif', n: 8 });
  assert.deepStrictEqual(m.buddy.poses.walk.frames[2], { at: 7, bb: box() });
  assert.deepStrictEqual(Buffer.from(u.images.find(i => i.name === 'walk-anim.avif')!.bytes), RAMP);
  const back = pack(u.manifest, n => u.images.find(i => i.name === n)?.bytes);
  assert.deepStrictEqual(back, b);
  assert.deepStrictEqual(JSON.parse(write(back)), JSON.parse(file(filed())));
  const at = located(readManifest(u.manifest), n => 'library/c3/' + n);
  assert.ok(at.poses.walk!.frames.every(f => f.src === ''));
  assert.strictEqual(at.poses.walk!.anim!.src, 'library/c3/walk-anim.avif');
});

test('read and unpack refuse an animation that fails the header walk, saying why', () => {
  for (const [bytes, why] of [
    [avif({ width: 4096, height: 8, frames: 2 }), /too wide|more than 2048/],
    [avif({ width: 8, height: 8, frames: 2, brand: 'avif' }), /not an animated AVIF/],
    [avif({ width: 8, height: 8, frames: 2, seq: [9000, 9000] }), /pictures are 9000 x 9000/],
    [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), /not an animated AVIF/]
  ] as const) {
    const b = filed(); b.poses.walk.anim.src = 'data:image/avif;base64,' + Buffer.from(bytes).toString('base64');
    assert.throws(() => read(file(b)), (e: Error) => /^walk animation is not an animated AVIF this app can play: /.test(e.message) && why.test(e.message));
    assert.throws(() => unpack(read(file(b), { walk: false })), (e: Error) => /^walk-anim is not an animated AVIF this app can play: /.test(e.message) && why.test(e.message));
  }
  /* n must be what the AVIF holds */
  const wrong = filed(); wrong.poses.walk.anim.n = 7; wrong.poses.walk.frames = [{ at: 0, bb: box() }];
  assert.throws(() => read(file(wrong)), /walk animation .* says 7 pictures but holds 8/);
  assert.throws(() => unpack(read(file(wrong), { walk: false })), /walk-anim .* says 7 pictures but holds 8/);
  /* the same walk passes our own */
  const ok = filed(); ok.poses.walk.anim.src = 'data:image/avif;base64,' + Buffer.from(avif({ width: 8, height: 8, frames: 8, alpha: true })).toString('base64');
  assert.ok(unpack(read(file(ok))));
});

test('a manifest follows the same rules: no animation before version 3, and only .avif names for one', () => {
  const u = unpack(read(file(filed()))), m = JSON.parse(u.manifest);
  assert.ok(readManifest(u.manifest));
  assert.throws(() => readManifest(JSON.stringify({ ...m, version: 2 })), /unknown field in walk: anim/);
  m.buddy.poses.walk.anim.src = 'walk-anim.png';
  assert.throws(() => readManifest(JSON.stringify(m)), /walk animation is not an animated AVIF file/);
  m.buddy.poses.walk.anim.src = '../walk.avif';
  assert.throws(() => readManifest(JSON.stringify(m)), /not an animated AVIF file/);
  m.buddy.poses.walk.anim.src = 'walk-anim.avif'; m.buddy.poses.stand.frames[0].src = 'x.avif';
  assert.throws(() => readManifest(JSON.stringify(m)), /stand frame 1 is not an image file/);
});

/* Pinned from f3a40d7's buddy-file (1.0.0's format 2 writer): the same buddy writes the same bytes. */
const BEFORE: Record<string, { write: string; manifest: string; images: string }> = {
  'sample.json': { write: 'e3c8ad3c4ee61039', manifest: '200832ab14ad348a', images: 'd809250df889f8dd' },
  'taskbar-check.buddy': { write: '59b0ab1493935e45', manifest: 'b767f79e26cb2bab', images: '4d2acb0ed7b2ebe3' }
};
const h = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex').slice(0, 16);
test('a format 2 buddy is written byte for byte as before: the file, the manifest, and every image', () => {
  for (const [name, path] of [['sample.json', fixture('sample.json')], ['taskbar-check.buddy', new URL('../../../apps/desktop/shell-check/taskbar-check.buddy', import.meta.url)]] as const) {
    const b: Buddy = read(readFileSync(path, 'utf8')), u = unpack(b);
    assert.strictEqual(versionOf(b), 2);
    assert.deepStrictEqual({ write: h(write(b)), manifest: h(u.manifest), images: h(u.images.map(i => i.name + ':' + h(i.bytes)).join(',')) }, BEFORE[name], name);
  }
});

test('Olive with her poses in AVIF, made by tools/avif, reads, round trips, and packs', () => {
  const text = readFileSync(fixture('olive-avif.json'), 'utf8'), b = read(text);
  const animated = Object.entries(b.poses).filter(([, p]) => p.anim).map(([k]) => k);
  assert.ok(animated.length >= 10 && animated.includes('stand'), animated.join());
  assert.ok(Object.values(b.poses).some(p => !p.anim), 'some poses stay pictures');
  const u = unpack(b);
  assert.deepStrictEqual(pack(u.manifest, n => u.images.find(i => i.name === n)?.bytes), b);
  assert.strictEqual(write(b), write(read(write(b))));
});

test('in memory a pose holds its AVIF once: 120 frames of the largest allowed AVIF stay one copy, through unpack too', () => {
  const head = 'data:image/avif;base64,', big = head + Buffer.from(avif({ width: 64, height: 48, frames: 8 })).toString('base64') + '';
  const b = filed(); b.poses.walk.anim.src = big; b.poses.walk.frames = Array.from({ length: LIMIT.frames }, (_, i) => ({ at: i % 8, bb: box() }));
  const r = read(file(b));
  assert.ok(JSON.stringify(r).length < big.length + 20000, 'one copy of the AVIF, not one per frame');
  assert.ok(r.poses.walk!.frames.every(f => f.src === ''));
  const u = unpack(r);
  assert.ok(u.manifest.length < 20000);
});

test('a newer file says so even with fields this app has never seen', () => {
  assert.throws(() => read(JSON.stringify({ app: 'desktop-buddies', version: VERSION + 1, buddy: filed(), metadata: { by: 'a newer app' } })), /^Error: newer version$/);
  assert.throws(() => read(JSON.stringify({ app: 'other', version: VERSION + 1, metadata: 1 })), /^Error: not a buddy file$/);
  assert.throws(() => read(JSON.stringify({ app: 'desktop-buddies', version: 3, buddy: filed(), metadata: 1 })), /unknown field in file: metadata/);
});

test('the same AVIF in two poses: every pose must say the count it holds', () => {
  const b = filed(); b.poses.sit = { frames: [{ at: 6, bb: box() }], anim: { src: ANIM, n: 7 } };
  assert.throws(() => read(file(b)), /sit animation is not an animated AVIF this app can play: it says 7 pictures but holds 8/);
  assert.throws(() => unpack(read(file(b), { walk: false })), /sit-anim is not an animated AVIF this app can play: it says 7 pictures but holds 8/);
  b.poses.sit.anim.n = 8;
  assert.strictEqual(unpack(read(file(b))).images.filter(i => i.name.endsWith('.avif')).length, 1, 'one file for both');
});

test('a buddy with an AVIF is held to the per-buddy pixel cap, stills and AVIF together: under it in, one picture over out', () => {
  assert.strictEqual(CAPS.file, LIMIT.file);
  /* distinct 2048 x 2048 PNGs, a few hundred bytes each, whose headers say their size */
  const still = (i: number) => ({ src: 'data:image/png;base64,' + Buffer.from(walkablePng(2048, 2048, { extra: [chunk('tEXt', [...Buffer.from('n\0' + i)])] })).toString('base64'), bb: box() });
  const withStills = (count: number) => {
    const b = filed(), all = Array.from({ length: count }, (_, i) => still(i));
    b.poses.stand = { frames: all.slice(0, 120) };
    if (count > 120) b.poses.sit = { frames: all.slice(120) };
    return read(file(b));
  };
  /* 127 stills, the AVIF's 64 x 48 x 8 and the 1 px main image: under 2048 x 2048 x 128 */
  assert.ok(unpack(withStills(127)));
  assert.throws(() => unpack(withStills(128)), /^Error: too many pixels$/);
  /* a format 2 buddy is as before: its stills aren't walked or summed */
  const two = withStills(128); delete two.poses.walk;
  assert.ok(unpack(two));
  /* and a still that doesn't walk keeps a format 3 buddy out */
  const bad = withStills(1); bad.poses.stand!.frames[0]!.src = 'data:image/png;base64,iVBORw0KGgo=';
  assert.throws(() => unpack(bad), /stand-0 is not a picture this app can read/);
});
