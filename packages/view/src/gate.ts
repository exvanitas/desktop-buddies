/* The one gate every AVIF decode goes through, on every page: an overlay vetting or playing, the app's
   Maker (import, Edit, open alike), the web Maker. Its rules:
     1. the hash is of the bytes actually read, never a file's name;
     2. a failed hash is never decoded;
     3. bytes not passed yet are decoded inside a marker: written before, cleared after, played or not,
        and then the pass is reported. A marker left by a decode that never ended turns those bytes off
        at the next start (apps/desktop/src/vetting.ts; the web Maker's own store below);
     4. passed bytes decode with no marker: they've played in this decoder before, and a marker around
        every playback decode would turn a shutdown mid-pose into a failure;
     5. one decode at a time on the page, vetting and playback alike.
   Where the sets and the marker live is the store's: the app's data folder, or the web Maker's
   localStorage. */
import { DECODE_MS, decodeAvif } from './anim';

export interface GateSets { failed: ReadonlySet<string>; passed: ReadonlySet<string> }
export interface GateStore {
  sets(): Promise<GateSets>;
  /* throws if the marker can't be written: then nothing is decoded */
  mark(hash: string): Promise<void>;
  unmark(): Promise<void>;
  pass(hash: string): Promise<void> | void;
}
export class Refused extends Error {}

/* The library's name for these bytes: the first 16 bytes of their SHA-256 in hex, and .avif. */
export async function avifHash(bytes: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>), 0, 16);
  return [...d].map(x => x.toString(16).padStart(2, '0')).join('') + '.avif';
}

export function createGate(store: GateStore, o: { decode?: typeof decodeAvif; note?: (line: string) => void } = {}) {
  const decode = o.decode ?? decodeAvif, note = o.note ?? (() => {});
  let turn: Promise<unknown> = Promise.resolve();
  /* `passedOnly`: decode only bytes already passed, never a first decode (the web Maker's start) */
  async function through(bytes: Uint8Array, ms: number, each: ((i: number, b: ImageBitmap) => void) | undefined, signal: AbortSignal | undefined, passedOnly: boolean) {
    if (signal?.aborted) throw new Error('cancelled');
    const hash = await avifHash(bytes), sets = await store.sets();
    if (sets.failed.has(hash)) throw new Refused(`${hash} is turned off: it was being decoded when the app last stopped`);
    if (sets.passed.has(hash)) return decode(bytes, ms, each, signal);
    if (passedOnly) throw new Refused(`${hash} hasn't been played here yet`);
    try { await store.mark(hash); } catch (e) { throw new Refused(`not decoded: no marker could be written: ${e}`); }
    let pics: ImageBitmap[];
    try { pics = await decode(bytes, ms, each, signal); }
    finally { await store.unmark().catch(e => note(`gate: couldn't clear the marker for ${hash}: ${e}`)); }
    await store.pass(hash);
    return pics;
  }
  function queued(bytes: Uint8Array, ms: number, each?: (i: number, b: ImageBitmap) => void, signal?: AbortSignal, passedOnly = false) {
    const run = () => through(bytes, ms, each, signal, passedOnly);
    const p = turn.then(run, run);
    turn = p.catch(() => {});
    return p;
  }
  return {
    /* decodeAvif's shape, so it stands in for it anywhere */
    decode: ((bytes: Uint8Array, ms = DECODE_MS, each?: (i: number, b: ImageBitmap) => void, signal?: AbortSignal) => queued(bytes, ms, each, signal)) as typeof decodeAvif,
    passedOnly: ((bytes: Uint8Array, ms = DECODE_MS, each?: (i: number, b: ImageBitmap) => void, signal?: AbortSignal) => queued(bytes, ms, each, signal, true)) as typeof decodeAvif
  };
}
export type Gate = ReturnType<typeof createGate>;

/* The web Maker's store: its sets and its one marker in localStorage. `recover` at its start: a marker
   left is bytes that never finished decoding, turned off; written before the marker goes, so a stop
   between does it again and no harm. `retry` takes hashes out of failed. */
export const VETTING_KEY = 'desktop-buddies-vetting', MARKER_KEY = 'desktop-buddies-decoding';
export function localGateStore(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  const read = (): { failed: string[]; passed: string[] } => {
    try { const v = JSON.parse(storage.getItem(VETTING_KEY) ?? '{}'); return { failed: Array.isArray(v.failed) ? v.failed : [], passed: Array.isArray(v.passed) ? v.passed : [] }; }
    catch { return { failed: [], passed: [] }; }
  };
  const write = (v: { failed: string[]; passed: string[] }) => storage.setItem(VETTING_KEY, JSON.stringify(v));
  return {
    async sets() { const v = read(), m = storage.getItem(MARKER_KEY); return { failed: new Set([...v.failed, ...(m ? [m] : [])]), passed: new Set(v.passed) }; },
    async mark(hash: string) { storage.setItem(MARKER_KEY, hash); },
    async unmark() { storage.removeItem(MARKER_KEY); },
    pass(hash: string) { const v = read(); if (!v.passed.includes(hash)) { v.passed.push(hash); write(v); } },
    recover() {
      const m = storage.getItem(MARKER_KEY);
      if (!m) return null;
      const v = read();
      if (!v.failed.includes(m)) v.failed.push(m);
      v.passed = v.passed.filter(h => h !== m);
      write(v); storage.removeItem(MARKER_KEY);
      return m;
    },
    failed: () => read().failed,
    retry(hashes: string[]) { const v = read(); v.failed = v.failed.filter(h => !hashes.includes(h)); write(v); }
  };
}
