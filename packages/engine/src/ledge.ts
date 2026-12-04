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

/* Her seat in her Dangle legs art: `seat`, down her picture as a share of it, and `legs` and `up`,
   how far her art reaches below and above it, as shares of her size. The file has no seat of its own, so it's found
   from her Sit art: from the top of her art down to her seat, she's as tall as she is sitting. Null
   without art of her own for it, or when that leaves no legs to hang. */
export function seatOf(data: Pick<Buddy, 'poses' | 'base'>): { seat: number; legs: number; up: number } | null {
  const own = data.poses[LEDGE_POSE];
  if (!own || !own.frames.length) return null;
  const d = shown(data, LEDGE_POSE), sit = shown(data, 'sit');
  const seat = Math.min(d.bb.y1, d.bb.y0 + (sit.bb.y1 - sit.bb.y0) * sit.scale / d.scale), legs = (d.bb.y1 - seat) * d.scale;
  return legs < MIN_LEGS ? null : { seat, legs, up: (seat - d.bb.y0) * d.scale };
}
const seats = new WeakMap<object, ReturnType<typeof seatOf>>();
/* the same, kept for as long as her data is the same */
export function seatFor(data: Pick<Buddy, 'poses' | 'base'>) {
  if (!seats.has(data)) seats.set(data, seatOf(data));
  return seats.get(data)!;
}

/* Her, as a corner is checked for her: her width and how far her legs hang, in px where she is,
   and how tall she is above her seat. */
export interface Sitter { side: number; legs: number; up: number; k: number }
/* The corner at one end of a window's top she can sit on, or null. `dir` is the end: -1 its left,
   1 its right, and the way she faces. The end has to be the window's own corner, its side going down
   from it (not where it was cut off at a monitor), and nothing in front of the window may cover her
   there. Below the corner, past the side, there has to be ground further down than her legs hang:
   nothing to sit over on a screen's bottom edge, nor off every screen. */
export function ledgeAt(terrain: Terrain, s: Surface, dir: number, me: Sitter): { dir: number; corner: Point } | null {
  const win = terrain.rectById(s.owner);
  if (s.kind !== 'floor' || !win || win.kind !== 'window') return null;
  const side = terrain.surfaceById(dir < 0 ? s.prev : s.next);
  if (!side || side.kind !== 'wall' || side.owner !== s.owner) return null;
  const corner = terrain.pointOn(s, dir < 0 ? 0 : s.to - s.from);
  if (terrain.hidden(s, corner)) return null;
  const below = terrain.floorBelow({ x: corner.x + dir, y: corner.y + 1 });
  if (!below || below.at - corner.y < me.legs + CLEAR * me.k) return null;
  if (terrain.crowded(win.z, { x: corner.x - me.side, y: corner.y - me.up, w: 2 * me.side, h: me.up + me.legs })) return null;
  return { dir, corner };
}
