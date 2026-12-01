/* The Maker's previews through the page's one decoder (createDecoder), as maker-env.ts and the web
   Maker wire them: switching buddies cancels the last one's decodes, queued or running, so they never
   pile up; and two poses or buddies with the same AVIF share one decode of it. The decode is a stand-in
   that runs until the test lets it finish, and stops when it's cancelled. */
import assert from 'node:assert';
import { avifHeader, read } from '@buddies/buddy-file';
import { createPreviews, type MakerBuddy } from '@buddies/maker-core';
import { avifPictures, createDecoder } from '@buddies/view/anim';
import { test } from 'vitest';
import { avif } from '../../../packages/buddy-file/tests/avif-make';
import { REF, frame, png, started } from '../../../packages/maker-core/tests/harness';

const box = { x0: 0, y0: 0, x1: 1, y1: 1 };
/* a real AVIF of 4 pictures per width, so each buddy's is her own bytes */
const AVIF = (w: number) => 'data:image/avif;base64,' + Buffer.from(avif({ width: w, height: 8, frames: 4 })).toString('base64');
const her = (i: number, w = 8 + i): MakerBuddy => ({ ...read(JSON.stringify({ app: 'desktop-buddies', version: 3, buddy: {
  character: `c${i}`, name: `B${i}`, size: 120, faces: 'right', base: frame('base'), ref: REF,
  poses: { walk: { frames: [{ at: 0, bb: box }, { at: 3, bb: box }], fps: 8, anim: { src: AVIF(w), n: 4 } } }
} })), id: `b${i}` });
const tick = async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r)); };

function stand() {
  const runs: { width: number; finish(): void; aborted(): boolean }[] = [];
  const decode = createDecoder(((bytes: Uint8Array, _ms?: number, _each?: unknown, signal?: AbortSignal) => new Promise((done, fail) => {
    const run = { width: avifHeader(bytes).width, finish: () => done(Array.from({ length: 4 }, () => ({ width: 1, height: 1, close() {} }))), aborted: () => !!signal?.aborted };
    runs.push(run);
    signal?.addEventListener('abort', () => fail(new Error('cancelled')), { once: true });
  })) as never);
  /* the pictures as avifPictures would make them, with no canvas here */
  const pictures = async (bytes: Uint8Array, signal?: AbortSignal) => (await decode(bytes, 10000, undefined, signal)).map((_, i) => png(`p${i}`));
  return { decode, runs, previews: createPreviews(pictures) };
}

test('20 quick switches leave one decode running, for her, and none waiting for anyone else', async () => {
  const s = stand(), pets = Array.from({ length: 20 }, (_, i) => her(i));
  const h = await started(pets, { previews: s.previews });
  for (let k = 0; k < 20; k++) { h.maker.select(pets[(k * 7) % 20]!.id); await Promise.resolve(); }
  await tick();
  const now = h.maker.current()!;
  assert.strictEqual(s.decode.running, 1);
  assert.strictEqual(s.decode.waiting, 0);
  assert.strictEqual(s.previews.flying, 1);
  /* the one running is hers; every other that started was cancelled */
  const live = s.runs.filter(r => !r.aborted());
  assert.deepStrictEqual(live.map(r => r.width), [8 + Number(now.id.slice(1))]);
  assert.strictEqual(now.id, pets[(19 * 7) % 20]!.id);
  /* and hers finishes as usual */
  live[0]!.finish(); await tick();
  assert.ok(now.poses.walk!.frames.every(f => f.src.startsWith('data:image/png')));
  assert.strictEqual(s.decode.running, 0);
  assert.ok(!h.toasts.some(t => /can't be shown/.test(t)), 'a cancelled preview says nothing');
});

test('the same AVIF in two buddies is decoded once for both', async () => {
  const s = stand(), a = her(1, 20), b = { ...her(2, 20), id: 'b2', character: 'c2' };
  const h = await started([a, b], { previews: s.previews });
  await tick();
  /* hers is running; asking for the other one with the same bytes joins it */
  const both = Promise.all([s.previews.show(a), s.previews.show(b)]);
  await tick();
  assert.strictEqual(s.runs.length, 1);
  s.runs[0]!.finish(); await both;
  assert.ok(a.poses.walk!.frames.every(f => f.src) && b.poses.walk!.frames.every(f => f.src));
  void h;
});

test('selecting her again while hers run lets them run: nothing cancelled, nothing started twice', async () => {
  const s = stand(), pets = [her(1), her(2)];
  const h = await started(pets, { previews: s.previews });
  await tick();
  h.maker.select('b1'); h.maker.select('b1'); await tick();
  assert.strictEqual(s.runs.length, 1);
  assert.ok(!s.runs[0]!.aborted());
});

test('the decoder takes a request out of its queue the moment it is cancelled', async () => {
  const s = stand(), first = new AbortController(), second = new AbortController();
  const one = s.decode(Buffer.from(avif({ width: 8, height: 8, frames: 4 })), 1000, undefined, first.signal).catch(e => e.message);
  const two = s.decode(Buffer.from(avif({ width: 9, height: 8, frames: 4 })), 1000, undefined, second.signal).catch(e => e.message);
  await tick();
  assert.deepStrictEqual([s.decode.running, s.decode.waiting], [1, 1]);
  second.abort();
  assert.strictEqual(await two, 'cancelled');
  assert.deepStrictEqual([s.decode.running, s.decode.waiting], [1, 0]);
  first.abort();
  assert.strictEqual(await one, 'cancelled');
  assert.deepStrictEqual([s.decode.running, s.decode.waiting], [0, 0]);
  assert.strictEqual(s.runs.length, 1, 'the cancelled one never started');
  void avifPictures;
});
