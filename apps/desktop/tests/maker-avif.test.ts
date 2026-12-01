/* Format 3 through the app's whole Maker save path: the real hub on the fake exe, the real page logic,
   maker-core, and the page's one-at-a-time decoder, every route alike. The decode behind it is a
   stand-in that names each picture for its place, or fails for bytes it's told to. */
import assert from 'node:assert';
import fs from 'node:fs';
import { read, write, type Buddy } from '@buddies/buddy-file';
import { createPreviews } from '@buddies/maker-core';
import { createDecoder } from '@buddies/view/anim';
import { createHash } from 'node:crypto';
import { test } from 'vitest';
import { changes, createDisk, hubOn, makerOn, manifestOf, png } from './maker-harness';
import { chunk, png as walkable } from '../../../packages/validate-buddy/tests/make';

/* real PNGs, each its own: a format 3 buddy's pictures are walked as she comes in */
const still = (seed: string) => ({ src: 'data:image/png;base64,' + Buffer.from(walkable(4, 4, { extra: [chunk('tEXt', [...Buffer.from('n\\0' + seed)])] })).toString('base64'), bb: { x0: .1, y0: .1, x1: .9, y1: 1 } });
const RAMP = fs.readFileSync(new URL('../../../packages/test-support/fixtures/ramp.avif', import.meta.url));
const AVIF = 'data:image/avif;base64,' + RAMP.toString('base64');
const box = (y1 = 1) => ({ x0: 0, y0: 0, x1: 1, y1 });
const MOCHI: Buddy = read(JSON.stringify({ app: 'desktop-buddies', version: 3, buddy: {
  character: 'cavif', name: 'Mochi', base: still('cavif-base'),
  poses: { stand: { frames: [still('cavif-stand')], fps: 6, scale: 1 }, walk: { frames: [{ at: 0, bb: box() }, { at: 5, bb: box() }, { at: 7, bb: box() }], fps: 10, anim: { src: AVIF, n: 8 } } }
} }));

const hashOf = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 32);
/* The Maker page's previews, as maker-env.ts makes them, through the page's decoder; `fails`: a decode
   that fails, as one that runs out of time does */
function previews(decoded: string[], fails = false) {
  const decode = createDecoder((async (b: Uint8Array) => {
    decoded.push(hashOf(b));
    if (fails) throw new Error('took more than 10000 ms');
    return Array.from({ length: 8 }, () => ({ close() {} }));
  }) as never);
  return createPreviews(async bytes => (await decode(bytes)).map((_, i) => png(`ramp-${i}`)));
}
async function holding(b: Buddy, fails = false) {
  const exe = createDisk(), r = await hubOn(exe, write(b)), decoded: string[] = [];
  const page = await makerOn(r, b.character, { previews: previews(decoded, fails) });
  for (let i = 0; i < 6; i++) await r.done();
  return { exe, r, page, decoded };
}
const onDisk = (exe: ReturnType<typeof createDisk>) => JSON.parse(manifestOf(exe, 'cavif'));
const avifFiles = (exe: ReturnType<typeof createDisk>) => [...exe.files.keys()].filter(k => k.startsWith('library/cavif/') && k.endsWith('.avif'));
/* nothing of a decode is kept anywhere: no vetting file, no markers */
const kept = (exe: ReturnType<typeof createDisk>) => [...exe.files.keys()].filter(k => !k.startsWith('library/') && k !== 'settings.json');

test('opened in the Maker her AVIF frames show; untouched, nothing is written, and nothing of the decode is kept', async () => {
  const { exe, page, decoded } = await holding(MOCHI);
  assert.deepStrictEqual(decoded, [hashOf(RAMP)]);
  assert.deepStrictEqual(page.maker.current()!.poses.walk!.frames.map(f => [f.at, f.src]), [[0, png('ramp-0')], [5, png('ramp-5')], [7, png('ramp-7')]]);
  assert.deepStrictEqual(kept(exe), []);
  const before = changes(exe).length;
  page.maker.saveNow(); await page.pass(1000);
  assert.strictEqual(changes(exe).length, before, 'the same her: no write');
});

test('a decode that fails shows an empty slot with a note; she is saved with her AVIF bytes untouched', async () => {
  const { exe, page, decoded } = await holding(MOCHI, true);
  assert.deepStrictEqual(decoded, [hashOf(RAMP)]);
  assert.ok(page.maker.current()!.poses.walk!.frames.every(f => f.src === ''), 'not shown');
  assert.ok(page.toasts.some(t => /can't be shown here, so it's kept as it was\. took more than 10000 ms/.test(t)), page.toasts.join('\n'));
  /* an edit elsewhere: she's saved with her Walk as it was */
  page.maker.current()!.size = 130;
  page.maker.select(page.maker.state.pets.find(p => p.character === 'cavif')!.id);
  page.maker.current()!.size = 130; page.maker.saveNow(); await page.pass(1000);
  const m = onDisk(exe);
  assert.strictEqual(m.buddy.size, 130);
  assert.deepStrictEqual({ ...m.buddy.poses.walk, anim: { n: m.buddy.poses.walk.anim.n } }, { ...JSON.parse(write(MOCHI)).buddy.poses.walk, anim: { n: 8 } });
  assert.deepStrictEqual(Buffer.from(exe.files.get(avifFiles(exe)[0]!)!), RAMP, 'and its AVIF bytes as they were');
});

test('a box and the order changed: saved with her AVIF, its bytes the same, one file', async () => {
  const { exe, page } = await holding(MOCHI);
  const f = page.maker.current()!.poses.walk!.frames;
  f.reverse(); f[0] = { ...f[0]!, bb: box(.8) };
  page.maker.saveNow(); await page.pass(1000);
  const m = onDisk(exe);
  assert.deepStrictEqual(m.buddy.poses.walk.frames, [{ at: 7, bb: box(.8) }, { at: 5, bb: box() }, { at: 0, bb: box() }]);
  assert.deepStrictEqual(avifFiles(exe), [`library/cavif/${m.buddy.poses.walk.anim.src}`]);
  assert.deepStrictEqual(Buffer.from(exe.files.get(avifFiles(exe)[0]!)!), RAMP);
});

test('a new picture in Walk is a frame of its own beside her AVIF\'s: still one AVIF file, nothing re-encoded', async () => {
  const { exe, page } = await holding(MOCHI);
  page.maker.current()!.poses.walk!.frames.push(still('new'));
  page.maker.saveNow(); await page.pass(1000);
  const m = onDisk(exe);
  assert.strictEqual(m.version, 3);
  assert.strictEqual(m.buddy.poses.walk.frames.length, 4);
  assert.deepStrictEqual(m.buddy.poses.walk.frames.slice(0, 3).map((x: { at: number }) => x.at), [0, 5, 7]);
  assert.deepStrictEqual(Buffer.from(exe.files.get(avifFiles(exe)[0]!)!), RAMP);
});

test('Keep as new carries her AVIF pose whole', async () => {
  const { page } = await holding(MOCHI);
  const p = page.maker.current()!;
  const copy = { ...structuredClone(p), character: 'cnew' };
  assert.deepStrictEqual(JSON.parse(write(copy)).buddy.poses.walk, JSON.parse(write(MOCHI)).buddy.poses.walk);
});
