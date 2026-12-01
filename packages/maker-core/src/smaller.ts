/* "Make smaller": a buddy's poses turned into animated AVIF (format 3), as tools/avif does it. Each pose's
   distinct pictures go into one AVIF, once each, in the order the pose first uses them; its frames keep
   their boxes and point into it with `at`, and `fps` stays the clock, so every frame shows what it
   showed before, for as long. A pose that already has an AVIF but also pictures of its own is re-packed
   into one AVIF of all its pictures, so those AVIF pictures are encoded a second time.

   A pose stays exactly as it was when AVIF can't hold it or gains nothing: fewer than two pictures, an
   animated picture, pictures of different sizes, past the caps, a decode or an encode that failed, an
   AVIF that doesn't pass the header walk, one that would leave her file no smaller, one that looks too
   different from her pictures as the app shows them (MIN_DB), or one that doesn't play back within half
   the overlay's budget. Nothing changes until every pose is done; a cancel changes nothing at all. A pose
   edited while it was being made stays as it is now. And if her whole file, with every pose that came
   out smaller, wouldn't be one this app can read, nothing changes.

   The page does the work it alone can do (decoding to straight sRGB RGBA as the app shows pictures,
   encoding in Workers, playing the result back) through SmallerDeps. This file decides and keeps count. */
import { AVIF_CAPS, AvifProblem, LIMIT, avifHeader, imageHeader, read, unpack, write, type Buddy, type ContentBox, type Frame, type Pose, type PoseKey } from '@buddies/buddy-file';

/* Straight (not premultiplied) RGBA, in sRGB. */
export interface Pixels { width: number; height: number; data: Uint8Array }

export interface SmallerDeps {
  /* every picture of an AVIF, in order */
  avifPixels(bytes: Uint8Array, signal: AbortSignal): Promise<Pixels[]>;
  /* a picture of its own, from its data URL, with its colours as the app shows it */
  pixels(src: string, signal: AbortSignal): Promise<Pixels>;
  /* the pictures as one animated AVIF; `onPicture` after each */
  encode(pictures: Uint8Array[], width: number, height: number, o: { onPicture(done: number): void; signal: AbortSignal }): Promise<Uint8Array>;
  /* the new AVIF played back as the desktop would, within its budget: one picture to show per picture */
  playBack(bytes: Uint8Array, signal: AbortSignal): Promise<string[]>;
}

/* The worst a picture may come back, in dB of PSNR (colour weighted by alpha, and alpha): tools/avif at
   quality 75 gives 39 to 45 dB on drawn art, so 30 is far below anything it does to a picture. */
export const MIN_DB = 30;

/* What the person sees of each pose as it goes. `before` and `after` are what the pose adds to her file. */
export type PoseState = 'waiting' | 'reading' | 'encoding' | 'checking' | 'smaller' | 'kept';
/* `again`: some of its pictures are already in an AVIF, so they're encoded a second time, a little softer. */
export interface PoseNote { key: PoseKey; pictures: number; before: number; again: boolean; state: PoseState; done: number; after?: number; why?: string }

/* One distinct picture of a pose: a picture of its AVIF, or one of its own. */
type Picture = { at: number } | { src: string };
/* A frame as the plan found it, to tell whether it was edited meanwhile. */
interface Snap { src: string; at?: number; bb: ContentBox }
interface Job { key: PoseKey; pose: Pose; snap: Snap[]; pictures: Picture[]; slot: number[]; before: number }
/* What a finished pose becomes: its AVIF and its frames, for the pose as the plan found it. */
export interface Made { key: PoseKey; snap: Snap[]; anim: { src: string; n: number }; frames: Frame[] }

declare function atob(s: string): string;
export const bytesOf = (dataUrl: string) => { const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
function base64(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return (globalThis as unknown as { btoa(s: string): string }).btoa(s);
}
const why = (e: unknown) => e instanceof Error ? e.message : String(e);
const own = (f: Frame) => f.at === undefined;
export const CANCELLED = 'cancelled';
const go = (signal: AbortSignal) => { if (signal.aborted) throw new Error(CANCELLED); };
const snapOf = (f: Frame): Snap => ({ src: own(f) ? f.src : '', ...own(f) ? {} : { at: f.at }, bb: { ...f.bb } });
const sameBox = (a: ContentBox, b: ContentBox) => a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;
/* The pose's frames are still those the plan read: the same pictures, boxes and order. */
const unchanged = (p: Pose | undefined, snap: Snap[]) => !!p && p.frames.length === snap.length && p.frames.every((f, i) => {
  const s = snap[i]!;
  return f.at === s.at && (s.at !== undefined || f.src === s.src) && sameBox(f.bb, s.bb);
});
/* What a pose adds to her file: its part of what save writes, the same around any pose. */
const STUB: Frame = { src: '', bb: { x0: 0, y0: 0, x1: 1, y1: 1 } };
export const poseSize = (key: PoseKey, p: Pose) => write({ base: STUB, poses: { [key]: p } }).length;

/* The poses that could be made smaller, and why each other pose with frames can't. Nothing is decoded:
   sizes come from the headers. */
export function smallerPlan(b: Pick<Buddy, 'poses'>) {
  const jobs: Job[] = [], skipped: { key: PoseKey; why: string }[] = [];
  for (const [key, pose] of Object.entries(b.poses) as [PoseKey, Pose][]) {
    if (!pose || !pose.frames.length) continue;
    if (pose.anim && pose.frames.every(f => !own(f))) continue; /* already one AVIF */
    const ids: string[] = [], pictures: Picture[] = [], slot: number[] = [];
    for (const f of pose.frames) {
      const id = own(f) ? 's' + f.src : 'a' + f.at;
      let i = ids.indexOf(id);
      if (i < 0) { i = ids.push(id) - 1; pictures.push(own(f) ? { src: f.src } : { at: f.at! }); }
      slot.push(i);
    }
    const no = (w: string) => { skipped.push({ key, why: w }); };
    if (pictures.length < 2) { no('it has one picture'); continue; }
    let size: [number, number] | null = null, bad: string | null = null;
    for (const p of pictures) {
      let w: number, h: number;
      try {
        if ('src' in p) { const hd = imageHeader(bytesOf(p.src)); if (hd.frames > 1) { bad = 'a picture of it is animated'; break; } w = hd.width; h = hd.height; }
        else { const hd = avifHeader(bytesOf(pose.anim!.src)); w = hd.width; h = hd.height; }
      } catch (e) { bad = `a picture can't be read: ${why(e)}`; break; }
      if (!size) size = [w, h];
      else if (size[0] !== w || size[1] !== h) { bad = 'its pictures are different sizes'; break; }
    }
    if (bad) { no(bad); continue; }
    const [w, h] = size!;
    if (w > AVIF_CAPS.side || h > AVIF_CAPS.side) { no('its pictures are too big for AVIF here'); continue; }
    if (w * h * pictures.length > AVIF_CAPS.pixels) { no('it has too many pixels for one AVIF'); continue; }
    jobs.push({ key, pose, snap: pose.frames.map(snapOf), pictures, slot, before: poseSize(key, pose) });
  }
  return { jobs, skipped };
}

/* Her file's size in bytes, as it would be saved now. */
export const fileSize = (b: Buddy) => write(b).length;

const psnr = (mse: number) => mse === 0 ? 99 : 10 * Math.log10(255 * 255 / mse);
/* The worst of colour (weighted by alpha, as colour under a clear pixel doesn't show) and alpha. */
export function likeness(a: Pixels, b: Pixels) {
  let ec = 0, ea = 0;
  const n = a.width * a.height, x = a.data, y = b.data;
  for (let j = 0; j < n; j++) {
    const a0 = x[4 * j + 3]!, a1 = y[4 * j + 3]!, da = a0 - a1;
    ea += da * da;
    for (let k = 0; k < 3; k++) { const d = (x[4 * j + k]! * a0 - y[4 * j + k]! * a1) / 255; ec += d * d; }
  }
  return Math.min(psnr(ec / (3 * n)), psnr(ea / n));
}

export interface SmallerRun {
  notes: PoseNote[];
  /* Runs every pose, `concurrency` at a time, and resolves with what each became. Rejects only when
     cancelled. */
  done: Promise<Made[]>;
}

/* Turns her poses into AVIF, without changing her: applySmaller() does that, with what this made. */
export function makeSmaller(b: Pick<Buddy, 'poses'>, deps: SmallerDeps, o: { signal: AbortSignal; concurrency?: number; changed?: (n: PoseNote) => void }): SmallerRun {
  const { jobs } = smallerPlan(b), { signal } = o, changed = o.changed ?? (() => {});
  const notes: PoseNote[] = jobs.map(j => ({ key: j.key, pictures: j.pictures.length, before: j.before, again: j.pictures.some(p => 'at' in p), state: 'waiting', done: 0 }));
  const set = (n: PoseNote, change: Partial<PoseNote>) => { Object.assign(n, change); changed(n); };

  async function one(j: Job, n: PoseNote): Promise<Made | null> {
    try {
      set(n, { state: 'reading' });
      let fromAvif: Pixels[] | null = null;
      const pics: Pixels[] = [];
      for (const p of j.pictures) {
        if ('src' in p) pics.push(await deps.pixels(p.src, signal));
        else { fromAvif ??= await deps.avifPixels(bytesOf(j.pose.anim!.src), signal); const q = fromAvif[p.at]; if (!q) throw new Error(`its AVIF has no picture ${p.at + 1}`); pics.push(q); }
        go(signal);
      }
      const { width, height } = pics[0]!;
      if (pics.some(p => p.width !== width || p.height !== height || p.data.length !== width * height * 4)) throw new Error('its pictures are different sizes');
      set(n, { state: 'encoding' });
      const avif = await deps.encode(pics.map(p => p.data), width, height, { signal, onPicture: done => set(n, { done }) });
      set(n, { state: 'checking' });
      const h = avifHeader(avif);
      if (h.frames !== pics.length || h.width !== width || h.height !== height) throw new Error(`the AVIF made holds ${h.frames} pictures of ${h.width} x ${h.height}`);
      const anim = { src: 'data:image/avif;base64,' + base64(avif), n: pics.length };
      if (anim.src.length > LIMIT.image) return keep(n, 'its AVIF would be too big for a buddy file');
      const frames = j.snap.map((s, i) => ({ src: '', bb: s.bb, at: j.slot[i]! }));
      const after = poseSize(j.key, { ...j.pose, anim, frames });
      set(n, { after });
      if (after >= j.before) return keep(n, 'it would make her file no smaller');
      const back = await deps.avifPixels(avif, signal);
      if (back.length !== pics.length) throw new Error(`it read back ${back.length} pictures, not ${pics.length}`);
      const worst = Math.min(...pics.map((p, i) => likeness(p, back[i]!)));
      if (worst < MIN_DB) return keep(n, `it would look too different (its worst picture comes back at ${worst.toFixed(1)} dB, under ${MIN_DB})`);
      const shown = await deps.playBack(avif, signal);
      if (shown.length !== pics.length) throw new Error(`it played back ${shown.length} pictures, not ${pics.length}`);
      frames.forEach(f => { f.src = shown[f.at]!; });
      set(n, { state: 'smaller' });
      return { key: j.key, snap: j.snap, anim, frames };
    } catch (e) {
      if (signal.aborted) throw e;
      return keep(n, e instanceof AvifProblem ? `the AVIF made can't be played here: ${e.message}` : why(e));
    }
  }
  function keep(n: PoseNote, w: string) { set(n, { state: 'kept', why: w }); return null; }

  const done = (async () => {
    const out: Made[] = [];
    let next = 0;
    const lane = async () => {
      while (next < jobs.length) {
        go(signal);
        const i = next++, made = await one(jobs[i]!, notes[i]!);
        if (made) out.push(made);
      }
    };
    await Promise.all(Array.from({ length: Math.min(o.concurrency ?? 4, jobs.length) }, lane));
    go(signal);
    return out;
  })();
  return { notes, done };
}

/* Her with what makeSmaller made, as a copy: each pose whose frames are still the ones it read gets its
   AVIF, keeping the pose's speed and scale as they are now. */
function withMade(b: Pick<Buddy, 'poses'>, made: Made[]) {
  const poses = { ...b.poses }, changed: PoseKey[] = [], edited: PoseKey[] = [];
  for (const m of made) {
    const now = poses[m.key];
    if (!unchanged(now, m.snap)) { edited.push(m.key); continue; }
    poses[m.key] = { ...now!, anim: m.anim, frames: m.frames.map(f => ({ ...f })) };
    changed.push(m.key);
  }
  return { poses, changed, edited };
}

/* Why her file, with what was made, wouldn't be one this app reads (its caps on a whole buddy apply to
   every picture once she has an AVIF pose), or null. */
export function wholeProblem(b: Buddy, made: Made[]): string | null {
  const { poses, changed } = withMade(b, made);
  return changed.length ? readable({ ...b, poses }) : null;
}
/* Why her file wouldn't be one this app reads, as the library would take it, or null. */
export function readable(b: Buddy): string | null {
  try { unpack(read(write(b))); return null; }
  catch (e) { return why(e); }
}

/* Puts what makeSmaller made into her. A pose edited meanwhile is left as it is now (`edited`); if her
   whole file wouldn't be readable with the rest, nothing is put in (`refused`, why). */
export function applySmaller(b: Buddy, made: Made[]): { changed: PoseKey[]; edited: PoseKey[]; refused: string | null } {
  const refused = wholeProblem(b, made), r = withMade(b, made);
  if (refused) return { changed: [], edited: r.edited, refused };
  for (const k of r.changed) b.poses[k] = r.poses[k];
  return { changed: r.changed, edited: r.edited, refused: null };
}
