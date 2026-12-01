// @vitest-environment happy-dom
/* Format 3 frames in the view: drawn on a canvas once their pose is decoded, the last picture held
   until then, the cache's budget and pins, and the hand-over back to an <img>. The decoder is a stand-in
   here; the real one is checked in a real browser (tests/browser/probe-avif.mjs) and in WebView2 on the
   Windows runner (shell-check/manager-probe.ts). */
import type { Frame, Input, PetFrame } from '@buddies/engine';
import { createView, WAIT_MS } from '@buddies/view';
import { avifFrame, createAvifCache, createDecoder } from '@buddies/view/anim';
import assert from 'node:assert';
import { afterEach, beforeEach, test, vi } from 'vitest';

const pet = (src: string, size = 120, id = 'a'): PetFrame => ({
  id, size: `${size}px`, src, origin: `${size / 2}px ${size}px`, body: 'none', grab: false, off: false, stage: '1 walk walk 1', parts: null,
  box: { l: 0, t: 0, size, ox: size / 2, oy: size }, tf: 'translate(0px,0px)',
  bubble: { text: '', hidden: true, pop: 0, below: false, tf: null, at: null },
  tag: { text: '', hidden: true, tf: null }
} as PetFrame);
const frame = (...pets: PetFrame[]): Frame => ({ pets, fx: [] });

/* A stand-in bitmap: its size and which AVIF and picture it is. */
interface Pic { width: number; height: number; key: string; at: number; closed: boolean; close(): void }
const pic = (key: string, at: number, side = 100): Pic => ({ width: side, height: side, key, at, closed: false, close() { this.closed = true; } });
/* decodes under the test's control: `release(key, n)` lets n more pictures of that AVIF arrive, `fail`
   ends it with an error; each AVIF says it holds `frames` pictures of side x side */
function decoder(side = 100, frames = 4) {
  const runs = new Map<string, { each: (i: number, b: ImageBitmap) => void; next: number; done: () => void; fail: (e: Error) => void; signal?: AbortSignal }>(), made: Pic[] = [];
  const decode = (bytes: Uint8Array, _ms: number, each: (i: number, b: ImageBitmap) => void = () => {}, signal?: AbortSignal) => new Promise<ImageBitmap[]>((done, fail) => {
    const key = new TextDecoder().decode(bytes);
    runs.set(key, { each, next: 0, done: () => done([]), fail, signal });
    signal?.addEventListener('abort', () => fail(new Error('cancelled')));
  });
  return {
    decode: decode as never, made, header: () => ({ width: side, height: side, frames }),
    started: () => [...runs.keys()], signal: (key: string) => runs.get(key)?.signal,
    release(key: string, n = frames) {
      const r = runs.get(key)!;
      for (let k = 0; k < n && r.next < frames; k++) { const p = pic(key, r.next, side); made.push(p); r.each(r.next++, p as unknown as ImageBitmap); }
      if (r.next === frames) r.done();
    },
    fail(key: string) { runs.get(key)!.fail(new Error('took more than 2000 ms')); }
  };
}
const bytes = async (key: string) => new TextEncoder().encode(key);
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0)); };

let clock = 0;
beforeEach(() => { clock = 0; vi.spyOn(performance, 'now').mockImplementation(() => clock); });
afterEach(() => { vi.restoreAllMocks(); });

test('a format 3 frame is its AVIF\'s name and a picture number; nothing else is', () => {
  assert.deepStrictEqual(avifFrame('library/c1/ab12.avif#7'), { key: 'library/c1/ab12.avif', at: 7 });
  for (const s of ['library/c1/ab12.webp', 'data:image/png;base64,iVBO#3', 'x.avif', 'x.avif#', 'x.avif#a', null, undefined, '']) assert.strictEqual(avifFrame(s), null, String(s));
});

const PIC = 100 * 100 * 4;
test('the cache decodes a pose once, hands out each picture as it arrives, and lets go of the oldest past its budget, never one on show', async () => {
  const d = decoder(100, 4);
  const cache = createAvifCache(bytes, { budget: PIC * 6, decode: d.decode, header: d.header });
  assert.strictEqual(cache.get('a.avif', 0), null);
  assert.strictEqual(cache.get('a.avif', 1), null);
  await settle();
  assert.deepStrictEqual(d.started(), ['a.avif'], 'one decode, however often it is asked');
  assert.strictEqual(cache.bytes, PIC * 4, 'the whole pose reserved before a picture is made');
  d.release('a.avif', 2);
  assert.ok(cache.get('a.avif', 0) && cache.get('a.avif', 1) && !cache.get('a.avif', 2));
  d.release('a.avif'); await settle();
  cache.pin(new Set(['a.avif', 'b.avif']));
  cache.get('b.avif', 0); await settle(); d.release('b.avif'); await settle();
  cache.pin(new Set(['a.avif']));
  /* 8 pictures over a budget of 6: b goes, since a is on show */
  assert.ok(cache.has('a.avif') && !cache.has('b.avif'));
  assert.ok(d.made.filter(p => p.key === 'b.avif').every(p => p.closed), 'what goes is closed');
  assert.ok(d.made.filter(p => p.key === 'a.avif').every(p => !p.closed));
  assert.strictEqual(cache.bytes, PIC * 4);
});

test('one decode at a time: the next waits its turn, and its size counts from the moment it starts', async () => {
  const d = decoder(100, 4);
  const cache = createAvifCache(bytes, { budget: PIC * 100, decode: d.decode, header: d.header });
  cache.pin(new Set(['a.avif', 'b.avif', 'c.avif']));
  cache.get('a.avif', 0); cache.get('b.avif', 0); cache.get('c.avif', 0); await settle();
  assert.strictEqual(d.started().length, 1);
  assert.strictEqual(cache.decoding, 1);
  assert.strictEqual(cache.bytes, PIC * 4);
  d.release(d.started()[0]!); await settle();
  assert.strictEqual(d.started().length, 2);
  assert.strictEqual(cache.bytes, PIC * 8);
});

test('a pose no longer wanted (she was dismissed) has its decode cancelled, and its queued turn taken away', async () => {
  const d = decoder(100, 4);
  const cache = createAvifCache(bytes, { budget: PIC * 100, decode: d.decode, header: d.header });
  cache.pin(new Set(['a.avif', 'b.avif']));
  cache.get('a.avif', 0); cache.get('b.avif', 0); await settle();
  const first = d.started()[0]!;
  d.release(first, 1);
  cache.pin(new Set());
  await settle();
  assert.ok(d.signal(first)!.aborted, 'the running decode is told to stop');
  assert.ok(d.made.every(p => p.closed), 'what it made is closed');
  assert.ok(!cache.has('a.avif') && !cache.has('b.avif'));
  assert.strictEqual(d.started().length, 1, 'the queued one never starts');
  assert.strictEqual(cache.bytes, 0);
});

test('a decode that fails partway lets go of every picture it made, and isn\'t tried again on this page', async () => {
  const d = decoder(100, 4), notes: string[] = [];
  const cache = createAvifCache(bytes, { budget: PIC * 100, decode: d.decode, header: d.header, note: l => notes.push(l) });
  cache.pin(new Set(['a.avif']));
  cache.get('a.avif', 0); await settle();
  d.release('a.avif', 1);
  assert.ok(cache.get('a.avif', 0));
  d.fail('a.avif'); await settle();
  assert.strictEqual(cache.get('a.avif', 0), null, 'no closed picture handed out');
  assert.ok(d.made.every(p => p.closed));
  assert.strictEqual(cache.bytes, 0);
  await settle();
  assert.deepStrictEqual(d.started(), ['a.avif'], 'not decoded again');
  assert.deepStrictEqual(notes, ['avif a.avif couldn\'t be drawn: took more than 2000 ms']);
});

test('a pose that won\'t even load is said once and never drawn', async () => {
  const notes: string[] = [];
  const cache = createAvifCache(async () => { throw new Error('gone'); }, { note: l => notes.push(l) });
  cache.pin(new Set(['x.avif']));
  assert.strictEqual(cache.get('x.avif', 0), null); await settle();
  assert.strictEqual(cache.get('x.avif', 0), null); await settle();
  assert.deepStrictEqual(notes, ['avif x.avif couldn\'t be drawn: gone']);
});

function page(d = decoder(120, 4)) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const input = { down() {}, move() {}, up() {}, enter() {}, leave() {}, pointer() {} } as unknown as Input;
  const loads: string[] = [];
  const view = createView({ root, input, viewport: { x: 0, y: 0, scale: 1, w: 1280, h: 720 }, avif: async k => { loads.push(k); return bytes(k); }, decode: d.decode, header: d.header });
  const img = () => root.querySelector('img')!, canvas = () => root.querySelector('canvas');
  return { view, d, img, canvas, loads, root };
}

test('a format 3 frame is drawn on her canvas once decoded; until then she shows what she showed', async () => {
  const p = page();
  /* happy-dom gives no 2D context; the view draws when there is one, and these tests read which picture it holds */
  p.view.apply(frame(pet('stand.webp')));
  assert.strictEqual(p.img().getAttribute('src'), 'stand.webp');
  p.view.apply(frame(pet('w.avif#2')));
  await settle();
  assert.deepStrictEqual(p.loads, ['w.avif']);
  assert.ok(!p.canvas() && !p.img().hidden, 'nothing decoded yet: the picture before stays');
  p.d.release('w.avif', 2);
  assert.ok(!p.canvas(), 'picture 2 isn\'t in yet');
  p.d.release('w.avif', 1);
  assert.ok(p.canvas() && !p.canvas()!.hidden && p.img().hidden, 'drawn the moment it arrives');
  assert.strictEqual(p.view.picture('w.avif#2') !== null, true);
  p.view.apply(frame(pet('w.avif#0')));
  assert.strictEqual((p.view.picture('w.avif#0') as unknown as Pic).at, 0);
});

test('a new size with a format 3 frame waits for its picture, as an image does, up to WAIT_MS', async () => {
  const p = page();
  p.view.apply(frame(pet('stand.webp', 120)));
  p.view.apply(frame(pet('w.avif#0', 140)));
  const el = p.root.querySelector<HTMLElement>('.db-pet')!;
  assert.strictEqual(el.style.width, '120px', 'the old size until the new picture can show');
  clock = WAIT_MS + 1;
  p.view.apply(frame(pet('w.avif#0', 140)));
  assert.strictEqual(el.style.width, '140px', 'past the wait the change goes anyway');
  await settle(); p.d.release('w.avif', 1);
  p.view.apply(frame(pet('w.avif#1', 150)));
  assert.strictEqual(el.style.width, '140px');
  p.d.release('w.avif', 1);
  p.view.apply(frame(pet('w.avif#1', 150)));
  assert.strictEqual(el.style.width, '150px', 'once decoded it goes at once');
});

test('a size change keeps the frame asked for: once its picture is in, it shows at its size, with no frame after to carry it', async () => {
  const p = page();
  p.view.apply(frame(pet('stand.webp', 120)));
  p.view.apply(frame(pet('w.avif#0', 140)));
  const el = p.root.querySelector<HTMLElement>('.db-pet')!;
  /* the next frames leave the picture out, as hosts do when it hasn't changed */
  const same = { ...pet('w.avif#0', 140) }; delete (same as Partial<PetFrame>).src;
  p.view.apply(frame(same as PetFrame));
  assert.strictEqual(el.style.width, '120px');
  await settle(); p.d.release('w.avif', 1);
  assert.strictEqual(el.style.width, '140px', 'drawn the moment its picture arrives');
  assert.ok(p.canvas() && !p.canvas()!.hidden && p.img().hidden, 'and it is her AVIF frame, not the old picture');
  p.view.apply(frame(same as PetFrame));
  assert.ok(p.img().hidden);
});

test('a pose this page can\'t decode shows nothing of it, never the picture before, and the host hears', async () => {
  const broken: string[] = [];
  const d = decoder(120, 4), root = document.createElement('div');
  document.body.replaceChildren(root);
  const view = createView({ root, input: {} as Input, viewport: { x: 0, y: 0, scale: 1, w: 800, h: 600 }, avif: bytes, decode: d.decode, header: d.header, broken: k => broken.push(k) });
  const canvas = () => root.querySelector('canvas')!, img = () => root.querySelector('img')!;
  view.apply(frame(pet('a.avif#0'))); await settle(); d.release('a.avif');
  assert.ok(!canvas().hidden, 'A drawn');
  view.apply(frame(pet('b.avif#0'))); await settle();
  d.fail('b.avif'); await settle();
  assert.ok(canvas().hidden && img().hidden, 'nothing of A left showing while she is B');
  assert.deepStrictEqual(broken, ['b.avif']);
  /* the world leaves B out: she falls back to a picture, which shows once loaded */
  view.apply(frame(pet('stand.webp')));
  img().dispatchEvent(new Event('load'));
  assert.ok(!img().hidden);
  /* and B asked for again shows nothing, at once */
  view.apply(frame(pet('b.avif#1')));
  assert.ok(img().hidden && canvas().hidden);
});

test('a buddy flagged off keeps no decoded pose: its pictures are let go, her canvas gives back its pixels, and back on she is drawn again', async () => {
  const p = page();
  p.view.apply(frame(pet('w.avif#0')));
  await settle(); p.d.release('w.avif'); await settle();
  assert.ok(p.canvas()!.width > 0);
  const off = { ...pet('w.avif#0'), off: true };
  p.view.apply(frame(off));
  assert.ok(p.d.made.every(x => x.closed), 'her pose let go');
  assert.strictEqual(p.canvas()!.width, 0, 'and her canvas\'s pixels');
  p.view.apply(frame(pet('w.avif#0')));
  await settle();
  assert.strictEqual(p.d.started().length, 1, 'decoding again');
  p.d.release('w.avif'); await settle();
  assert.ok(p.canvas()!.width > 0 && !p.canvas()!.hidden, 'drawn again');
});

test('a pose shared with a buddy on show stays, while the one flagged off keeps nothing of her own', async () => {
  const p = page();
  p.view.apply({ pets: [pet('w.avif#0', 120, 'a'), pet('w.avif#1', 120, 'b')], fx: [] });
  await settle(); p.d.release('w.avif'); await settle();
  p.view.apply({ pets: [pet('w.avif#0', 120, 'a'), { ...pet('w.avif#1', 120, 'b'), off: true }], fx: [] });
  assert.ok(p.d.made.every(x => !x.closed), 'still on show for a');
});

test('a hidden page keeps no decoded pose; shown again, she is drawn once it is decoded', async () => {
  const p = page();
  p.view.apply(frame(pet('w.avif#0')));
  await settle(); p.d.release('w.avif'); await settle();
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  assert.ok(p.d.made.every(x => x.closed));
  assert.strictEqual(p.canvas()!.width, 0);
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await settle(); p.d.release('w.avif'); await settle();
  assert.ok(p.canvas()!.width > 0, 'drawn again without waiting for a new frame');
});

test('back to an image: the canvas stays until the image has loaded', async () => {
  const p = page();
  p.view.apply(frame(pet('w.avif#0')));
  await settle(); p.d.release('w.avif');
  assert.ok(p.img().hidden);
  p.view.apply(frame(pet('sit.webp')));
  assert.strictEqual(p.img().getAttribute('src'), 'sit.webp');
  assert.ok(p.img().hidden && !p.canvas()!.hidden, 'the image\'s old picture never shows');
  p.img().dispatchEvent(new Event('load'));
  assert.ok(!p.img().hidden && p.canvas()!.hidden);
});

test('a page with no AVIF source draws only pictures', () => {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const view = createView({ root, input: {} as Input, viewport: { x: 0, y: 0, scale: 1, w: 100, h: 100 } });
  view.apply(frame(pet('w.avif#0')));
  assert.strictEqual(root.querySelector('img')!.getAttribute('src'), 'w.avif#0');
  assert.strictEqual(view.picture('w.avif#0'), null);
});

test('the page\'s decoder runs one decode at a time, in order, and a failure stops nothing after it', async () => {
  const order: string[] = [], release: (() => void)[] = [];
  let now = 0, most = 0;
  const decode = createDecoder((async (b: Uint8Array) => {
    const t = new TextDecoder().decode(b);
    most = Math.max(most, ++now); order.push(`start ${t}`);
    try {
      await new Promise<void>(r => release.push(r));
      if (t === 'b') throw new Error('took more than 2000 ms');
      return [];
    } finally { now--; order.push(`end ${t}`); }
  }) as never);
  const runs = ['a', 'b', 'c'].map(t => decode(new TextEncoder().encode(t)).then(() => 'ok', (e: Error) => e.message));
  for (let i = 0; i < 3; i++) { await settle(); release.shift()!(); }
  assert.deepStrictEqual(await Promise.all(runs), ['ok', 'took more than 2000 ms', 'ok']);
  assert.strictEqual(most, 1);
  assert.deepStrictEqual(order, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
});

test('a frame past what the AVIF holds is a failure, said once, and the pose falls back; never left undrawable', async () => {
  const d = decoder(100, 4), failed: string[] = [], notes: string[] = [];
  const cache = createAvifCache(bytes, { decode: d.decode, header: d.header, failed: k => failed.push(k), note: l => notes.push(l) });
  cache.get('a.avif', 0); await settle(); d.release('a.avif'); await settle();
  assert.ok(cache.get('a.avif', 3));
  assert.strictEqual(cache.get('a.avif', 8), null);
  await settle();
  assert.deepStrictEqual(failed, ['a.avif']);
  assert.ok(cache.broken('a.avif') && !cache.has('a.avif'));
  assert.ok(notes.some(l => /a\.avif couldn't be drawn: picture 9 asked for, it holds 4/.test(l)), notes.join('\n'));
  /* not tried again on this page */
  assert.strictEqual(cache.get('a.avif', 0), null);
  await settle();
  assert.deepStrictEqual(d.started(), ['a.avif']);
});
