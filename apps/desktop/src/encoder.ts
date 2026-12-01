/* The AVIF encoder "Make smaller" uses, which the app doesn't ship. It's @exvanitas/avif-sequence
   (libavif and libaom in WebAssembly), downloaded only when someone asks, from one release tag through
   jsDelivr, and kept in the data folder. This app pins the version and each file's SHA-256: a file is
   checked before it's saved and again every time it's loaded, and one that doesn't match is refused.
   Nothing is fetched on its own, and nothing is tried again unless the person asks.

   It runs in module Workers made from the checked bytes (a blob: URL), so nothing outside the checked
   files runs, and the wasm is compiled from the checked bytes the Worker is handed. */

export const ENCODER = {
  version: '0.1.0',
  from: 'https://cdn.jsdelivr.net/gh/exvanitas/avif-sequence@v0.1.0/',
  repo: 'github.com/exvanitas/avif-sequence',
  folder: 'encoder/avif-sequence-0.1.0',
  files: [
    { name: 'avif-sequence.wasm', sha256: '6999cc94ff7273a71f44f51af2f39c634887f1a2504515d89ed88bbb32979818', size: 3646092 },
    { name: 'avif-sequence.js', sha256: 'e0e4a9e79d5141ac360a989de83c2c7ba4633ee159680bfc40f480269b0c0db0', size: 15925 }
  ]
};
export type EncoderSpec = { version: string; from: string; repo: string; folder: string; files: readonly { name: string; sha256: string; size: number }[] };
export const ENCODER_BYTES = ENCODER.files.reduce((s, f) => s + f.size, 0);
/* Encodes run this many at once, one per Worker, and at these settings: those of tools/avif. */
export const WORKERS = 4;
export const QUALITY = 75, SPEED = 4;

/* Why the encoder can't be used, in words for the person. */
export class EncoderProblem extends Error {
  kind: 'download' | 'mismatch' | 'changed' | 'missing' | 'load';
  constructor(kind: EncoderProblem['kind'], message: string) { super(message); this.kind = kind; }
}
export const WORDS = {
  mismatch: 'The encoder that came from cdn.jsdelivr.net isn\'t the one this app expects, so it wasn\'t kept. Nothing else changed.',
  changed: 'The encoder in your data folder isn\'t the one that was downloaded, so it wasn\'t used. Download it again to use Make smaller.',
  missing: 'The encoder isn\'t in your data folder. Download it to use Make smaller.',
  download: (why: string) => `The encoder couldn't be downloaded (${why}). Nothing was kept. Check your connection and try again.`,
  save: (why: string) => `The encoder couldn't be saved in your data folder (${why}). Nothing was kept.`,
  load: (why: string) => `The encoder couldn't start (${why}). Nothing changed.`
};

export interface WorkerLike {
  postMessage(m: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: { data: any }) => void) | null;
  onerror: ((e: { message?: string }) => void) | null;
}
/* What only a page has, so tests can hand in their own. */
export interface EncoderIO {
  /* The one request. `bytes` stops reading, and fails, as soon as there are more than `limit`. */
  fetch(url: string, signal: AbortSignal): Promise<{ ok: boolean; status: number; bytes(progress: (got: number) => void, limit: number): Promise<Uint8Array> }>;
  sha256(bytes: Uint8Array): Promise<string>;
  list(dir: string): Promise<{ name: string; size: number }[]>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  /* won't overwrite */
  move(from: string, to: string): Promise<void>;
  /* a file, or a folder and all in it */
  remove(path: string): Promise<void>;
  /* a module Worker running this script */
  worker(script: string): WorkerLike;
  /* a line for the app's log */
  log(line: string): void;
}

const why = (e: unknown) => e instanceof Error ? e.message : String(e);
/* `spec` is which encoder: this app's pinned one, or a test's. The first file is the wasm, the second
   the module that serves it. */
export function createEncoder(io: EncoderIO, spec: EncoderSpec = ENCODER) {
  const pathOf = (name: string) => `${spec.folder}/${name}`, total = spec.files.reduce((s, f) => s + f.size, 0);
  /* Where a download's files wait until both are there; then each is moved into place. */
  const INCOMING = '.incoming', incoming = (name: string) => `${spec.folder}/${INCOMING}/${name}`;
  const cancelled = () => new EncoderProblem('download', 'cancelled');
  /* Every file of this version is there, with its pinned size and SHA-256 (and checked again when it's
     loaded). Anything less, such as half an install a crash left, or a file changed after it was moved
     into place, isn't installed, and is cleared away. */
  async function installed() {
    const there = await io.list(spec.folder).catch(() => []);
    let whole = spec.files.every(f => there.some(e => e.name === f.name && e.size === f.size));
    for (const f of whole ? spec.files : []) {
      const bytes = await io.read(pathOf(f.name)).catch(() => null);
      if (!bytes || bytes.length !== f.size || await io.sha256(bytes) !== f.sha256) { whole = false; break; }
    }
    if (whole) return true;
    if (there.length) await forget();
    return false;
  }

  /* Fetches each file, reading no more than its pinned size, and checks it. Only when every file has
     passed is anything written, and then all or nothing: each to a waiting place, then each moved into
     place. A cancel, up to the last write, keeps nothing. */
  async function download(progress: (got: number, total: number) => void, signal: AbortSignal) {
    const got: Uint8Array[] = [];
    let before = 0;
    for (const f of spec.files) {
      let bytes: Uint8Array;
      try {
        const r = await io.fetch(spec.from + f.name, signal);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        bytes = await r.bytes(n => progress(before + n, total), f.size);
      } catch (e) {
        if (signal.aborted) throw cancelled();
        throw new EncoderProblem('download', WORDS.download(why(e)));
      }
      if (bytes.length !== f.size || await io.sha256(bytes) !== f.sha256) throw new EncoderProblem('mismatch', WORDS.mismatch);
      if (signal.aborted) throw cancelled();
      got.push(bytes);
      before += f.size;
    }
    try {
      await forget();
      for (const [i, f] of spec.files.entries()) {
        if (signal.aborted) throw cancelled();
        await io.write(incoming(f.name), got[i]!);
      }
      if (signal.aborted) throw cancelled();
      for (const f of spec.files) await io.move(incoming(f.name), pathOf(f.name));
      await clear(`${spec.folder}/${INCOMING}`);
    } catch (e) {
      await forget();
      if (e instanceof EncoderProblem) throw e;
      throw new EncoderProblem('download', WORDS.save(why(e)));
    }
  }

  /* The checked files, read again from the data folder. */
  async function checked() {
    const out: Uint8Array[] = [];
    for (const f of spec.files) {
      let bytes: Uint8Array;
      try { bytes = await io.read(pathOf(f.name)); } catch { throw new EncoderProblem('missing', WORDS.missing); }
      if (bytes.length !== f.size || await io.sha256(bytes) !== f.sha256) throw new EncoderProblem('changed', WORDS.changed);
      out.push(bytes);
    }
    return { wasm: out[0]!, script: new TextDecoder().decode(out[1]!) };
  }

  /* Takes away what's kept, and anything a download left waiting, so a download starts afresh. */
  async function forget() {
    for (const f of spec.files) await clear(pathOf(f.name));
    await clear(`${spec.folder}/${INCOMING}`);
  }
  /* A clean-up that fails is logged; what it leaves is cleared at the next check. */
  async function clear(path: string) {
    try { await io.remove(path); }
    catch (e) { io.log(`make smaller: couldn't clear ${path}: ${why(e)}`); }
  }

  /* Checks the files and starts a pool of Workers on them. */
  async function load() {
    const { wasm, script } = await checked();
    return createPool(() => io.worker(`${script}\nserveWorker();\n`), wasm);
  }

  return { spec, bytes: total, installed, download, load, forget };
}
export type Encoder = ReturnType<typeof createEncoder>;

/* Up to WORKERS Workers, each made when first needed and loaded with the wasm. An encode takes the
   first one free; a cancelled encode ends its Worker at once, and the next encode makes a new one. */
export function createPool(make: () => WorkerLike, wasm: Uint8Array, size = WORKERS) {
  interface Slot { w: WorkerLike; ready: Promise<void>; busy: boolean }
  const slots: Slot[] = [], waiting: (() => void)[] = [];
  let ids = 0, closed = false;

  function start(): Slot {
    const w = make();
    const slot: Slot = { w, busy: true, ready: Promise.resolve() };
    slot.ready = new Promise<void>((ok, no) => {
      w.onmessage = e => { if (e.data?.type === 'ready') ok(); else if (e.data?.type === 'error') no(new Error(e.data.message)); };
      w.onerror = e => no(new Error(e.message || 'the encoder\'s Worker failed to start'));
    });
    w.postMessage({ type: 'init', wasm: wasm.slice().buffer });
    slots.push(slot);
    return slot;
  }
  /* A Worker let go makes room for whoever waits. */
  function end(slot: Slot) { slot.w.terminate(); slots.splice(slots.indexOf(slot), 1); waiting.shift()?.(); }
  /* A free Worker: an idle one, a new one if there's room, or the next to be let go. */
  async function take(signal: AbortSignal): Promise<Slot> {
    for (;;) {
      if (closed || signal.aborted) throw new Error('cancelled');
      const idle = slots.find(s => !s.busy);
      if (idle) { idle.busy = true; return idle; }
      if (slots.length < size) return start();
      await new Promise<void>(ok => { waiting.push(ok); signal.addEventListener('abort', () => ok(), { once: true }); });
    }
  }
  function free(slot: Slot) { slot.busy = false; waiting.shift()?.(); }

  async function encode(pictures: Uint8Array[], width: number, height: number, o: { onPicture(done: number): void; signal: AbortSignal; quality?: number; speed?: number }) {
    const slot = await take(o.signal);
    let settled = false;
    try {
      await slot.ready;
      return await new Promise<Uint8Array>((ok, no) => {
        const id = ++ids;
        const stop = () => { if (settled) return; settled = true; end(slot); no(new Error('cancelled')); };
        o.signal.addEventListener('abort', stop, { once: true });
        if (o.signal.aborted) return stop();
        slot.w.onmessage = e => {
          const m = e.data;
          if (!m || m.id !== id || settled) return;
          if (m.type === 'progress') o.onPicture(m.done);
          else if (m.type === 'done') { settled = true; ok(new Uint8Array(m.avif)); }
          else if (m.type === 'error') { settled = true; no(new Error(m.message)); }
        };
        slot.w.onerror = e => { if (settled) return; settled = true; end(slot); no(new Error(e.message || 'the encoder\'s Worker stopped')); };
        const buffers = pictures.map(p => p.slice().buffer);
        slot.w.postMessage({ type: 'encode', id, pictures: buffers, width, height, options: { quality: o.quality ?? QUALITY, speed: o.speed ?? SPEED } }, buffers);
      });
    } catch (e) {
      if (!settled && slots.includes(slot)) end(slot); /* a Worker that never got ready */
      throw e;
    } finally {
      if (slots.includes(slot)) free(slot);
    }
  }
  /* One Worker started and loaded, so an encoder that can't run says so before any pose is tried. */
  async function warm() {
    const stop = new AbortController(), slot = await take(stop.signal);
    try { await slot.ready; }
    catch (e) { end(slot); throw e; }
    free(slot);
  }
  /* Ends every Worker. */
  function close() { closed = true; for (const s of [...slots]) end(s); for (const ok of waiting.splice(0)) ok(); }
  return { encode, warm, close, get workers() { return slots.length; } };
}
export type Pool = ReturnType<typeof createPool>;
