/* Format 3 poses: an animated AVIF, decoded in this page's renderer with the browser's own decoder
   (ImageDecoder, from WebCodecs), never anywhere else, as a PNG or WebP is by an <img>. The header walk
   goes first, so a decoder never sees one that's too big; each picture is checked against it as it
   comes; and a decode has DECODE_MS for the whole pose. A decode that fails, for any reason, leaves
   that pose out for the run, where it's drawn: nothing about it is kept, so the next run tries again. */
import { AvifProblem, avifHeader } from '@buddies/buddy-file';

export const DECODE_MS = 2000;

/* Can this page decode animated AVIF at all? Safari can't yet; Chromium (WebView2) and Firefox can. */
export async function canDecodeAvif() {
  const D = (globalThis as { ImageDecoder?: typeof ImageDecoder }).ImageDecoder;
  return !!D && await D.isTypeSupported('image/avif').catch(() => false);
}

/* Every picture of an AVIF in order, from its first, as bitmaps ready to draw. Throws, with a reason,
   on anything that isn't what the header walk said or takes longer than `ms`. `each` hears each picture
   as it's ready, so the first can show before the last is done. */
export async function decodeAvif(bytes: Uint8Array, ms = DECODE_MS, each: (i: number, b: ImageBitmap) => void = () => {}, signal?: AbortSignal): Promise<ImageBitmap[]> {
  let h;
  try { h = avifHeader(bytes); } catch (e) { throw new Error(e instanceof AvifProblem ? `${e.code}: ${e.message}` : String(e)); }
  if (!await canDecodeAvif()) throw new Error('this page can\'t decode AVIF');
  const decoder = new ImageDecoder({ data: bytes.slice(), type: 'image/avif', preferAnimation: true });
  const out: ImageBitmap[] = [];
  /* the frame in hand: closed by whoever ends the decode, a timeout or a cancel included */
  let timer: ReturnType<typeof setTimeout> | undefined, over = false, current: VideoFrame | null = null;
  const end = () => { over = true; current?.close(); };
  const late = new Promise<never>((_, fail) => { timer = setTimeout(() => { end(); fail(new Error(`took more than ${ms} ms`)); }, ms); });
  const stopped = new Promise<never>((_, fail) => { signal?.addEventListener('abort', () => { end(); fail(new Error('cancelled')); }, { once: true }); });
  if (signal?.aborted) { decoder.close(); clearTimeout(timer); throw new Error('cancelled'); }
  const work = (async () => {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track) throw new Error('has no picture track');
    await decoder.completed;
    if (track.frameCount !== h.frames) throw new Error(`the decoder found ${track.frameCount} pictures, the header ${h.frames}`);
    for (let i = 0; i < h.frames && !over; i++) {
      const { image } = await decoder.decode({ frameIndex: i, completeFramesOnly: true });
      if (over) { image.close(); break; }
      current = image;
      try {
        if (image.displayWidth !== h.width || image.displayHeight !== h.height) throw new Error(`picture ${i + 1} is ${image.displayWidth} x ${image.displayHeight}, not ${h.width} x ${h.height}`);
        const b = await createImageBitmap(image);
        if (over) { b.close(); break; }
        out.push(b); each(i, b);
      } finally { image.close(); current = null; }
    }
    return out;
  })();
  try { return await Promise.race([work, late, stopped]); }
  catch (e) { for (const b of out) b.close(); throw e; }
  finally { clearTimeout(timer); decoder.close(); }
}

/* One decode at a time on a page, whoever asks: the view's cache, the Maker's previews. Each waits its
   turn, then runs as decodeAvif does, whatever the one before it did. One whose signal aborts while it
   waits leaves the queue at once, and one that aborts while it runs is stopped by decodeAvif. */
export function createDecoder(decode: typeof decodeAvif = decodeAvif) {
  const waiting: (() => void)[] = [];
  let running = 0;
  const pump = () => { if (running) return; const next = waiting.shift(); if (next) next(); };
  const queued: typeof decodeAvif = (bytes, ms = DECODE_MS, each, signal) => new Promise<ImageBitmap[]>((done, fail) => {
    const start = () => {
      running++;
      decode(bytes, ms, each, signal).then(done, fail).finally(() => { running--; pump(); });
    };
    if (signal?.aborted) { fail(new Error('cancelled')); return; }
    signal?.addEventListener('abort', () => { const i = waiting.indexOf(start); if (i >= 0) { waiting.splice(i, 1); fail(new Error('cancelled')); } }, { once: true });
    waiting.push(start); pump();
  });
  /* what's running and waiting, for tests */
  return Object.defineProperties(queued as typeof decodeAvif & { readonly running: number; readonly waiting: number }, {
    running: { get: () => running }, waiting: { get: () => waiting.length }
  });
}

/* A format 3 frame as the engine draws it: its pose's AVIF, by the name the host gave it (ending in
   .avif), and which picture, after a #. Anything else is a picture of its own. */
export const avifFrame = (src: string | null | undefined) => {
  const m = src ? /^(.+\.avif)#(\d+)$/.exec(src) : null;
  return m ? { key: m[1]!, at: Number(m[2]) } : null;
};

/* Decoded poses kept ready to draw, about CACHE_BYTES of them: a big drawn buddy's poses are 1 to 20 MB
   each, so a dozen or so stay warm. A pose is decoded whole, in order, the first time it's wanted, one
   pose at a time per page, and its pictures arrive one by one. Before a decode starts, its whole size
   (from the header walk) is reserved against the budget, so what's decoding counts too. Poses on show
   are never let go; past the budget, the one used longest ago goes first. A pose that isn't wanted any
   more (she was dismissed, or moved on) has its decode cancelled, or taken off the queue. A decode
   that fails partway lets go of every picture it made, and that pose isn't tried again on this page.
   `bytes` gets an AVIF's bytes by its name. */
export const CACHE_BYTES = 64 * 1024 * 1024;
interface Entry { pics: ImageBitmap[]; size: number; used: number; state: 'queued' | 'decoding' | 'done'; stop: AbortController | null }
export function createAvifCache(bytes: (key: string) => Promise<Uint8Array>, o: { budget?: number; note?: (line: string) => void; decode?: typeof decodeAvif; header?: (b: Uint8Array) => { width: number; height: number; frames: number }; failed?: (key: string) => void } = {}) {
  const budget = o.budget ?? CACHE_BYTES, note = o.note ?? (() => {}), decode = o.decode ?? decodeAvif, header = o.header ?? avifHeader;
  const kept = new Map<string, Entry>(), heard = new Set<() => void>(), failed = new Set<string>(), seen = new Set<string>();
  let pinned = new Set<string>(), clock = 0, total = 0, busy = false;
  function drop(key: string, e: Entry) {
    for (const b of e.pics) b.close();
    e.pics = []; total -= e.size; e.size = 0; kept.delete(key);
  }
  function evict() {
    if (total <= budget) return;
    for (const [key, e] of [...kept].sort((a, b) => a[1].used - b[1].used)) {
      if (total <= budget) break;
      if (pinned.has(key) || e.state !== 'done') continue;
      drop(key, e);
    }
  }
  /* the next queued pose, the one wanted most recently first */
  async function next() {
    if (busy) return;
    const queued = [...kept].filter(([, e]) => e.state === 'queued').sort((a, b) => b[1].used - a[1].used)[0];
    if (!queued) return;
    const [key, e] = queued;
    busy = true; e.state = 'decoding'; e.stop = new AbortController();
    const t0 = performance.now();
    try {
      const b = await bytes(key);
      if (e.stop.signal.aborted) throw new Error('cancelled');
      const h = header(b);
      /* the whole pose, reserved before a picture is made */
      e.size = h.width * h.height * 4 * h.frames; total += e.size; evict();
      await decode(b, DECODE_MS, (i, pic) => { if (kept.get(key) !== e) { pic.close(); return; } e.pics[i] = pic; for (const f of heard) f(); }, e.stop.signal);
      e.state = 'done'; e.stop = null; evict();
      /* said once per pose per page: that it plays here, and how long it took */
      if (!seen.has(key)) { seen.add(key); note(`avif ${key} decoded: ${h.frames} pictures in ${Math.round(performance.now() - t0)} ms`); }
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      if (kept.get(key) === e) drop(key, e);
      if (why !== 'cancelled') { failed.add(key); note(`avif ${key} couldn't be drawn: ${why}`); o.failed?.(key); }
    } finally { busy = false; void next(); }
  }
  return {
    /* The picture if it's ready, else null, and its pose is queued to decode if it isn't yet. */
    get(key: string, at: number): ImageBitmap | null {
      if (failed.has(key)) return null;
      let e = kept.get(key);
      if (!e) { e = { pics: [], size: 0, used: 0, state: 'queued', stop: null }; kept.set(key, e); queueMicrotask(() => void next()); }
      e.used = ++clock;
      /* a frame past what it holds can never be drawn: a failure, as a decode's is, so the pose falls back */
      if (e.state === 'done' && at >= e.pics.length) {
        note(`avif ${key} couldn't be drawn: picture ${at + 1} asked for, it holds ${e.pics.length}`);
        drop(key, e); failed.add(key);
        queueMicrotask(() => o.failed?.(key));
        return null;
      }
      return e.pics[at] ?? null;
    },
    /* Called as each picture arrives. */
    listen(f: () => void) { heard.add(f); },
    /* The poses on show or wanted now: kept whatever the budget. Any other still queued or decoding
       is cancelled. */
    pin(keys: Set<string>) {
      pinned = keys;
      for (const [key, e] of [...kept]) {
        if (keys.has(key) || e.state === 'done') continue;
        if (e.state === 'decoding') e.stop!.abort();
        drop(key, e);
      }
      evict();
    },
    /* Lets these go now, decoded or decoding, whatever the budget: no buddy on show uses them. */
    drop(keys: Iterable<string>) {
      for (const key of keys) { const e = kept.get(key); if (!e || pinned.has(key)) continue; if (e.state === 'decoding') e.stop!.abort(); drop(key, e); }
    },
    get bytes() { return total; },
    has: (key: string) => kept.has(key),
    /* this page couldn't decode it */
    broken: (key: string) => failed.has(key),
    /* how many decodes are running: at most one */
    get decoding() { return [...kept.values()].filter(e => e.state === 'decoding').length; }
  };
}
export type AvifCache = ReturnType<typeof createAvifCache>;

/* The Maker shows an AVIF's pictures as pictures: WebP data URLs at quality 0.92, as ordinary buddies'
   pictures are kept. They're only shown: the Maker saves her AVIF as it came. A big pose may take a
   while, and nothing is drawn meanwhile, so it has longer than playback's 2 s. */
export const MAKER_WEBP = 0.92;
export async function avifPictures(bytes: Uint8Array, decode: typeof decodeAvif = decodeAvif, ms = DECODE_MS * 5, signal?: AbortSignal): Promise<string[]> {
  const pics = await decode(bytes, ms, undefined, signal);
  try {
    return pics.map(p => {
      const c = document.createElement('canvas'); c.width = p.width; c.height = p.height;
      c.getContext('2d')!.drawImage(p, 0, 0);
      return c.toDataURL('image/webp', MAKER_WEBP);
    });
  } finally { for (const p of pics) p.close(); }
}
