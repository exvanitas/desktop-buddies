/* Format 4: `blink`, which of a pose's frames have her eyes shut. What reads, what's refused, what's
   written (version 4 only when a pose has a blink), and that it goes through every writer and back. */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { LIMIT, VERSION, pack, read, readManifest, unpack, versionOf, write } from '../src/index';

type Loose = any; // eslint-disable-line
const RAMP = readFileSync(new URL('../../test-support/fixtures/ramp.avif', import.meta.url));
const ANIM = 'data:image/avif;base64,' + RAMP.toString('base64');
const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=';
const box = (y1 = 1) => ({ x0: 0, y0: 0, x1: 1, y1 });
const pics = (n: number) => Array.from({ length: n }, () => ({ src: IMG, bb: box() }));
/* Watch cursor as pictures, eyes shut in frames 3 and 4; Walk as an animation, shut in frame 2 */
const filed = (): Loose => ({
  character: 'c4', name: 'Blinky', size: 150, base: { src: IMG, bb: box() },
  poses: {
    stand: { frames: [{ src: IMG, bb: box() }] },
    watch_cursor: { frames: pics(6), fps: 10, blink: [3, 4] },
    walk: { frames: [{ at: 0, bb: box() }, { at: 7, bb: box() }, { at: 3, bb: box(.9) }], fps: 8, anim: { src: ANIM, n: 8 }, blink: [2] }
  }
});
const file = (buddy: unknown, version = 4) => JSON.stringify({ app: 'desktop-buddies', version, buddy });
const rejects = (mutate: (b: Loose) => void, what: string | RegExp, version = 4) => {
  const b = filed(); mutate(b);
  assert.throws(() => read(file(b, version)), (e: Error) => { assert.match(e.message, typeof what === 'string' ? new RegExp(what) : what); return true; });
};

test('a version 4 file reads: each pose keeps its blink, frames by index, in the order shown', () => {
  assert.strictEqual(VERSION, 4);
  const b = read(file(filed()));
  assert.deepStrictEqual(b.poses.watch_cursor!.blink, [3, 4]);
  assert.deepStrictEqual(b.poses.walk!.blink, [2]);
  assert.strictEqual(b.poses.stand!.blink, undefined);
  const back = filed(); back.poses.watch_cursor.blink = [4, 3];
  assert.deepStrictEqual(read(file(back)).poses.watch_cursor!.blink, [4, 3]);
});

test('it writes back as the same file, and settles at once', () => {
  const text = file(filed()), once = write(read(text));
  assert.deepStrictEqual(JSON.parse(once), JSON.parse(text));
  assert.strictEqual(write(read(once)), once);
});

test('a buddy is written in the oldest version that holds her: 4 only with a blink', () => {
  const b = read(file(filed()));
  assert.strictEqual(versionOf(b), 4);
  delete b.poses.walk!.blink;
  assert.strictEqual(versionOf(b), 4);
  delete b.poses.watch_cursor!.blink;
  assert.strictEqual(versionOf(b), 3);
  assert.strictEqual(JSON.parse(write(b)).version, 3);
  delete b.poses.walk;
  assert.strictEqual(JSON.parse(write(b)).version, 2);
  /* a blink on a buddy with no animation still needs 4 */
  const plain = filed(); delete plain.poses.walk;
  assert.strictEqual(JSON.parse(write(read(file(plain)))).version, 4);
  /* a version 4 file with no blink reads, and goes back as the oldest that holds her */
  const none = filed(); delete none.poses.watch_cursor.blink; delete none.poses.walk.blink;
  assert.strictEqual(JSON.parse(write(read(file(none)))).version, 3);
});

test('a blink on any pose makes her version 4: here only on an animated Walk', () => {
  const b = filed(); delete b.poses.watch_cursor.blink;
  const text = write(read(file(b)));
  assert.strictEqual(JSON.parse(text).version, 4);
  assert.deepStrictEqual(read(text).poses.walk!.blink, [2]);
  assert.strictEqual(read(text).poses.watch_cursor!.blink, undefined);
});

test('the order shown is kept through every writer: [4, 3] stays [4, 3]', () => {
  const b = filed(); b.poses.watch_cursor.blink = [4, 3];
  const text = write(read(file(b)));
  assert.deepStrictEqual(JSON.parse(text).buddy.poses.watch_cursor.blink, [4, 3]);
  assert.deepStrictEqual(read(text).poses.watch_cursor!.blink, [4, 3]);
  const u = unpack(read(text));
  assert.deepStrictEqual(JSON.parse(u.manifest).buddy.poses.watch_cursor.blink, [4, 3]);
  assert.deepStrictEqual(pack(u.manifest, n => u.images.find(i => i.name === n)?.bytes).poses.watch_cursor!.blink, [4, 3]);
});

test('a blink in a version 1, 2 or 3 file is refused, as 1.0.1 refuses it', () => {
  rejects(b => { delete b.poses.walk; }, 'unknown field in watch_cursor: blink', 3);
  rejects(b => { delete b.poses.walk; }, 'unknown field in watch_cursor: blink', 2);
  rejects(b => { delete b.poses.walk; }, 'unknown field in watch_cursor: blink', 1);
});

test('blink: 1 to 4 frames the pose has, whole numbers, each once', () => {
  assert.strictEqual(LIMIT.blink, 4);
  rejects(b => { b.poses.watch_cursor.blink = []; }, 'watch_cursor blink names no frames or too many');
  rejects(b => { b.poses.watch_cursor.blink = [0, 1, 2, 3, 4]; }, 'names no frames or too many');
  rejects(b => { b.poses.watch_cursor.blink = [6]; }, 'watch_cursor blink names a frame the pose has not got');
  rejects(b => { b.poses.watch_cursor.blink = [-1]; }, 'names a frame the pose has not got');
  rejects(b => { b.poses.watch_cursor.blink = [1.5]; }, 'names a frame the pose has not got');
  rejects(b => { b.poses.watch_cursor.blink = ['3']; }, 'names a frame the pose has not got');
  rejects(b => { b.poses.watch_cursor.blink = [null]; }, 'names a frame the pose has not got');
  rejects(b => { b.poses.watch_cursor.blink = [3, 3]; }, 'watch_cursor blink names a frame twice');
  rejects(b => { b.poses.watch_cursor.blink = 3; }, 'names no frames or too many');
  rejects(b => { b.poses.watch_cursor.blink = { 0: 3 }; }, 'names no frames or too many');
  rejects(b => { b.poses.watch_cursor.blink = null; }, 'names no frames or too many');
  /* in an animated pose it counts frames, not the AVIF's pictures: Walk has 3 frames of 8 pictures */
  rejects(b => { b.poses.walk.blink = [3]; }, 'walk blink names a frame the pose has not got');
  rejects(b => { b.poses.stand.frames = []; b.poses.stand.blink = [0]; }, 'stand blink names a frame the pose has not got');
  const four = filed(); four.poses.watch_cursor.blink = [0, 5, 2, 1];
  assert.deepStrictEqual(read(file(four)).poses.watch_cursor!.blink, [0, 5, 2, 1]);
});

test('unpacked to the library and packed again, the blink comes back', () => {
  const b = read(file(filed())), u = unpack(b);
  assert.strictEqual(JSON.parse(u.manifest).version, 4);
  assert.deepStrictEqual(readManifest(u.manifest).poses.watch_cursor!.blink, [3, 4]);
  const again = pack(u.manifest, n => u.images.find(i => i.name === n)?.bytes);
  assert.deepStrictEqual(again, b);
  assert.strictEqual(write(again), write(b));
  /* a manifest of an older version can't carry one */
  const m = JSON.parse(u.manifest); m.version = 3;
  assert.throws(() => readManifest(JSON.stringify(m)), /unknown field in watch_cursor: blink/);
});
