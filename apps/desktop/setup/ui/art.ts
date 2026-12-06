/* Who walks the line. A release build carries Rumi's poses in art/ (art.json and an animated WebP per
   pose, made by setup-art.py from the pinned Rumi.buddy): her art isn't in this repo. Without them,
   in development, on CI and in forks, Pip walks it, drawn here by the Maker's own code. */
import { INK, drawFront, drawSide, pipPoses } from '../../../../packages/maker-core/src/pip';
import type { Pen } from '../../../../packages/maker-core/src/samples';

export type PoseName = 'walk' | 'wave' | 'happy';
export const POSES: PoseName[] = ['walk', 'wave', 'happy'];

/* One pose: its pictures in order at fps, or one animated picture that plays itself (fps 0). */
export interface Pose { frames: string[]; fps: number; still: string }
export interface Art { kind: 'rumi' | 'pip'; credit: string | null; faces: 'left' | 'right'; poses: Record<PoseName, Pose> }

/* What setup-art.py writes, checked: a name for each pose's file, nothing from elsewhere. */
export function readArtJson(v: unknown): Art | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const file = (f: unknown) => typeof f === 'string' && /^[a-z0-9-]+\.webp$/.test(f) ? `art/${f}` : null;
  const poses = o.poses as Record<string, Record<string, unknown>> | undefined;
  if (!poses || typeof poses !== 'object') return null;
  const out = {} as Record<PoseName, Pose>;
  for (const k of POSES) {
    const p = poses[k];
    const anim = p && file(p.file), still = p && file(p.still);
    if (!anim || !still) return null;
    out[k] = { frames: [anim], fps: 0, still };
  }
  const credit = typeof o.credit === 'string' && o.credit.length <= 80 ? o.credit : null;
  return { kind: 'rumi', credit, faces: o.faces === 'left' ? 'left' : 'right', poses: out };
}

function pip(): Art {
  const drawn = new Map<string, string>();
  const sheet = (key: string, draw: (x: Pen) => void) => {
    let src = drawn.get(key);
    if (src === undefined) {
      const c = document.createElement('canvas');
      c.width = c.height = 300;
      const x = c.getContext('2d')! as unknown as Pen;
      x.lineJoin = x.lineCap = 'round'; x.strokeStyle = INK; x.lineWidth = 8;
      draw(x);
      src = c.toDataURL('image/png');
      drawn.set(key, src);
    }
    return src;
  };
  const set = pipPoses(o => sheet('f' + JSON.stringify(o), x => drawFront(x, o)), s => sheet('s' + JSON.stringify(s), x => drawSide(x, s)));
  const poses = {} as Record<PoseName, Pose>;
  for (const k of POSES) {
    const p = set.poses[k]!;
    poses[k] = { frames: p.frames, fps: p.fps, still: p.frames[0] };
  }
  return { kind: 'pip', credit: null, faces: 'right', poses };
}

export async function loadArt(): Promise<Art> {
  try {
    const r = await fetch('art/art.json');
    if (r.ok) {
      const art = readArtJson(await r.json());
      if (art) return art;
    }
  } catch { /* no art in this build */ }
  return pip();
}

/* Plays a pose in an <img>: an animated picture as it is, or the pictures in turn. Reduced motion shows
   the still. Returns a stop. */
export function play(img: HTMLImageElement, pose: Pose, reduced: boolean): () => void {
  if (reduced || pose.frames.length === 1) {
    img.src = reduced ? pose.still : pose.frames[0];
    return () => {};
  }
  let i = 0;
  img.src = pose.frames[0];
  const t = setInterval(() => { i = (i + 1) % pose.frames.length; img.src = pose.frames[i]; }, 1000 / pose.fps);
  return () => clearInterval(t);
}

/* Whether a picture loads and decodes. */
export function loads(src: string): Promise<boolean> {
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => resolve(im.naturalWidth > 0);
    im.onerror = () => resolve(false);
    im.src = src;
  });
}
