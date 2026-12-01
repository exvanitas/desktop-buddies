/* Format 3 in the Maker, edited as it is: a pose keeps its AVIF, its {at} frames get previews only to be
   shown, and whatever the Maker does, the file it writes has the AVIF's bytes as they came and every
   {at} as the edits left it. The decode is a stand-in: each AVIF's pictures named for it. */
import assert from 'node:assert';
import { avifHeader, read, write } from '@buddies/buddy-file';
import { avif } from '../../buddy-file/tests/avif-make';
import { test } from 'vitest';
import { createPreviews, indexedDbStore, memoryStore } from '../src';
import { REF, file, frame, png, started } from './harness';

/* a real AVIF of 4 pictures for each tag, told apart by its width: read walks every AVIF it takes */
const tags: string[] = [];
const AVIF = (tag: string) => {
  if (!tags.includes(tag)) tags.push(tag);
  return 'data:image/avif;base64,' + Buffer.from(avif({ width: 8 + tags.indexOf(tag), height: 8, frames: 4 })).toString('base64');
};
const tagOf = (bytes: Uint8Array) => tags[avifHeader(bytes).width - 8]!;
const box = (y1 = 1) => ({ x0: 0, y0: 0, x1: 1, y1 });
/* Walk an AVIF of 4 pictures shown 1 0 3, Stand a picture */
const FILE = (tag = 'w', at = [1, 0, 3]) => JSON.stringify({ app: 'desktop-buddies', version: 3, buddy: {
  character: 'cavif', name: 'Mochi', size: 150, faces: 'right', base: frame('base'), ref: REF,
  poses: { stand: { frames: [frame('stand')] }, walk: { frames: at.map(i => ({ at: i, bb: box() })), fps: 10, anim: { src: AVIF(tag), n: 4 } } }
} });
/* the stand-in decode: each AVIF's pictures, or a failure for 'off', and every call kept */
function previews(same = false) {
  const calls: { tag: string }[] = [];
  const p = createPreviews(async bytes => {
    const tag = tagOf(bytes);
    calls.push({ tag });
    if (tag === 'off') throw new Error('took more than 10000 ms');
    /* `same`: every picture decodes to the same preview, as identical pictures would */
    return Array.from({ length: 4 }, (_, i) => png(same ? `${tag}-same` : `${tag}-${i}`));
  });
  return Object.assign(p, { calls });
}
const tick = () => new Promise(r => setTimeout(r));
async function opened(text = FILE(), o: Parameters<typeof previews>[0] = false) {
  const pv = previews(o), h = await started([], { previews: pv });
  await h.maker.importBuddy(file('mochi.buddy', 'application/octet-stream', text));
  await tick();
  return { h, pv, p: h.maker.current()! };
}
const saved = (h: Awaited<ReturnType<typeof started>>) => JSON.parse(h.maker.buddyFile()!.text);

test('imported, her AVIF frames show their pictures; untouched, she saves as the very file she came as', async () => {
  const { h, p } = await opened();
  assert.deepStrictEqual(p.poses.walk!.frames.map(f => [f.at, f.src]), [[1, png('w-1')], [0, png('w-0')], [3, png('w-3')]]);
  assert.deepStrictEqual(saved(h), JSON.parse(write(read(FILE()))));
});

test('identical pictures never change her timeline: the order is her frames\' own, not a picture\'s', async () => {
  const { h } = await opened(FILE('w', [1, 0, 1, 0]), true);
  assert.deepStrictEqual(saved(h).buddy.poses.walk.frames.map((f: { at: number }) => f.at), [1, 0, 1, 0]);
});

test('boxes, lift, speed, scale, order and removal edit the frames and the pose; the AVIF is untouched', async () => {
  const { h, p } = await opened();
  h.maker.moveFrame(p, 'walk', 0, 1);
  h.maker.removeFrame(p, 'walk', 2);
  h.maker.setSpeed(p, 'walk', 12); h.maker.setScale(p, 'walk', 1.3);
  p.poses.walk!.frames[0] = { ...p.poses.walk!.frames[0]!, bb: box(.8) };
  const w = saved(h).buddy.poses.walk;
  assert.deepStrictEqual(w, { frames: [{ at: 0, bb: box(.8) }, { at: 1, bb: box() }], fps: 12, scale: 1.3, anim: { src: AVIF('w'), n: 4 } });
});

test('a picture added is a frame of its own beside the AVIF\'s: nothing re-encoded, nothing repeated', async () => {
  const { h, p } = await opened();
  p.poses.walk!.frames.push(frame('new'));
  const out = saved(h), w = out.buddy.poses.walk;
  assert.strictEqual(out.version, 3);
  assert.deepStrictEqual(w.anim, { src: AVIF('w'), n: 4 });
  assert.deepStrictEqual(w.frames.map((f: { at?: number; src?: string }) => f.at ?? f.src), [1, 0, 3, png('new')]);
  /* 120 frames over one AVIF picture, one replaced: one URL, the rest a few bytes each */
  p.poses.walk!.frames = Array.from({ length: 120 }, (_, i) => i === 5 ? frame('new') : { src: png('w-0'), at: 0, bb: box() });
  assert.ok(h.maker.buddyFile()!.text.length < 20000, 'a big picture is never written per frame');
});

test('the last of her AVIF frames removed: the pose is its own pictures, and the AVIF goes', async () => {
  const { h, p } = await opened();
  p.poses.walk!.frames.push(frame('new'));
  for (let i = 0; i < 3; i++) h.maker.removeFrame(p, 'walk', 0);
  const w = saved(h).buddy.poses.walk;
  assert.ok(!w.anim);
  assert.deepStrictEqual(w.frames, [frame('new')]);
});

test('a lift keeps every AVIF frame one', async () => {
  const { h, p } = await opened();
  await h.maker.measureLift(p, 'walk');
  h.maker.setPoseLift(p, 'walk', 3);
  assert.ok(p.poses.walk!.frames.every(f => f.at !== undefined));
});

test('a copy and Keep as new carry the pose whole, AVIF and all', async () => {
  const { h, p } = await opened();
  const copy = structuredClone(p); copy.character = 'cnew';
  assert.deepStrictEqual(JSON.parse(write(copy)).buddy.poses.walk, JSON.parse(write(read(FILE()))).buddy.poses.walk);
  void h;
});

test('a pose that can\'t be shown is said once and kept as it was, AVIF and all', async () => {
  const { h, p } = await opened(FILE('off'));
  assert.ok(p.poses.walk!.frames.every(f => f.src === ''));
  assert.match(h.toasts.at(-1)!, /a pose can't be shown here, so it's kept as it was\. took more than 10000 ms/);
  assert.deepStrictEqual(saved(h), JSON.parse(write(read(FILE('off')))));
});

test('at the start the buddy chosen is decoded, and only she: the others when chosen', async () => {
  const pv = previews();
  const mem = memoryStore({ pets: [{ ...read(FILE('w')), id: 'b1' }, { ...read(FILE('x')), id: 'b2', character: 'c2' }], started: true });
  const h = await started([], { previews: pv, store: mem });
  await tick();
  assert.strictEqual(h.maker.selected, 'b1');
  assert.deepStrictEqual(pv.calls, [{ tag: 'w' }]);
  h.maker.select('b2'); await tick();
  assert.deepStrictEqual(pv.calls, [{ tag: 'w' }, { tag: 'x' }]);
});

test('selection never waits on a decode, so a late one selects nobody', async () => {
  let release = () => {};
  const slow = createPreviews(async () => { await new Promise<void>(r => { release = r; }); return Array.from({ length: 4 }, (_, i) => png(`w-${i}`)); });
  const mem = memoryStore({ pets: [{ ...read(FILE()), id: 'b1' }, { ...read(FILE()), id: 'b2', character: 'c2' }], started: true });
  const h = await started([], { previews: slow, store: mem });
  h.maker.select('b1'); h.maker.select('b2');
  release(); await tick(); release(); await tick();
  assert.strictEqual(h.maker.selected, 'b2');
});

test('the web Maker\'s store keeps her as a file has her: no previews, AVIF once', async () => {
  const saves: unknown[] = [];
  const idb = indexedDbStore(() => ({ open: () => { const r: Record<string, unknown> = {}; queueMicrotask(() => { r.result = { transaction: () => { const t: Record<string, unknown> = { objectStore: () => ({ put: (v: unknown) => { saves.push(v); queueMicrotask(() => (t.oncomplete as () => void)()); } }) }; return t; } }; (r.onsuccess as () => void)(); }); return r; } }) as never);
  const { p } = await opened();
  await idb.save({ pets: [p], bubbles: true, chatter: 'normal', names: true });
  const kept = (saves[0] as { pets: { poses: { walk: { frames: unknown[] } } }[] }).pets[0]!.poses.walk.frames;
  assert.deepStrictEqual(kept, [{ at: 1, bb: box() }, { at: 0, bb: box() }, { at: 3, bb: box() }]);
});

test('a decode that holds fewer pictures than the pose says is a failure: an empty slot with a note, kept as it was', async () => {
  const pv = createPreviews(async () => Array.from({ length: 3 }, (_, i) => png(`short-${i}`)));
  const h = await started([], { previews: pv });
  await h.maker.importBuddy(file('mochi.buddy', 'application/octet-stream', FILE()));
  await tick();
  const p = h.maker.current()!;
  assert.ok(p.poses.walk!.frames.every(f => f.src === ''));
  assert.match(h.toasts.at(-1)!, /can't be shown here, so it's kept as it was\. it holds 3 pictures, not the 4 it says/);
});
