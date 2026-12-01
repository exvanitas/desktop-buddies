/* The encoder Make smaller downloads (encoder.ts): only from its pinned URL, only on a call, checked
   against its pinned SHA-256 before it's saved and again before every load, and run in a pool of at most
   four Workers that a cancel ends at once. A stand-in page: a CDN that answers what the test says, a
   data folder in a map, and Workers that answer as avif-sequence's do. */
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { test } from 'vitest';
import { ENCODER, WORDS, WORKERS, createEncoder, createPool, type EncoderIO, type EncoderSpec, type WorkerLike } from '../src/encoder';

const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const WASM = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), JS = new TextEncoder().encode('export function serveWorker() {}');
const SPEC: EncoderSpec = { ...ENCODER, folder: 'encoder/test', files: [{ name: 'avif-sequence.wasm', sha256: sha(WASM), size: WASM.length }, { name: 'avif-sequence.js', sha256: sha(JS), size: JS.length }] };

/* A Worker that answers like avif-sequence's serveWorker(): ready on init, a progress per picture, then
   the file, here the pictures' first bytes. `hold` keeps an encode from finishing. */
class FakeWorker implements WorkerLike {
  static made: FakeWorker[] = [];
  onmessage: ((e: { data: any }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  ended = false; script: string; got: any[] = [];
  constructor(script: string, public o: { hold?: boolean; broken?: boolean } = {}) { this.script = script; FakeWorker.made.push(this); }
  postMessage(m: any) {
    this.got.push(m);
    queueMicrotask(() => {
      if (this.ended) return;
      if (m.type === 'init') return this.o.broken ? this.onerror?.({ message: 'CSP refused wasm' }) : this.onmessage?.({ data: { type: 'ready', versions: 'stand-in' } });
      m.pictures.forEach((_: unknown, i: number) => this.onmessage?.({ data: { type: 'progress', id: m.id, done: i + 1, total: m.pictures.length } }));
      if (!this.o.hold) this.onmessage?.({ data: { type: 'done', id: m.id, avif: new Uint8Array(m.pictures.map((p: ArrayBuffer) => new Uint8Array(p)[0])).buffer } });
    });
  }
  terminate() { this.ended = true; }
}

function io(answer: (url: string) => Uint8Array | Error, o: { hold?: boolean; broken?: boolean } = {}) {
  const files = new Map<string, Uint8Array>(), asked: string[] = [], logged: string[] = [];
  const page: EncoderIO = {
    async fetch(url) {
      asked.push(url);
      const a = answer(url);
      if (a instanceof Error) throw a;
      return { ok: true, status: 200, bytes: async progress => { progress(a.length); return a.slice(); } };
    },
    sha256: async b => sha(b),
    list: async dir => [...files].filter(([k]) => k.startsWith(dir + '/')).map(([k, v]) => ({ name: k.slice(dir.length + 1), size: v.length })),
    read: async p => { const f = files.get(p); if (!f) throw new Error('not found'); return f; },
    write: async (p, b) => { files.set(p, b); },
    move: async (a, b) => { const f = files.get(a); if (!f) throw new Error('not found'); if (files.has(b)) throw new Error('there already'); files.delete(a); files.set(b, f); },
    remove: async p => { for (const k of [...files.keys()]) if (k === p || k.startsWith(p + '/')) files.delete(k); },
    worker: script => new FakeWorker(script, o),
    log: line => { logged.push(line); }
  };
  return { page, files, asked, logged };
}
const good = (url: string) => url.endsWith('.wasm') ? WASM : JS;
const stop = () => new AbortController().signal;

test('the app pins avif-sequence 0.1.0 from jsDelivr, by the hashes its release lists', () => {
  assert.strictEqual(ENCODER.from, 'https://cdn.jsdelivr.net/gh/exvanitas/avif-sequence@v0.1.0/');
  assert.deepStrictEqual(ENCODER.files.map(f => [f.name, f.sha256, f.size]), [
    ['avif-sequence.wasm', '6999cc94ff7273a71f44f51af2f39c634887f1a2504515d89ed88bbb32979818', 3646092],
    ['avif-sequence.js', 'e0e4a9e79d5141ac360a989de83c2c7ba4633ee159680bfc40f480269b0c0db0', 15925]
  ]);
  /* and the Maker page's CSP lets it connect to that one folder, and no other place off the machine */
  const html = fs.readFileSync(new URL('../public/maker.html', import.meta.url), 'utf8');
  assert.deepStrictEqual(html.match(/https?:\/\/(?!ipc\.localhost)[^\s";]+/g), [ENCODER.from]);
});

test('nothing is fetched or kept until download() is called; then each file comes from the pinned URL and is kept', async () => {
  const t = io(good), enc = createEncoder(t.page, SPEC);
  assert.strictEqual(await enc.installed(), false);
  assert.deepStrictEqual(t.asked, []);
  const seen: number[] = [];
  await enc.download(got => seen.push(got), stop());
  assert.deepStrictEqual(t.asked, [SPEC.from + 'avif-sequence.wasm', SPEC.from + 'avif-sequence.js']);
  assert.deepStrictEqual([...t.files.keys()], ['encoder/test/avif-sequence.wasm', 'encoder/test/avif-sequence.js']);
  assert.deepStrictEqual(seen, [WASM.length, WASM.length + JS.length]);
  assert.strictEqual(await enc.installed(), true);
});

test('a file that doesn\'t match its pinned SHA-256 is refused before anything is kept, even when the first matched', async () => {
  for (const wrong of ['avif-sequence.wasm', 'avif-sequence.js']) {
    const t = io(url => url.endsWith(wrong) ? new Uint8Array([...good(url)].map((b, i) => i ? b : b ^ 1)) : good(url)), enc = createEncoder(t.page, SPEC);
    await assert.rejects(enc.download(() => {}, stop()), e => e instanceof Error && e.message === WORDS.mismatch && (e as { kind?: string }).kind === 'mismatch');
    assert.strictEqual(t.files.size, 0, wrong);
  }
  /* a different size is refused the same way */
  const t = io(url => url.endsWith('.js') ? new Uint8Array([...JS, 0]) : good(url));
  await assert.rejects(createEncoder(t.page, SPEC).download(() => {}, stop()), /isn't the one this app expects/);
  assert.strictEqual(t.files.size, 0);
});

test('a failed download keeps nothing, says so plainly, and isn\'t tried again by itself', async () => {
  const t = io(url => url.endsWith('.js') ? new Error('offline') : good(url));
  await assert.rejects(createEncoder(t.page, SPEC).download(() => {}, stop()), /couldn't be downloaded \(offline\)\. Nothing was kept/);
  assert.strictEqual(t.files.size, 0);
  assert.strictEqual(t.asked.length, 2);
});

test('every load checks the kept files again: a changed or missing one is refused, and forget() takes them away', async () => {
  const t = io(good), enc = createEncoder(t.page, SPEC);
  await assert.rejects(enc.load(), e => (e as Error).message === WORDS.missing);
  await enc.download(() => {}, stop());
  FakeWorker.made.length = 0;
  const pool = await enc.load();
  assert.strictEqual(FakeWorker.made.length, 0, 'no Worker until one is needed');
  pool.close();
  t.files.get('encoder/test/avif-sequence.js')![3] ^= 1;
  await assert.rejects(enc.load(), e => (e as Error).message === WORDS.changed && (e as { kind?: string }).kind === 'changed');
  await enc.forget();
  assert.strictEqual(t.files.size, 0);
  assert.strictEqual(await enc.installed(), false);
});

test('the Worker runs the checked module, serving itself, and gets the checked wasm', async () => {
  FakeWorker.made.length = 0;
  const t = io(good), enc = createEncoder(t.page, SPEC);
  await enc.download(() => {}, stop());
  const pool = await enc.load();
  const out = await pool.encode([new Uint8Array([7]), new Uint8Array([9])], 1, 1, { onPicture() {}, signal: stop() });
  const w = FakeWorker.made[0]!;
  assert.strictEqual(w.script, 'export function serveWorker() {}\nserveWorker();\n');
  assert.deepStrictEqual(new Uint8Array(w.got[0].wasm), WASM);
  assert.deepStrictEqual(w.got[1].options, { quality: 75, speed: 4 });
  assert.deepStrictEqual([...out], [7, 9]);
  pool.close();
  assert.ok(w.ended);
});

test('the pool: at most four Workers, reused; a cancel ends its Worker at once and the next encode starts a new one', async () => {
  FakeWorker.made.length = 0;
  const pool = createPool(() => new FakeWorker('x', { hold: true }), WASM);
  const stops = Array.from({ length: 6 }, () => new AbortController());
  const runs = stops.map(s => pool.encode([new Uint8Array([1])], 1, 1, { onPicture() {}, signal: s.signal }).catch(e => String(e)));
  await new Promise(r => setTimeout(r, 10));
  assert.strictEqual(FakeWorker.made.length, WORKERS);
  stops[0]!.abort();
  assert.strictEqual(await runs[0], 'Error: cancelled');
  assert.ok(FakeWorker.made[0]!.ended);
  await new Promise(r => setTimeout(r, 10));
  assert.strictEqual(FakeWorker.made.length, WORKERS + 1, 'a waiting encode took the place');
  assert.strictEqual(pool.workers, WORKERS);
  /* one still waiting, cancelled while it waits */
  stops[5]!.abort();
  assert.strictEqual(await runs[5], 'Error: cancelled');
  pool.close();
  assert.ok(FakeWorker.made.every(w => w.ended));
});

test('a Worker that can\'t start (a CSP refusing wasm, say) fails warm(), so nothing is tried', async () => {
  const pool = createPool(() => new FakeWorker('x', { broken: true }), WASM);
  await assert.rejects(pool.warm(), /CSP refused wasm/);
  assert.strictEqual(pool.workers, 0);
});

test('the download stops reading at each file\'s pinned size, and a Cancel after the last byte still keeps nothing', async () => {
  const limits: number[] = [];
  const t = io(good);
  const fetch0 = t.page.fetch;
  t.page.fetch = async (url, signal) => { const r = await fetch0(url, signal); return { ...r, bytes: (progress, limit) => { limits.push(limit); return r.bytes(progress, limit); } }; };
  await createEncoder(t.page, SPEC).download(() => {}, stop());
  assert.deepStrictEqual(limits, [WASM.length, JS.length]);

  /* cancelled while the second file is hashed: nothing written */
  const c = io(good), ac = new AbortController();
  const sha0 = c.page.sha256;
  let hashed = 0;
  c.page.sha256 = async b => { if (++hashed === 2) ac.abort(); return sha0(b); };
  await assert.rejects(createEncoder(c.page, SPEC).download(() => {}, ac.signal), /cancelled/);
  assert.strictEqual(c.files.size, 0);
});

test('the install is all or nothing: a failed write leaves no file in place, and a half install is cleared at the next check', async () => {
  const t = io(good), enc = createEncoder(t.page, SPEC);
  const write0 = t.page.write;
  let writes = 0;
  t.page.write = async (p, b) => { if (++writes === 2) throw new Error('disk full'); return write0(p, b); };
  await assert.rejects(enc.download(() => {}, stop()), /disk full/);
  assert.strictEqual(await enc.installed(), false);
  assert.deepStrictEqual([...t.files.keys()], [], 'nothing left behind');
  /* a half install, as a crash between the two moves leaves it */
  t.files.set('encoder/test/avif-sequence.wasm', WASM.slice());
  assert.strictEqual(await enc.installed(), false, 'one file of two isn\'t installed');
  assert.deepStrictEqual([...t.files.keys()], [], 'and it\'s cleared');
  t.page.write = write0;
  await enc.download(() => {}, stop());
  assert.strictEqual(await enc.installed(), true);
  assert.deepStrictEqual([...t.files.keys()].sort(), ['encoder/test/avif-sequence.js', 'encoder/test/avif-sequence.wasm']);
});

test('installed means both files are there with their pinned SHA-256: a same-size file in place of one isn\'t, and is cleared', async () => {
  const t = io(good), enc = createEncoder(t.page, SPEC);
  await enc.download(() => {}, stop());
  assert.strictEqual(await enc.installed(), true);
  const js = t.files.get('encoder/test/avif-sequence.js')!;
  t.files.set('encoder/test/avif-sequence.js', js.map((b, i) => i ? b : b ^ 1));
  assert.strictEqual(await enc.installed(), false);
  assert.deepStrictEqual([...t.files.keys()], []);
});

test('a clean-up that fails is logged, not passed over in silence', async () => {
  const t = io(good), enc = createEncoder(t.page, SPEC);
  t.files.set('encoder/test/avif-sequence.wasm', WASM.slice());
  t.page.remove = async p => { throw new Error(`locked: ${p}`); };
  assert.strictEqual(await enc.installed(), false);
  assert.ok(t.logged.some(l => /make smaller: couldn't clear encoder\/test\/avif-sequence\.wasm: locked/.test(l)), t.logged.join(' | '));
});
