/* What only a real page has for "Make smaller": fetching and checking the encoder, the data folder,
   Workers from checked bytes, and Chromium's own decoder (ImageDecoder) for straight RGBA. A canvas
   would premultiply, and lose colour where alpha is low, so pictures are copied out of the decoded
   frames as they are. */
import { avifHeader } from '@buddies/buddy-file';
import type { Pixels, SmallerDeps } from '@buddies/maker-core';
import { DECODE_MS, avifPictures, type decodeAvif } from '@buddies/view/anim';
import type { EncoderIO, Pool, WorkerLike } from './encoder';
import type { Shell } from './shell';

/* How long one decode for Make smaller may take: a whole pose, every picture. */
export const READ_MS = 30000;

export function encoderIO(shell: Shell): EncoderIO {
  return {
    async fetch(url, signal) {
      /* No redirect is followed, so nothing outside the pinned folder is ever asked for. */
      const r = await fetch(url, { signal, redirect: 'error', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      return {
        ok: r.ok, status: r.status,
        async bytes(progress, limit) {
          const over = () => new Error(`it sent more than the ${limit} bytes expected`);
          if (!r.body) { const all = new Uint8Array(await r.arrayBuffer()); if (all.length > limit) throw over(); return all; }
          const parts: Uint8Array[] = [], reader = r.body.getReader();
          let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            got += value.length;
            if (got > limit) { await reader.cancel().catch(() => {}); throw over(); }
            parts.push(value); progress(got);
          }
          const out = new Uint8Array(got);
          let at = 0;
          for (const p of parts) { out.set(p, at); at += p.length; }
          return out;
        }
      };
    },
    async sha256(bytes) {
      const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice()));
      return [...d].map(b => b.toString(16).padStart(2, '0')).join('');
    },
    list: dir => shell.dataList(dir),
    move: (from, to) => shell.dataMove(from, to),
    log: line => { void shell.log(line); },
    read: path => shell.dataRead(path),
    write: (path, bytes) => shell.dataWrite(path, bytes),
    remove: path => shell.dataDelete(path),
    worker(script) {
      const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
      const w = new Worker(url, { type: 'module', name: 'avif-sequence' });
      /* The Worker has its script once it's running; the URL isn't needed after that. */
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return w as unknown as WorkerLike;
    }
  };
}

/* Every frame of an image as straight RGBA, through ImageDecoder, within READ_MS, with its colours turned
   into sRGB as the app shows it: a picture with its own colour profile looks as it does in an <img>. */
async function framesOf(bytes: Uint8Array, type: string, signal: AbortSignal, expect?: { frames: number; width: number; height: number }): Promise<Pixels[]> {
  const D = (globalThis as { ImageDecoder?: typeof ImageDecoder }).ImageDecoder;
  if (!D) throw new Error('this page can\'t decode pictures');
  const decoder = new D({ data: bytes.slice(), type, colorSpaceConversion: 'default' });
  let timer: ReturnType<typeof setTimeout> | undefined, over = false;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => { over = true; no(new Error(`reading it took more than ${READ_MS / 1000} s`)); }, READ_MS); });
  const stopped = new Promise<never>((_, no) => { signal.addEventListener('abort', () => { over = true; no(new Error('cancelled')); }, { once: true }); });
  const work = (async () => {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track) throw new Error('it has no pictures');
    await decoder.completed;
    const n = expect ? expect.frames : 1;
    if (expect && track.frameCount !== expect.frames) throw new Error(`the decoder found ${track.frameCount} pictures, the header ${expect.frames}`);
    const out: Pixels[] = [];
    for (let i = 0; i < n && !over; i++) {
      const { image } = await decoder.decode({ frameIndex: i, completeFramesOnly: true });
      try {
        const width = image.displayWidth, height = image.displayHeight;
        if (expect && (width !== expect.width || height !== expect.height)) throw new Error(`picture ${i + 1} is ${width} x ${height}, not ${expect.width} x ${expect.height}`);
        const data = new Uint8Array(width * height * 4);
        await image.copyTo(data, { format: 'RGBA', colorSpace: 'srgb' });
        out.push({ width, height, data });
      } finally { image.close(); }
    }
    return out;
  })();
  try { return await Promise.race([work, late, stopped]); }
  finally { clearTimeout(timer); decoder.close(); }
}

/* One decode at a time for Make smaller, whoever asks. */
function serial() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(f: () => Promise<T>) => { const run = last.then(f, f); last = run.catch(() => {}); return run; };
}

/* SmallerDeps on this page: decodes one at a time, encodes on the pool, and plays the result back with
   the page's own AVIF decode, as the Maker's previews do, but within half the overlay's budget, so a pose
   the Maker keeps is one the desktop will play. */
export function smallerDeps(pool: Pool, decode: typeof decodeAvif): SmallerDeps {
  const one = serial();
  return {
    avifPixels: (bytes, signal) => one(() => { const h = avifHeader(bytes); return framesOf(bytes, 'image/avif', signal, h); }),
    pixels: (src, signal) => one(async () => {
      const type = src.slice(5, src.indexOf(';')), bin = atob(src.slice(src.indexOf(',') + 1)), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return (await framesOf(bytes, type, signal))[0]!;
    }),
    encode: (pictures, width, height, o) => pool.encode(pictures, width, height, o),
    playBack: (bytes, signal) => avifPictures(bytes, decode, DECODE_MS / 2, signal)
  };
}
