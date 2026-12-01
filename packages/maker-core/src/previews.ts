/* Format 3 in the Maker. A pose keeps its AVIF: its frames are {at, bb} (a picture of the AVIF) or
   {src, bb} (a picture of its own), and the Maker edits them as they are. Boxes, lift, speed, scale,
   order and removal change those fields; a picture added or replaced is a frame of its own beside the
   rest. Nothing is ever re-encoded, and a copy carries the pose whole, AVIF and all.
   The Maker decodes an AVIF only to show it: each {at} frame gets a preview `src` in memory, which the
   writer never writes. A pose that can't be shown (its bytes turned off, or a page that can't decode
   AVIF) stays as it is, AVIF kept, and is saved as it was. */
import type { Buddy, Pose, PoseKey } from '@buddies/buddy-file';

/* The decode, which only a page has, through its gate: an AVIF's pictures as data URLs to show, in
   order. `passedOnly`: only bytes that have played here before. */
export type AvifPictures = (bytes: Uint8Array, passedOnly: boolean) => Promise<string[]>;

declare function atob(s: string): string;
const bytesOf = (dataUrl: string) => { const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
export const animated = (b: Pick<Buddy, 'poses'>) => Object.values(b.poses).some(p => p && p.anim);
const shown = (p: Pose) => p.frames.every(f => f.at === undefined || f.src !== '');

export function createPreviews(pictures: AvifPictures) {
  return {
    animated,
    /* Gives each {at} frame of hers its preview, in place. Says which poses couldn't be shown, and why. */
    async show(b: Buddy, o: { passedOnly?: boolean } = {}): Promise<{ key: PoseKey; why: string }[]> {
      const failed: { key: PoseKey; why: string }[] = [];
      for (const [key, p] of Object.entries(b.poses) as [PoseKey, Pose][]) {
        if (!p.anim || shown(p)) continue;
        try {
          const pics = await pictures(bytesOf(p.anim.src), !!o.passedOnly);
          for (const f of p.frames) if (f.at !== undefined) f.src = pics[f.at] ?? '';
        } catch (e) { failed.push({ key, why: e instanceof Error ? e.message : String(e) }); }
      }
      return failed;
    }
  };
}
export type Previews = ReturnType<typeof createPreviews>;
/* For a host with no page to decode in: nothing is shown, and everything is kept as it is. */
export const noPreviews = () => createPreviews(async () => { throw new Error('this page can\'t show animated poses'); });
