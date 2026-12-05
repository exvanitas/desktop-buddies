/* Format 3 files: animated AVIF poses are walked like every other image, counted as width x height x
   pictures, held to their own caps, and must be written in the oldest version that holds them. */
import assert from 'node:assert';
import fs from 'node:fs';
import { test } from 'vitest';
import { CAPS, validate, type Code, type Report } from '../src/index';
import { avif } from '../../buddy-file/tests/avif-make';
import * as m from './make';
import { REAL } from './real-images';

const fixture = (name: string) => new URL(`../../test-support/fixtures/${name}`, import.meta.url);
const RAMP = fs.readFileSync(fixture('ramp.avif'));
const PNG = m.url('png', REAL.png), BOX = { x0: 0, y0: 0, x1: 1, y1: 1 };
const codes = (r: Report) => r.problems.map(p => p.code);
const fails = (r: Report, code: Code, where?: string) => {
  assert.strictEqual(r.ok, false, 'expected problems');
  assert.ok(codes(r).includes(code), `expected ${code}, got ${JSON.stringify(r.problems)}`);
  if (where) assert.ok(r.problems.some(p => p.code === code && p.where === where), JSON.stringify(r.problems));
  assert.ok(!codes(r).includes('internal'), JSON.stringify(r.problems));
};
/* a version 3 file: the main image, and each AVIF as a pose of n pictures */
function file(anims: [Uint8Array, number][], version = 3, extra: Record<string, unknown> = {}) {
  const keys = ['walk', 'run', 'sit', 'stand'], poses: Record<string, unknown> = {};
  anims.forEach(([bytes, n], i) => { poses[keys[i]!] = { frames: [{ at: 0, bb: BOX }], anim: { src: m.url('avif', bytes), n } }; });
  return new TextEncoder().encode(JSON.stringify({ app: 'desktop-buddies', version, buddy: { character: 'c3', base: { src: PNG, bb: BOX }, poses, ...extra } }));
}

test('our test animation is clean, and counts as 64 x 48 x 8', () => {
  const r = validate(file([[RAMP, 8]]));
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.images, 2);
  assert.strictEqual(r.pixels, 64 * 48 * 8 + 3 * 2);
});

test('Olive with AVIF poses, from tools/avif, is clean', () => {
  const r = validate(fs.readFileSync(fixture('olive-avif.json')));
  assert.deepStrictEqual(r.problems, []);
});

test('n must be what the AVIF holds', () => fails(validate(file([[RAMP, 7]])), 'malformed', 'walk animation'));

test('the AVIF caps: sides, pictures and pixels, each at its edge', () => {
  assert.deepStrictEqual(validate(file([[avif({ width: 2048, height: 8, frames: 2 }), 2]])).problems, []);
  fails(validate(file([[avif({ width: 2049, height: 8, frames: 2 }), 2]])), 'too-wide', 'walk animation');
  assert.deepStrictEqual(validate(file([[avif({ width: 4, height: 4, frames: 120 }), 120]])).problems, []);
  fails(validate(file([[avif({ width: 4, height: 4, frames: 121 }), 120]])), 'too-many-frames');
  assert.deepStrictEqual(validate(file([[avif({ width: 2048, height: 2048, frames: 2 }), 2]])).problems, []);
  fails(validate(file([[avif({ width: 2048, height: 2048, frames: 3 }), 3]])), 'image-pixels');
  /* smaller caps for a test hold too */
  fails(validate(file([[RAMP, 8]]), { ...CAPS, avifPixels: 64 * 48 * 8 - 1 }), 'image-pixels');
  assert.deepStrictEqual(validate(file([[RAMP, 8]]), { ...CAPS, avifPixels: 64 * 48 * 8 }).problems, []);
});

test('AVIF pixels count toward the file total: at the total passes, one over fails', () => {
  const total = 64 * 48 * 8 + 3 * 2;
  assert.deepStrictEqual(validate(file([[RAMP, 8]]), { ...CAPS, totalPixels: total }).problems, []);
  fails(validate(file([[RAMP, 8]]), { ...CAPS, totalPixels: total - 1 }), 'total-pixels');
});

test('what the walk refuses comes back named', () => {
  fails(validate(file([[avif({ width: 8, height: 8, frames: 2, brand: 'avif' }), 2]])), 'not-avif', 'walk animation');
  fails(validate(file([[avif({ width: 8, height: 8, frames: 2, bits: 10 }), 2]])), 'avif-profile');
  fails(validate(file([[avif({ width: 8, height: 8, frames: 2, seq: [4000, 4000] }), 2]])), 'malformed');
  fails(validate(file([[avif({ width: 8, height: 8, frames: 2, externalData: true }), 2]])), 'avif-profile');
  fails(validate(file([[m.bytes(REAL.png), 1]])), 'not-avif');
  const cut = avif({ width: 8, height: 8, frames: 2 });
  fails(validate(file([[cut.subarray(0, cut.length - 3), 2]])), 'truncated');
});

test('the same AVIF in two poses: each pose must say the count it holds', () => {
  fails(validate(file([[RAMP, 8], [RAMP, 7]])), 'malformed', 'run animation');
});

test('the same AVIF in two poses is walked and counted once', () => {
  const r = validate(file([[RAMP, 8], [RAMP, 8]]));
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.images, 2);
});

test('a version 3 file that needs only 2 is flagged, so what the gallery lists opens everywhere it can', () => {
  const r = validate(new TextEncoder().encode(m.text({ character: 'c3', base: { src: PNG, bb: BOX }, poses: {} }, { version: 3 })));
  assert.deepStrictEqual(r.problems.map(p => [p.code, p.message]), [['not-oldest', 'is version 3, but needs only 2']]);
  assert.deepStrictEqual(validate(m.file([PNG])).problems, []);
});

test('an animation in a version 2 file is the reader\'s refusal', () => fails(validate(file([[RAMP, 8]], 2)), 'reader'));

test('a newer version is named as one, whatever new fields it has', () => {
  const r = validate(file([[RAMP, 8]], 5));
  assert.deepStrictEqual(codes(r), ['newer-version']);
  const more = JSON.parse(new TextDecoder().decode(file([[RAMP, 8]], 5)));
  assert.deepStrictEqual(codes(validate(new TextEncoder().encode(JSON.stringify({ ...more, metadata: { by: 'a newer app' } })))), ['newer-version']);
});

/* Format 4: a pose's blink, which of its frames have her eyes shut */
function blinking(version: number, blink: unknown = [0]) {
  return new TextEncoder().encode(JSON.stringify({ app: 'desktop-buddies', version, buddy: { character: 'c4', base: { src: PNG, bb: BOX }, poses: { watch_cursor: { frames: [{ src: PNG, bb: BOX }, { src: PNG, bb: BOX }], blink } } } }));
}
test('a version 4 file with a blink is clean; without one it is flagged as needing less', () => {
  assert.deepStrictEqual(validate(blinking(4, [1, 0])).problems, []);
  const none = JSON.parse(new TextDecoder().decode(blinking(4)));
  delete none.buddy.poses.watch_cursor.blink;
  const r = validate(new TextEncoder().encode(JSON.stringify(none)));
  assert.deepStrictEqual(r.problems.map(p => [p.code, p.message]), [['not-oldest', 'is version 4, but needs only 2']]);
});
test('a blink in a version 3 file, or one naming a frame the pose has not got, is the reader\'s refusal', () => {
  fails(validate(blinking(3)), 'reader');
  fails(validate(blinking(4, [2])), 'reader');
  fails(validate(blinking(4, [0, 0])), 'reader');
});
