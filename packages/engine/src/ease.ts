/* A move drawn over a few ticks instead of in one: round a corner, onto a wall she caught, into a
   hand, up to the floor. Only the drawing eases. Where she is changes at once, so physics is the
   same whether a move is drawn eased or not. Time is the world's, counted in 60 Hz frames. */
import type { Bounds, Point } from '@buddies/terrain';
import { boxAt, offBy, onAny, ontoNearest } from './shown';

/* A corner she goes round: its point, which way round she goes (1 clockwise, -1 not), the open
   sides of the surface she leaves and the one she comes onto, and whether it's an inner corner. */
export interface Corner { pivot: Point; wind: number; na: Point; nb: Point; inner: boolean }
/* A surface she's leaving: its open side and a point on it. */
export interface Away { n: Point; p: Point }
/* What the body or hands ask for: a move over `n` frames from where she was last drawn, carried
   along by the cursor from `by` when there is one, round a corner when there is one, clear of a
   surface she's leaving when there is one. A move over 0 frames stops any under way. */
export interface Ease { n: number; by?: Point; corner?: Corner; away?: Away }
/* A move under way: when it started and for how long; her turn at the start, wound so it goes the
   short way and keeps that way as her own turn moves on; her middle at the start, and how far it
   was from where she was then, which is what fades out of a plain move; round what; and the surface
   she was on when it started, the one it's heading for (none in the air or the hand). */
export interface Easing {
  from: number; n: number; rot: number; c: Point; d: Point; corner: Corner | null; on: string | null; timed?: boolean;
  /* the monitors a corner's path has to stay on, and a surface she's leaving */
  room?: Bounds[]; away?: Away | null;
  /* On more than one monitor: the part of them a corner's path is kept to, chosen as it starts, and
     how far her ends reached past it then; whether a window carried both her ends off it and it
     changed, and the step that made, gone over the rest of the way from `at` of it; whether what of
     her ends' reach past it is onto another monitor is kept off the way, where the way would
     otherwise go off them, from `ontoAt` of the way; and her ends where that was last looked at
     (see eased). */
  box?: Bounds; reach?: [number, number]; moved?: boolean; was?: { by: Point; at: number }; onto?: { at: Point; most?: [number, number] }; ontoAt?: number; seen?: [Point, Point];
  /* her drawn box when it started */
  size0?: Size;
  /* Round a corner with no room to swing, she steps past it and tips over, planned once as it
     starts: the way, from the corner's point, so it goes with the window; where it ends, from the
     corner's point, and her turn there; how many frames it takes; how fast she gets going, in
     frames of the way a frame each frame; and how far along it she's got and how fast she's going,
     when it started; and the monitor it was planned on. */
  tip?: { way: { c: Point; rot: number; n: number }[]; end: { c: Point; rot: number }; all: number; a: number; t0: number; on: Bounds };
}
/* her drawn box, in world px, and her monitor's scale */
export interface Size { w: number; h: number; k: number }

const DEG = Math.PI / 180;
/* an angle in degrees, the short way: -180 to 180 */
export const norm = (d: number) => ((d % 360) + 540) % 360 - 180;
const smooth = (u: number) => u * u * (3 - 2 * u);
/* steps a corner's path is measured in */
const PATH = 32;

/* How far a box of this size, turned this far, with its middle at m, reaches past the line through
   p onto the side away from n. */
function past(n: Point, p: Point, m: Point, rot: number, size: Size) {
  const r = rot * DEG, up = Math.abs(n.x * Math.sin(r) - n.y * Math.cos(r)), side = Math.abs(n.x * Math.cos(r) + n.y * Math.sin(r));
  return up * size.h / 2 + side * size.w / 2 - (n.x * (m.x - p.x) + n.y * (m.y - p.y));
}
/* Keeps a box swinging round a corner on its open side: out of both surfaces at an inner corner,
   out of what's behind both at an outer one. Only as far as it was clear where the move started
   and where it ends, so the move still starts and ends where she's drawn. */
function clear(k: Corner, m: Point, rot: number, s: number, ends: [Point, number, Point, number], size: Size, size0 = size): Point {
  const [c0, r0, c1, r1] = ends, out = { ...m };
  const over = (n: Point, c: Point, r: number, z = size) => Math.max(0, past(n, k.pivot, c, r, z));
  const allow = (n: Point) => over(n, c0, r0, size0) * (1 - s) + over(n, c1, r1) * s;
  const push = (n: Point, by: number) => { if (by > 0) { out.x += n.x * by; out.y += n.y * by; } };
  if (k.inner) { for (const n of [k.na, k.nb]) push(n, over(n, out, rot) - allow(n)); return out; }
  /* Out of both by the depth she's in the lesser: never switching from one surface to the other, so
     her drawing doesn't jump where the two meet. */
  const both = (c: Point, r: number) => Math.min(over(k.na, c, r), over(k.nb, c, r)), room = Math.min(over(k.na, c0, r0, size0), over(k.nb, c0, r0, size0)) * (1 - s) + both(c1, r1) * s;
  const by = both(out, rot) - room;
  push(k.na, by); push(k.nb, by);
  return out;
}

/* How far a box of this size, turned this far, with its middle at m, reaches off the monitors:
   the furthest any point of it is from the nearest of them, exactly (cover). None, and it's 0. */
const off = (m: Point, rot: number, size: Size, room: Bounds[]) => offBy(boxAt(m, rot, size), room);

/* The monitor a corner is on: the one it's in, or failing that the nearest. */
function monitorOf(p: Point, room: Bounds[]) {
  let best: Bounds | null = null, gap = Infinity;
  for (const b of room) { const d = Math.max(0, b.x - p.x, p.x - b.x - b.w, b.y - p.y, p.y - b.y - b.h); if (d < gap) { gap = d; best = b; } }
  return best;
}
/* Keeps a box swinging round a corner on its monitor: where it would reach past an edge further
   than it does at the start and end, it's drawn in from that edge. Each edge on its own, so the
   correction never jumps. Kept on the monitor wins over kept off the corner's window: drawn over
   its corner a moment is better than drawn off the screen. `onto`: how far of each end's reach
   past the edges isn't allowed to her on the way, from `from` of it (allowed). */
function within(b: Bounds, m: Point, rot: number, s: number, ends: [Point, number, Point, number], size: Size, size0: Size, onto?: [number, number], from = 0): Point {
  const reach = (r: number, z: Size) => { const a = r * DEG, c = Math.abs(Math.cos(a)), n = Math.abs(Math.sin(a)); return { x: c * z.w / 2 + n * z.h / 2, y: n * z.w / 2 + c * z.h / 2 }; };
  const over = (c: Point, r: number, z: Size) => { const e = reach(r, z); return [b.x - (c.x - e.x), c.x + e.x - b.x - b.w, b.y - (c.y - e.y), c.y + e.y - b.y - b.h].map(v => Math.max(0, v)); };
  const [c0, r0, c1, r1] = ends, now = over(m, rot, size);
  const o0 = allowed(over(c0, r0, size0), onto, 0, s, size0.h, from), o1 = allowed(over(c1, r1, size), onto, 1, s, size.h, from);
  /* a hair's difference in the sums is no reason to move her */
  const by = now.map((v, i) => { const d = v - (o0[i]! * (1 - s) + o1[i]! * s); return d > 1e-6 ? d : 0; });
  return { x: m.x + by[0]! - by[1]!, y: m.y + by[2]! - by[3]! };
}

/* The parts of the monitors a move can be kept to: the biggest rectangles wholly on them, with
   edges on monitors' edges. Two monitors side by side at the same height make one the size of
   both, so a screen split in two is one screen here; where they meet at a step there are three
   that overlap: each monitor, and the band across both. A hole with monitors all round it no
   wider or taller than `fill` counts as on them: kept off it, she'd be kept into a window for a
   sliver of nothing she could fall into. */
export function parts(room: Bounds[], fill = 0): Bounds[] {
  const xs = [...new Set(room.flatMap(b => [b.x, b.x + b.w]))].sort((a, b) => a - b), ys = [...new Set(room.flatMap(b => [b.y, b.y + b.h]))].sort((a, b) => a - b);
  /* each cell between those edges, whether it's on a monitor */
  const on = xs.slice(1).map((x, i) => ys.slice(1).map((y, j) => { const cx = (xs[i]! + x) / 2, cy = (ys[j]! + y) / 2; return room.some(b => cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h); }));
  const nx = xs.length - 1, ny = ys.length - 1, seen = on.map(r => r.map(() => false));
  for (let i = 0; i < nx && fill > 0; i++) for (let j = 0; j < ny; j++) {
    if (on[i]![j] || seen[i]![j]) continue;
    /* the cells off the monitors that touch this one, all of them */
    const hole: [number, number][] = [[i, j]];
    seen[i]![j] = true;
    for (let h = 0; h < hole.length; h++) {
      const [a, b] = hole[h]!;
      for (const [p, q] of [[a - 1, b], [a + 1, b], [a, b - 1], [a, b + 1]] as const) if (p >= 0 && q >= 0 && p < nx && q < ny && !on[p]![q] && !seen[p]![q]) { seen[p]![q] = true; hole.push([p, q]); }
    }
    const i0 = Math.min(...hole.map(h => h[0])), i1 = Math.max(...hole.map(h => h[0])) + 1, j0 = Math.min(...hole.map(h => h[1])), j1 = Math.max(...hole.map(h => h[1])) + 1;
    if (i0 > 0 && j0 > 0 && i1 < nx && j1 < ny && xs[i1]! - xs[i0]! <= fill && ys[j1]! - ys[j0]! <= fill) for (const [a, b] of hole) on[a]![b] = true;
  }
  const all: Bounds[] = [];
  for (let i = 0; i < xs.length - 1; i++) for (let j = i + 1; j < xs.length; j++) for (let k = 0; k < ys.length - 1; k++) for (let l = k + 1; l < ys.length; l++) {
    let whole = true;
    for (let a = i; a < j && whole; a++) for (let b = k; b < l && whole; b++) whole = on[a]![b]!;
    if (whole) all.push({ x: xs[i]!, y: ys[k]!, w: xs[j]! - xs[i]!, h: ys[l]! - ys[k]! });
  }
  return all.filter(r => !all.some(q => q !== r && q.x <= r.x && q.y <= r.y && q.x + q.w >= r.x + r.w && q.y + q.h >= r.y + r.h));
}
/* How far a box of this size, turned this far, with its middle at m, reaches past b's edges. */
function reachPast(b: Bounds, m: Point, rot: number, z: Size) {
  const a = rot * DEG, c = Math.abs(Math.cos(a)), n = Math.abs(Math.sin(a)), e = { x: c * z.w / 2 + n * z.h / 2, y: n * z.w / 2 + c * z.h / 2 };
  return Math.max(0, b.x - (m.x - e.x), m.x + e.x - b.x - b.w, b.y - (m.y - e.y), m.y + e.y - b.y - b.h);
}
/* The part a move round a corner is kept to: the biggest that holds both her ends, or failing
   that, the biggest of those that come nearest to. Chosen as the move starts and kept, so a window
   carrying the corner across a seam changes nothing about where she's drawn. Holds is exactly:
   a part a hair short of an end doesn't. A hole a quarter her size or less is part of them. */
export function partFor(room: Bounds[], ends: [Point, number, Point, number], size: Size, size0: Size): Bounds {
  const [c0, r0, c1, r1] = ends, all = parts(room, Math.min(Math.max(size.w, size.h), Math.max(size0.w, size0.h)) / 4), reach = all.map(b => Math.max(reachPast(b, c0, r0, size0), reachPast(b, c1, r1, size))), least = Math.min(...reach);
  let best: Bounds | null = null;
  all.forEach((b, i) => { if (reach[i]! <= least + 1e-6 && (!best || b.w * b.h > best.w * best.h)) best = b; });
  return best!;
}
const same = (a: Bounds, b: Bounds) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
/* How far each end may reach past the part's edges on the way: as far as it does, less what's
   onto another monitor (`onto`), which comes off over the first eighth of the way from where she
   was drawn and goes back on over the last eighth to where she is, so both ends stay where she's
   drawn: over more of the way where it's further than a quarter of her size, as much more as it's
   further, up to half of it, so she's never long in going there. Found only part way, as a window
   carries her ends, it comes off from `from` over half of what's left of the way. */
const EIGHTH = 1 / 8;
function allowed(o: number[], onto: [number, number] | undefined, end: 0 | 1, s: number, z: number, from = 0) {
  if (!onto || !onto[end]) return o;
  const f = Math.min(1, (end ? 1 - s : s) / Math.min(.5, Math.max(EIGHTH, onto[end] / (2 * z)))), by = onto[end] * (from > 0 ? Math.min(f, smooth(Math.min(1, Math.max(0, s - from) / ((1 - from) / 2)))) : f);
  return o.map(v => Math.max(0, v - by));
}

/* Her up, turned this far. */
const upOf = (rot: number) => ({ x: Math.sin(rot * DEG), y: -Math.cos(rot * DEG) });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
/* The line she tips over an outer corner on runs through its point, square to her up. Turned no
   further than the open sides of the two surfaces, the whole window is behind it: with all of her
   box in front of it, she's clear of the window whatever her turn. */
function tipping(k: Corner, rot: number): Point {
  const u = upOf(rot), a = dot(u, k.na), b = dot(u, k.nb);
  return a >= 0 && b >= 0 ? u : a > b ? k.na : k.nb;
}
/* How far a box of this size, turned this far, with its middle at m, is into what's behind an
   outer corner: by the least of the ways it could be clear. 0 or less, and it's clear. */
function into(k: Corner, m: Point, rot: number, size: Size) {
  return Math.min(past(k.na, k.pivot, m, rot, size), past(k.nb, k.pivot, m, rot, size), past(tipping(k, rot), k.pivot, m, rot, size));
}
/* Her art turns over the corner with her: from facing off the surface she leaves to facing off the
   one she comes onto. Art drawn upright on a wall doesn't, and swings round as it always has. */
const turnsOver = (k: Corner, r0: number, r1: number) => !k.inner && dot(upOf(r0), k.na) > .85 && dot(upOf(r1), k.nb) > .85;

/* steps the path that steps past a corner is worked out in */
const TIP = 64;
/* Step past, then tip: her way round an outer corner with no room to swing on the screen. Her feet
   run along a line through the corner's point that turns with her. On the surface she's leaving
   she steps out past its end, she tips over the point, and she comes off it along the surface
   she's going onto, her middle as high off that line all the way as it is at the ends. Turned
   between the two surfaces' open sides, that line has all of the window behind it, so she's never
   drawn in it. How far along the line she is, is kept to what's on her monitor, as far past its
   edges as she is at the ends. The path comes back as points, each with whether her monitor has
   room for her on the line there, and how many frames it's paced to take to get there from the one
   before: 17 px a frame of her own size along it, or `rate` degrees a frame of turn, whichever is
   longer. */
export function tipPath(k: Corner, ends: [Point, number, Point, number], size: Size, size0: Size, b: Bounds, rate: number, onto?: [number, number]) {
  const [c0, r0, c1] = ends, o = k.pivot;
  /* The path is worked out for her turned square to each surface, facing off it, and the little
     more or less her animation turns her at each end is taken from one end to the other on top. */
  const square = (n: Point, near: number) => near + norm(Math.atan2(n.x, -n.y) / DEG - near);
  const a0 = square(k.na, r0), a1 = a0 + norm(square(k.nb, a0) - a0), d0 = norm(r0 - a0), d1 = norm(ends[3] - a1);
  const side = (r: number) => ({ x: Math.cos(r * DEG), y: Math.sin(r * DEG) }), sign = dot(side(a0), k.nb) < 0 ? -1 : 1;
  /* where her middle is along the line and up off it, turned this far */
  const on = (at: Point, r: number) => { const d = { x: at.x - o.x, y: at.y - o.y }; return [sign * dot(side(r), d), dot(upOf(r), d)] as const; };
  const [p0, q0] = on(c0, a0), [p1, q1] = on(c1, a1);
  const reach = (r: number, z: Size) => { const a = r * DEG, c = Math.abs(Math.cos(a)), n = Math.abs(Math.sin(a)); return { x: c * z.w / 2 + n * z.h / 2, y: n * z.w / 2 + c * z.h / 2 }; };
  /* past the monitor's left, right, top and bottom edges */
  const edges = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }], at = [-b.x, b.x + b.w, -b.y, b.y + b.h];
  const over = (c: Point, r: number, z: Size) => { const e = reach(r, z); return edges.map((n, i) => Math.max(0, dot(n, c) + (n.x ? e.x : e.y) - at[i]!)); };
  const E0 = over(c0, r0, size0), E1 = over(c1, ends[3], size);
  const rows: { r: number; f: Point; u: Point; q: number; lo: number; hi: number; fits: boolean }[] = [];
  for (let j = 0; j <= TIP; j++) {
    const s = j / TIP, r = a0 + (a1 - a0) * s, f = side(r), u = upOf(r), q = q0 + (q1 - q0) * s, e = reach(r + d0 + (d1 - d0) * s, size);
    const e0 = allowed(E0, onto, 0, s, size0.h), e1 = allowed(E1, onto, 1, s, size.h);
    let lo = -Infinity, hi = Infinity;
    for (let i = 0; i < 4; i++) {
      const n = edges[i]!, a = sign * dot(n, f), room = at[i]! + e0[i]! * (1 - s) + e1[i]! * s - (n.x ? e.x : e.y) - dot(n, o) - q * dot(n, u);
      if (a > 1e-9) hi = Math.min(hi, room / a); else if (a < -1e-9) lo = Math.max(lo, room / a); else if (room < -1e-6) lo = Infinity;
    }
    rows.push({ r, f, u, q, lo, hi, fits: lo <= hi + 1e-6 });
  }
  /* Kept to the room at every turn still to come: she doesn't step out past where she started only
     to step back, nor back from where she ends up only to come on again. Every limit is a least or a
     most of ones that change a little at a time, so the path does too. */
  const hi = rows.map(w => w.hi), lo = rows.map(w => w.lo);
  for (let j = TIP - 1; j >= 0; j--) hi[j] = Math.min(hi[j]!, hi[j + 1]!);
  for (let j = 1; j <= TIP; j++) lo[j] = Math.max(lo[j]!, lo[j - 1]!);
  const out: { c: Point; rot: number; n: number; fits: boolean }[] = [];
  rows.forEach((w, j) => {
    const H = Math.max(hi[j]!, Math.min(p0, w.hi)), L = Math.min(lo[j]!, Math.max(p1, w.lo));
    /* the very ends are where she's drawn */
    const p = j === 0 ? p0 : j === TIP ? p1 : Math.min(w.hi, Math.max(w.lo, Math.min(H, Math.max(L, p0 + (p1 - p0) * j / TIP))));
    const c = { x: o.x + sign * w.f.x * p + w.u.x * w.q, y: o.y + sign * w.f.y * p + w.u.y * w.q };
    const was = out[j - 1];
    const rot = w.r + d0 + (d1 - d0) * j / TIP;
    out.push({ c, rot, n: was ? Math.max(Math.hypot(c.x - was.c.x, c.y - was.c.y) / (17 * size.k), Math.abs(rot - was.rot) / rate) : 0, fits: w.fits });
  });
  return out;
}
/* The point a way into such a path, in frames of it. */
function alongTip(path: { c: Point; rot: number; n: number }[], at: number) {
  for (let j = 1; j < path.length; j++) {
    const w = path[j]!, was = path[j - 1]!;
    if (at <= w.n || j === path.length - 1) {
      const t = w.n > 0 ? Math.min(1, Math.max(0, at / w.n)) : 1;
      return { c: { x: was.c.x + (w.c.x - was.c.x) * t, y: was.c.y + (w.c.y - was.c.y) * t }, rot: was.rot + (w.rot - was.rot) * t };
    }
    at -= w.n;
  }
  return { c: path[0]!.c, rot: path[0]!.rot };
}

/* Her middle's swing round a corner, from c0 to c1: where it starts and how far it goes, in
   degrees, and its distance from the corner point at each end. Over an outer corner it swings most
   of a half turn, the way the surfaces turn. Into an inner one it hardly moves, so it takes the
   short way. */
export function swingOf(k: Corner, c0: Point, c1: Point) {
  const p = k.pivot, a0 = Math.atan2(c0.y - p.y, c0.x - p.x) / DEG, a1 = Math.atan2(c1.y - p.y, c1.x - p.x) / DEG;
  let swing = norm(a1 - a0);
  if (k.wind && Math.abs(swing) > 90 && Math.sign(swing) !== k.wind) swing += 360 * k.wind;
  return { a0, swing, r0: Math.hypot(c0.x - p.x, c0.y - p.y), r1: Math.hypot(c1.x - p.x, c1.y - p.y) };
}

/* Her middle and turn part way from the start to where she is now, or null once the move is over,
   or when it has no time left at all. A plain move fades out the gap it started with, so wherever
   she goes meanwhile, the cursor carrying her say, the drawing goes all the way with her. Round a
   corner her middle swings about its point the way the surfaces turn, so she goes over it, not
   through it. */
export function eased(e: Easing, now: number, c: Point, rot: number, size: Size): { c: Point; rot: number } | null {
  if (!(e.n > 0)) return null;
  const u = (now - e.from) / e.n;
  if (!(u < 1)) return null;
  if (!e.corner) {
    const s = smooth(Math.max(0, u)), turn = rot + (e.rot - rot) * (1 - s), m = { x: c.x + e.d.x * (1 - s), y: c.y + e.d.y * (1 - s) };
    /* off a surface, she's kept clear of it as she turns away */
    const a = e.away;
    return { c: a ? clear({ pivot: a.p, wind: 0, na: a.n, nb: a.n, inner: true }, m, turn, s, [e.c, e.rot, c, rot], size, e.size0) : m, rot: turn };
  }
  const k = e.corner, p = k.pivot, { a0, swing, r0, r1 } = swingOf(k, e.c, c), room = (e.room || []).filter(b => b.w > 0 && b.h > 0), multi = room.length > 1;
  const ends: [Point, number, Point, number] = [e.c, e.rot, c, rot], size0 = e.size0 || size;
  const reaches = (b: Bounds): [number, number] => [reachPast(b, e.c, e.rot, size0), reachPast(b, c, rot, size)];
  /* On one monitor, the monitor. On more, the part of them chosen as the move started: kept, so
     the edges she's drawn in from never change under her. Picked each tick by where the corner's
     point is, a window carrying the corner across a seam swapped them in a tick and she jumped. */
  if (multi && !e.box) { e.box = partFor(room, ends, size, size0); e.reach = reaches(e.box!); }
  /* how far along the way she is this tick */
  const t = e.tip, T = t ? Math.max(0, now - t.t0) : 0, sNow = t ? (t.all > 0 ? Math.min(t.all, tipAt(t.all, t.a, T)) / t.all : 1) : smooth(Math.max(0, u));
  let screen = multi ? e.box! : monitorOf(p, room);
  /* how far each end reaches past the part onto another monitor, as it is this tick */
  const ontoOf = (b: Bounds, d: Point = { x: 0, y: 0 }): [number, number] => {
    const a = { x: e.c.x - d.x, y: e.c.y - d.y }, z = { x: c.x - d.x, y: c.y - d.y };
    return [reachPast(b, a, e.rot, size0) - off(a, e.rot, size0, room), reachPast(b, z, rot, size) - off(z, rot, size, room)].map(v => Math.max(0, v)) as [number, number];
  };
  /* What of her ends' reach past the part is onto another monitor, as it is this tick, less what a
     window has carried them since it was first kept off the way: a window that carries her ends
     further onto the next monitor carries her with them, where held to the part she'd be left
     behind; her own going on, her climbing, counts. */
  let kept: [number, number] | undefined;
  const ontoAt = () => {
    const o = e.onto;
    if (!o) return undefined;
    if (!kept) { const v = ontoOf(screen!, { x: e.c.x - o.at.x, y: e.c.y - o.at.y }); kept = o.most ? v.map((x, i) => Math.min(x, o.most![i]!)) as [number, number] : v; }
    return kept;
  };
  /* Kept on a part. Where the part changed part way, the step that made between where she was
     drawn and where she's drawn now is drawn too, and goes over the rest of the way. */
  const onPart = (b: Bounds, m: Point, turn: number, s: number) => {
    const q = within(b, m, turn, s, ends, size, size0, ontoAt(), e.ontoAt), w = e.was;
    if (!w || s >= 1) return q;
    const f = 1 - smooth(Math.min(1, Math.max(0, s - w.at) / (1 - w.at)));
    return { x: q.x + w.by.x * f, y: q.y + w.by.y * f };
  };
  const swung = (s: number) => {
    const a = (a0 + swing * s) * DEG, r = r0 + (r1 - r0) * s, turn = rot + (e.rot - rot) * (1 - s);
    return { m: clear(k, { x: p.x + r * Math.cos(a), y: p.y + r * Math.sin(a) }, turn, s, ends, size, e.size0), turn };
  };
  const along = (s: number) => {
    const { m, turn } = swung(s);
    /* On the screen beats clear of the corner, so within() comes last. Over a window's corner her
       turned box needs more room above its top than standing there does (about 170 px against 120
       for a 120 px buddy), and windows often sit closer to a screen's edge than that. Where that
       would draw her over the corner, she steps past it and tips over instead (tipPath). */
    return { c: screen ? onPart(screen, m, turn, s) : m, rot: turn };
  };
  /* Stepping past, the way is planned once, as the turn starts, in the window's frame: it's kept
     from the corner's point, so a window that moves carries all of it with her, as it carries the
     corner and both her ends. It's never planned again. Planned afresh each tick against the
     screen, a way whose ends reached its edge swung far along for a pixel's change in where they
     reached, as her animation swayed her or a window carried her toward the edge, and she snapped.
     What her far end does on its own since the turn started (her climbing on, her animation's
     sway) comes in as she goes, by how far along the way she's got, so the way still ends where she
     is. Then the swing's own edge rule keeps her on the screen: where she'd reach past an edge
     further than her ends do, she's drawn in from it (within), a little at a time as she goes, so
     it never jumps. She goes along the way speeding up from a stop and slowing to one at the end, no
     faster than a point of it a frame: 17 px of her own size, or 80% of the fastest the swing with
     room would turn her. Where she is along it goes by the time since it started (tipAt), so ticks
     of any length draw her at the same place at the same time. The bar she keeps as drawn is the
     swing's own: in a tick, relative to her window, she moves no more than 1.3 times and turns no
     more than 1.1 times the most round any corner with room at her size, and she's no further off
     the screen past her ends than the swing went (the corner tests). */
  const tipped = (s: number) => {
    const w = alongTip(t!.way, s * t!.all);
    const m = { x: p.x + w.c.x + (c.x - p.x - t!.end.c.x) * s, y: p.y + w.c.y + (c.y - p.y - t!.end.c.y) * s }, turn = w.rot + norm(rot - t!.end.rot) * s;
    /* Kept to the part the way was planned on: the monitor under the corner's point can change as
       a window carries it across a seam, and the edges she's drawn in from would change with it. */
    return { c: onPart(multi && e.moved ? e.box! : t!.on, m, turn, s), rot: turn };
  };
  const at = (s: number) => t ? tipped(s) : along(s);
  /* A window that carries both her ends further off the part than they were as it was picked
     leaves it holding neither: a part that holds them better takes over, and the step between
     where she's drawn on the one and on the other goes over the rest of the way. Only then: an end
     that reached past it from the start, onto the next monitor or over a gap, is no reason, and
     nor is one part no better than the other, so they never swap back and forth. The step goes
     no faster than 4% of her size a tick at its fastest; with too little of the way left for that
     she stays on the part she's on, which her own end at the end of the way is drawn from anyway. */
  if (multi && e.timed) {
    const r = reaches(e.box!);
    if (r[0] > e.reach![0] + .5 && r[1] > e.reach![1] + .5) {
      const next = partFor(room, ends, size, size0)!, q = reaches(next);
      if (!same(next, e.box!) && q[0] + q[1] < r[0] + r[1] - 1) {
        const from = at(sNow).c, was = { box: e.box!, reach: e.reach, moved: e.moved, was: e.was };
        const onto = e.onto; e.box = screen = next; e.reach = q; e.moved = true; e.was = undefined; kept = undefined; if (onto) e.onto = { at: { ...e.c } };
        const to = at(sNow).c, by = { x: from.x - to.x, y: from.y - to.y }, left = t ? tipTime(t.all, t.a) - T : e.n * (1 - u);
        if (1.5 * Math.hypot(by.x, by.y) <= .04 * size.h * left) e.was = { by, at: sNow };
        else { e.box = screen = was.box; e.reach = was.reach; e.moved = was.moved; e.onto = onto; e.was = was.was; kept = undefined; }
      }
    }
  }
  /* Some of her is always on a monitor while her ends are: a way kept to a part of them, where an
     end reaches onto the next monitor, can pass a gap between them, and a frame wholly in it is
     moved the shortest way onto the nearest, 1 px onto it. */
  const shown = (d: { c: Point; rot: number }) => {
    if (!room.length || !onAny(boxAt(e.c, e.rot, size0), room) || !onAny(boxAt(c, rot, size), room)) return d;
    const by = ontoNearest(boxAt(d.c, d.rot, size), room, 1);
    return by ? { c: { x: d.c.x + by.x, y: d.c.y + by.y }, rot: d.rot } : d;
  };
  const near = () => Math.max(off(e.c, e.rot, size0, room), off(c, rot, size, room)) + 1 - .75;
  /* A window that moves carries her ends with it, and with them where the rest of the way goes:
     whether it would go off the monitors further than her ends is looked at again whenever they've
     moved, from where she is on, and the same done as when it starts (below), eased in from here. */
  if (multi && e.timed && !e.onto) {
    const seen = e.seen;
    if (!seen || Math.hypot(e.c.x - seen[0].x, e.c.y - seen[0].y) > .5 || Math.hypot(c.x - seen[1].x, c.y - seen[1].y) > .5) {
      e.seen = [{ ...e.c }, { ...c }];
      if (seen) {
        const lim = near();
        let away = false;
        for (let i = 1; i <= PATH && !away; i++) { const s = sNow + (1 - sNow) * i / PATH, d = at(s); away = off(d.c, d.rot, size, room) > lim; }
        if (away) {
          /* no more than she can come off at 4% of her size a tick, at the fastest, in what's left */
          const left = t ? tipTime(t.all, t.a) - T : e.n * (1 - u);
          e.onto = { at: { ...e.c }, most: [.04 * size0.h * left / 3, .04 * size.h * left / 3] }; e.ontoAt = sNow; kept = undefined;
          return eased(e, now, c, rot, size);
        }
      }
    }
  }
  if (t) {
    const total = tipTime(t.all, t.a);
    if (T >= total) return null;
    /* the move lasts till she's there */
    e.n = Math.max(e.n, now - e.from + (total - T) + 1);
    return shown(tipped(sNow));
  }
  /* The first time round: the way she goes, then how long it takes. Where the swing, drawn in from
     the screen's edge, would take her further into the window than she is at either end, she steps
     past and tips over instead. The move takes at least the path her middle is drawn on at 20 px a
     frame of her own size. On one monitor, a path that takes her box further off it than she is at
     either end isn't drawn at all: she's drawn where she is. On more, it's kept on them (below). */
  if (!e.timed) {
    e.timed = true; e.seen = [{ ...e.c }, { ...c }];
    const out = (s: number) => { const d = along(s); return off(d.c, d.rot, size, room); };
    const far = Math.max(off(e.c, e.rot, size0, room), off(c, rot, size, room)) + 1, lim = multi ? far - .75 : far;
    /* whether a way to step past was refused only for going off the monitors */
    let offWay = false;
    const stepPast = () => {
      /* Only where she's on the screen at both ends, give or take her animation: a wall with no room
         for her beside it at all is another matter, and there she swings as before. */
      if (screen && turnsOver(k, e.rot, rot) && off(e.c, e.rot, size0, [screen]) <= size0.h / 10 && off(c, rot, size, [screen]) <= size.h / 10) {
        const d0 = Math.max(0, into(k, e.c, e.rot, size0)), d1 = Math.max(0, into(k, c, rot, size));
        let tight = false;
        for (let i = 0; i <= PATH && !tight; i++) {
          const s = i / PATH, d = along(s), m = swung(s).m;
          /* only where the screen's edge drew her in: elsewhere the swing is today's, untouched */
          tight = Math.hypot(d.c.x - m.x, d.c.y - m.y) > 1e-6 && into(k, d.c, d.rot, size) > d0 * (1 - s) + d1 * s + .5;
        }
        /* The swing with room would take n frames and turn her fastest at 1.5 times its average; she
           turns no faster than 80% of that, leaving room for her animation's own sway, and gets going
           and stops as gently as it does. She steps past only where her monitor has room for it at
           every turn. */
        let swing = 0;
        for (let i = 1; tight && i <= PATH; i++) { const a = swung((i - 1) / PATH).m, b = swung(i / PATH).m; swing += Math.hypot(b.x - a.x, b.y - a.y); }
        const n = Math.max(e.n, swing / (20 * size.k)), rate = Math.max(1, 1.2 * Math.abs(norm(rot - e.rot)) / n), way = tight ? tipPath(k, ends, size, size0, screen!, rate, ontoAt()) : null;
        /* Its room is worked out on one part of the monitors, so it's kept to all of them as the
           swing is: no further off them than she is at either end, along her box's edges too. Where
           monitors meet at a step, the room past one's edge can have no monitor at all. Its first
           point is where she was drawn as the turn started, at that size, as far measures it; the rest is
           planned at her size now. Her animation can change her box by a pixel or so from one tick to
           the next, and at a screen's edge that alone would refuse the way. */
        if (way && way.every(w => w.fits)) {
          if (way.every((w, j) => off(w.c, w.rot, j ? size : size0, room) <= lim)) {
            const from = (w: { c: Point; rot: number; n: number }) => ({ c: { x: w.c.x - p.x, y: w.c.y - p.y }, rot: w.rot, n: w.n }), last = way[way.length - 1]!;
            e.tip = { way: way.map(from), end: { c: { x: last.c.x - p.x, y: last.c.y - p.y }, rot: last.rot }, all: way.reduce((a, w) => a + w.n, 0), a: Math.min(.5, 4 / n), t0: now, on: screen! };
            return true;
          }
          offWay = true;
        }
      }
      return false;
    };
    if (stepPast()) return eased(e, now, c, rot, size);
    /* An end can reach past the part she's kept to and still be on the monitors, onto the one
       next to it: her animation tips her over a step's edge, or a window has carried her there.
       Kept to the part only as far as her ends reach past it, the swing can go off the monitors
       where they don't, past a step. There, what of that reach is onto another monitor isn't
       hers on the way: she steps past or swings on the monitors, as far off them as her ends at
       most, and is always drawn. Kept on the monitors wins over kept off the window, as ever. */
    if (multi) {
      let away = offWay;
      for (let i = 1; i <= PATH && !away; i++) away = out(i / PATH) > lim;
      if (away) { e.onto = { at: { ...e.c } }; kept = undefined; if (stepPast()) return eased(e, now, c, rot, size); }
    }
    let len = 0, was = along(0).c;
    for (let i = 1; i <= PATH; i++) {
      if (!multi && out(i / PATH) > far) { e.n = 0; return null; }
      const d = along(i / PATH).c; len += Math.hypot(d.x - was.x, d.y - was.y); was = d;
    }
    if (len / (20 * size.k) > e.n) { e.n = len / (20 * size.k); return eased(e, now, c, rot, size); }
  }
  return shown(along(sNow));
}

/* Stepping past: how far along the way she's got this long after starting, getting going at `a`
   frames of it a frame each frame up to one a frame, and slowing to a stop the same; and how long
   the whole way takes. Exact for any length of tick. She sets off half a tick into getting going,
   at half a tick's worth of speed, so at whole ticks she's where she was when she sped up by a
   whole tick's worth at the start of each; and she gets there still slowing, a tick and a half short of a
   stop, as she did when she slowed tick by tick. */
const tipAt = (all: number, a: number, T: number) => Math.min(all, Math.max(0, rampAt(all + 1.5 * a + a / 8, a, T + .5) - a / 8));
function tipTime(all: number, a: number) {
  let lo = 0, hi = rampTime(all + 1.5 * a + a / 8, a);
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (rampAt(all + 1.5 * a + a / 8, a, mid) >= all + a / 8) hi = mid; else lo = mid; }
  return hi - .5;
}
function rampAt(all: number, a: number, T: number) {
  const ta = 1 / a, da = ta / 2;
  if (all >= 2 * da) {
    const total = 2 * ta + (all - 2 * da);
    if (T <= ta) return a * T * T / 2;
    if (T <= total - ta) return da + (T - ta);
    const r = Math.max(0, total - T); return all - a * r * r / 2;
  }
  const tp = Math.sqrt(all / a);
  if (T <= tp) return a * T * T / 2;
  const r = Math.max(0, 2 * tp - T); return all - a * r * r / 2;
}
function rampTime(all: number, a: number) { const ta = 1 / a; return all >= ta ? 2 * ta + (all - ta) : 2 * Math.sqrt(all / a); }
