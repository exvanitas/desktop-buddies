/* Sitting on a window's edge: at the end of a window's top, her seat on the corner, facing out, her
   legs hanging past it. Where her seat is in her art, and whether a corner has room for her legs. */
import { POSE, type Buddy, type ContentBox, type PoseKey } from '@buddies/buddy-file';
import type { Point, Surface, Terrain } from '@buddies/terrain';

export const LEDGE_POSE: PoseKey = 'dangle_legs';
/* Legs shorter than this share of her size don't hang past anything: she'd only be standing on the corner. */
const MIN_LEGS = .08;
/* How far her legs keep clear of what's below, in px at scale 1. */
const CLEAR = 4;

interface Box { bb: ContentBox; scale: number }
function union(frames: { bb: ContentBox }[]): ContentBox {
  return frames.map(f => f.bb).reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));
}
/* What she shows for a pose, as the look finds it: her own art, a fallback's, or her main image. */
function shown(data: Pick<Buddy, 'poses' | 'base'>, key: PoseKey): Box {
  let k: string | null = key;
  while (k && k[0] !== '@') {
    const p = data.poses[k as PoseKey];
    if (p && p.frames.length) return { bb: union(p.frames), scale: p.scale || 1 };
    const slot: { fb: string | null } | undefined = POSE[k as PoseKey];
    k = slot ? slot.fb : null;
  }
  return { bb: data.base.bb, scale: 1 };
}

/* Her seat in her Dangle legs art: `seat`, down her picture as a share of it. `legs` and `up`, how far
   her drawing reaches below and above it, with her floor lift, and `half`, how far it reaches to
   either side of where it's placed on the corner: shares of her size. `mid`, that place across her
   picture, as a share of it: its middle, moved as far as her main image is off the middle of its own. The file has no
   seat of its own, so it's found from her Sit art: from the top of her art down to her seat, she's as
   tall as she is sitting. Null without art of her own for it, or when that leaves her seat outside
   her art or no legs to hang: she never sits on an edge then, rather than be drawn wrong. Worked out
   each time it's asked, so an edit to her art counts at once. */
export function seatOf(data: Pick<Buddy, 'poses' | 'base' | 'lift'>): { seat: number; legs: number; up: number; half: number; mid: number } | null {
  const own = data.poses[LEDGE_POSE];
  if (!own || !own.frames.length) return null;
  const d = shown(data, LEDGE_POSE), sit = shown(data, 'sit');
  const seat = d.bb.y0 + (sit.bb.y1 - sit.bb.y0) * sit.scale / d.scale, lift = data.lift?.floor || 0;
  if (!(seat > d.bb.y0) || !(seat < d.bb.y1)) return null;
  const legs = (d.bb.y1 - seat) * d.scale - lift, up = (seat - d.bb.y0) * d.scale + lift;
  /* the look puts the middle of her picture, moved as her main image's middle is, on the corner */
  const main = data.base.bb, mid = .5 + ((main.x0 + main.x1) / 2 - .5) / d.scale;
  const half = Math.max(Math.abs(d.bb.x0 - mid), Math.abs(d.bb.x1 - mid)) * d.scale;
  return legs < MIN_LEGS || up <= 0 ? null : { seat, legs, up, half, mid };
}

/* Her, as a corner is checked for her: her drawing sitting (how far it reaches either side, above her
   seat and below it, as shares of her size, and her size), and her body standing where she is (half
   its width and its height in px, at `k`, the scale of the monitor her footing is on). */
export interface Sitter { half: number; up: number; legs: number; size: number; side: number; tall: number; k: number }
/* The corner at one end of a window's top she can sit on, or null. `dir` is the end: -1 its left,
   1 its right, and the way she faces. The end has to be the window's own corner, its side going down
   from it (not where it was cut off at a monitor). All of her drawing, sitting there, at the size
   she's drawn at on the monitor the corner is on, is on that monitor, and nothing in front of the window reaches into it; nor into her body
   standing on the corner, so she never sits where her walk would have been turned back. Past the
   side, under her legs, nothing to stand on comes up higher than they hang: no ground just below, nor
   another window's top beside it, whichever is in front. */
export function ledgeAt(terrain: Terrain, s: Surface, dir: number, me: Sitter): { dir: number; corner: Point } | null {
  const win = terrain.rectById(s.owner);
  if (s.kind !== 'floor' || !win || win.kind !== 'window') return null;
  const side = terrain.surfaceById(dir < 0 ? s.prev : s.next);
  if (!side || side.kind !== 'wall' || side.owner !== s.owner) return null;
  const corner = terrain.pointOn(s, dir < 0 ? 0 : s.to - s.from);
  if (terrain.hidden(s, corner)) return null;
  const there = terrain.home(corner), px = me.size * there.scale, r = there.rect;
  const half = me.half * px, up = me.up * px, legs = me.legs * px, clear = CLEAR * there.scale;
  const drawn = { x: corner.x - half, y: corner.y - up, w: 2 * half, h: up + legs + clear };
  if (drawn.x < r.x || drawn.y < r.y || drawn.x + drawn.w > r.x + r.w || drawn.y + drawn.h > r.y + r.h) return null;
  if (terrain.crowded(win.z, drawn)) return null;
  if (terrain.behind(s, corner, { side: me.side, up: me.tall, k: me.k })) return null;
  const x0 = dir > 0 ? corner.x : corner.x - half, x1 = dir > 0 ? corner.x + half : corner.x;
  const under = terrain.near({ x: x0, y: corner.y, w: x1 - x0, h: legs + clear })
    .some(f => f.kind === 'floor' && f.id !== s.id && f.at >= corner.y && f.at < corner.y + legs + clear && f.from < x1 && f.to > x0);
  return under ? null : { dir, corner };
}
