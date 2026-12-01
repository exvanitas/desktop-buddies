/* Format 3 in the Maker. A pose keeps its AVIF: its frames are {at, bb} (a picture of the AVIF) or
   {src, bb} (a picture of its own), and the Maker edits them as they are. Boxes, lift, speed, scale,
   order and removal change those fields; a picture added or replaced is a frame of its own beside the
   rest. Nothing is ever re-encoded, and a copy carries the pose whole, AVIF and all.
   The Maker decodes an AVIF only to show it: each {at} frame gets a preview `src` in memory, which the
   writer never writes. A pose that can't be shown (a decode that failed or ran out of time, or a page
   that can't decode AVIF) stays as it is, AVIF kept, and is saved as it was. */
import type { Buddy, Pose, PoseKey } from '@buddies/buddy-file';

/* The decode, which only a page has: an AVIF's pictures as data URLs to show, in order. `signal`: it
   isn't wanted any more, queued or running. */
export type AvifPictures = (bytes: Uint8Array, signal?: AbortSignal) => Promise<string[]>;

declare function atob(s: string): string;
const bytesOf = (dataUrl: string) => { const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
export const animated = (b: Pick<Buddy, 'poses'>) => Object.values(b.poses).some(p => p && p.anim);
const shown = (p: Pose) => p.frames.every(f => f.at === undefined || f.src !== '');

export function createPreviews(pictures: AvifPictures) {
  /* One decode per AVIF at a time, whoever asks: the same data URL is the same bytes, converted once
     and decoded once for everyone waiting on it. It's cancelled once nobody wants it any more. */
  const flying = new Map<string, { done: Promise<string[]>; users: number; stop: AbortController }>();
  function shared(src: string, signal?: AbortSignal): Promise<string[]> {
    let f = flying.get(src);
    if (!f) {
      const stop = new AbortController(), entry = { done: Promise.resolve<string[]>([]), users: 0, stop };
      entry.done = pictures(bytesOf(src), stop.signal).finally(() => { if (flying.get(src) === entry) flying.delete(src); });
      entry.done.catch(() => {}); /* each user hears it; one cancelled before it listened mustn't leave it unheard */
      flying.set(src, f = entry);
    }
    const mine = f;
    mine.users++;
    return new Promise<string[]>((done, fail) => {
      let over = false;
      const leave = () => { if (over) return; over = true; if (--mine.users === 0) { mine.stop.abort(); if (flying.get(src) === mine) flying.delete(src); } };
      signal?.addEventListener('abort', () => { leave(); fail(new Error('cancelled')); }, { once: true });
      if (signal?.aborted) { leave(); fail(new Error('cancelled')); return; }
      mine.done.then(x => { leave(); done(x); }, e => { leave(); fail(e); });
    });
  }
  return {
    animated,
    /* Gives each {at} frame of hers its preview, in place. Says which poses couldn't be shown, and why.
       `signal`: she isn't wanted any more; it stops, and what's still to decode for her is let go. */
    async show(b: Buddy, signal?: AbortSignal): Promise<{ key: PoseKey; why: string }[]> {
      const failed: { key: PoseKey; why: string }[] = [];
      for (const [key, p] of Object.entries(b.poses) as [PoseKey, Pose][]) {
        if (signal?.aborted) break;
        if (!p.anim || shown(p)) continue;
        try {
          const pics = await shared(p.anim.src, signal);
          if (pics.length !== p.anim.n) throw new Error(`it holds ${pics.length} pictures, not the ${p.anim.n} it says`);
          for (const f of p.frames) if (f.at !== undefined) f.src = pics[f.at]!;
        } catch (e) { if (!signal?.aborted) failed.push({ key, why: e instanceof Error ? e.message : String(e) }); }
      }
      return failed;
    },
    /* how many AVIFs are being decoded or wait to be, for tests */
    get flying() { return flying.size; }
  };
}
export type Previews = ReturnType<typeof createPreviews>;
/* For a host with no page to decode in: nothing is shown, and everything is kept as it is. */
export const noPreviews = () => createPreviews(async () => { throw new Error('this page can\'t show animated poses'); });
