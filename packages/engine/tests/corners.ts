/* Outer window corners near a screen's edge, driven one at a time, and what her drawing does going
   round each: how far into the window and off the screen it's drawn, and its biggest steps. Her
   drawn box is worked out from the frame a view gets, turned, as the DOM places it. */
import type { Rectangle, Surface } from '@buddies/terrain';
import type { BuddyData, Pet, PetFrame } from '../src/index';
import { offAll, onAny } from './off';
import { BUDDY, mulberry32, screen, windowRect, world, type TestWorld } from './support';

type M = [number, number, number, number, number, number];
type Pt = { x: number; y: number };
interface Rect { x: number; y: number; w: number; h: number }
interface ContentBox { x0: number; y0: number; x1: number; y1: number }
const mul = (p: M, q: M): M => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
function parse(tf: string): M {
  let m: M = [1, 0, 0, 1, 0, 0];
  for (const [, fn, args] of tf.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const v = args!.split(',').map(s => parseFloat(s)), a = v[0]! * Math.PI / 180;
    const q: M = fn === 'rotate' ? [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0] : fn === 'translate' ? [1, 0, 0, 1, v[0]!, v[1] ?? 0]
      : fn === 'translateY' ? [1, 0, 0, 1, 0, v[0]!] : fn === 'scale' ? [v[0]!, 0, 0, v[1] ?? v[0]!, 0, 0] : [1, 0, 0, 1, 0, 0];
    m = mul(m, q);
  }
  return m;
}
/* her art's content box as drawn: its four corners in order, and how far it's turned */
export function outline(f: PetFrame, bb: ContentBox) {
  const S = f.box.size, [ox, oy] = f.origin!.split(' ').map(s => parseFloat(s)) as [number, number];
  const m = mul([1, 0, 0, 1, f.box.l + ox, f.box.t + oy], mul(parse(f.body!), [1, 0, 0, 1, -ox, -oy]));
  const pts = [[bb.x0, bb.y0], [bb.x1, bb.y0], [bb.x1, bb.y1], [bb.x0, bb.y1]].map(([u, v]) => ({ x: m[0] * u! * S + m[2] * v! * S + m[4], y: m[1] * u! * S + m[3] * v! * S + m[5] }));
  const flip = m[0] * m[3] - m[1] * m[2] < 0;
  return { pts, rot: (flip ? Math.atan2(-m[1], -m[0]) : Math.atan2(m[1], m[0])) * 180 / Math.PI };
}
/* How deep a turned box goes into a rectangle: the least they overlap along any axis that could
   part them, 0 when they're clear. */
export function depthInto(pts: Pt[], r: Rect) {
  const rc = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
  const ax = [{ x: 1, y: 0 }, { x: 0, y: 1 }, ...[0, 1].map(i => { const a = pts[i]!, b = pts[i + 1]!, l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l }; })];
  let depth = Infinity;
  for (const a of ax) {
    const p = pts.map(q => q.x * a.x + q.y * a.y), q = rc.map(c => c.x * a.x + c.y * a.y);
    depth = Math.min(depth, Math.min(Math.max(...p), Math.max(...q)) - Math.max(Math.min(...p), Math.min(...q)));
    if (depth <= 0) return 0;
  }
  return depth;
}
/* how far past a rectangle's edges a turned box reaches, 0 when it's all inside */
export const outOf = (pts: Pt[], r: Rect) => Math.max(0, ...pts.map(p => Math.max(r.x - p.x, p.x - r.x - r.w, r.y - p.y, p.y - r.y - r.h)));
/* how far off the monitors a turned box reaches, any point of it (off.ts) */
export const outOfAll = offAll;

/* The ways round a window's outer corner, by where she starts and which way she goes. */
export type Way = 'top-side' | 'side-top' | 'side-under' | 'under-side';
export interface Corner {
  way: Way; side: 'left' | 'right'; size: number; shape: 'tall' | 'square'; art: 'main' | 'own';
  /* the room between the window and the screen's edge beside it, above it and below it */
  gap: number; above: number; below: number;
}
const BOXES: Record<Corner['shape'], ContentBox> = { tall: { x0: .2, y0: 0, x1: .8, y1: 1 }, square: { x0: 0, y0: 0, x1: 1, y1: 1 } };
function buddy(c: Corner): { data: BuddyData; bbs: Map<string, ContentBox> } {
  const bb = BOXES[c.shape], bbs = new Map<string, ContentBox>(), art = (key: string) => { const src = `data:image/png;base64,${key}${c.shape}`; bbs.set(src, bb); return { fps: 6, frames: [{ src, bb }] }; };
  const base = art('QmFzZQ').frames[0]!;
  const poses = c.art === 'own' ? { climb: art('Yw'), wall: art('Ww'), crawl: art('Cw'), hang: art('SA') } : {};
  return { data: BUDDY('a', { size: c.size, base, poses }), bbs };
}

/* The screen and the window for a corner: the window four of her wide and tall, the screen wide
   and tall enough that only the room asked for is tight. */
export function scene(c: Corner) {
  const S = c.size, ww = 4 * S, wh = 4 * S, sw = ww + 12 * S, sh = c.above + wh + c.below;
  const x = c.side === 'right' ? sw - c.gap - ww : c.gap;
  return { screen: { x: 0, y: 0, w: sw, h: sh }, win: { x, y: c.above, w: ww, h: wh } };
}
/* how far a point is past a monitor's edges */
const gap = (b: Rect, x: number, y: number) => Math.max(0, b.x - x, x - b.x - b.w, b.y - y, y - b.y - b.h);
const where = (s: Surface) => s.kind === 'wall' ? (s.normal.x > 0 ? 'left' : 'right') : s.kind;

/* a tick as drawn; `dx`, `dy`: how far her window moved before it; `ends`: how far her ends reached
   off the screen as that tick's turn was drawn, when `easing.ends` says so; `shown`: whether any of
   her is on a monitor, and `endsOn`, whether any of each of her ends was, when `easing` says so */
export interface Seen { frame: number; pts: Pt[]; rot: number; k: number; win: number; off: number; surf: string; dx: number; dy: number; ends: number | null; shown: boolean; endsOn: boolean | null }
export interface Run {
  corner: Corner; went: boolean; frames: Seen[]; at: number; n: number;
  /* the first tick after the turn that no corner was drawn going round, and whether she stepped
     past, when `easing` says so */
  done: number; tip: boolean;
  /* once she's round, the most her middle moves in a tick climbing or crawling on, and turns */
  own: { mid: number; turn: number };
  /* over the turn: window overlap frames past 0.5 px, its deepest px, off-screen frames past 0.5 px, the furthest, and the
     biggest step of any edge (px), of her middle (px) and of her turn (degrees) */
  overlap: number; deepest: number; offFrames: number; furthest: number; move: number; mid: number; turn: number;
  /* the same, as drawn the tick before the turn starts and once it's well over: what her animation does anyway */
  ends: { win: number; off: number };
  /* over the turn, frame by frame: how deep into the window and how far off the screen */
  wins: number[]; offs: number[];
  /* over the turn, relative to her window as it moves: the biggest step of any edge and of her middle
     (px); and the furthest she's drawn off the screen past where her ends reach that tick */
  rel: { move: number; mid: number }; past: number;
  /* ticks drawn going round, whether the turn was cut short before its time was up, ticks her
     window moved, and ticks drawn going round wholly off the monitors while some of each of her
     ends was on one */
  eased: number; cut: boolean; carried: number; wholly: number;
}

/* Stands her by the corner, sends her round it, and watches until the turn is well over. */
/* `easing.corner`: set when a tick draws her going round a corner, so the turn is watched until it's
   verifiably over, and `easing.tip` when it steps past; `easing.ends`, how far off the screen her
   ends reach as it's drawn, `easing.endsOn`, whether some of each is on a monitor, and
   `easing.left`, how many ticks of the turn are left after this one. Without it, a turn is taken to be over a set time after it starts.
   `move`: her window moves `by` a tick for `ticks` ticks, starting `after` ticks into the turn.
   `monitors`: the monitors in place of the scene's one screen, from it and the window. */
export function run(c: Corner, o: { w?: (rects: Rectangle[]) => TestWorld; easing?: { corner: boolean; tip: boolean; ends?: number | null; endsOn?: boolean | null; left?: number }; move?: { by: Pt; after: number; ticks: number }; monitors?: (screen: Rect, win: Rect) => (Rect & { scale?: number })[] } = {}): Run {
  const S = c.size;
  const { screen: sr, win: wr } = scene(c), { data, bbs } = buddy(c), mons: (Rect & { scale?: number })[] = o.monitors ? o.monitors(sr, wr) : [sr];
  let rects = [...mons.map((m, i) => screen(i ? `s${i}` : 's', m.x, m.y, m.w, m.h, m.scale ?? 1)), windowRect('w', wr.x, wr.y, wr.w, wr.h, 1)];
  const w = o.w ? o.w(rects) : world(rects), pet = w.add(data);
  w.run(5);
  const find = (kind: string, n?: number) => w.terrain.surfaces().find(s => s.owner === 'w' && s.kind === kind && (n === undefined || s.normal.x === n))!;
  const len = (s: Surface) => s.to - s.from;
  /* the window's side she goes onto or comes off: its right side faces right */
  const sideN = c.side === 'right' ? 1 : -1, side = find('wall', sideN), top = find('floor'), under = find('ceil');
  let from: Surface, t: number, go: string, dir: number, to: string;
  if (c.way === 'top-side') { from = top; t = c.side === 'right' ? len(top) - .7 * S : .7 * S; go = 'climbGo'; dir = sideN; to = where(side); }
  else if (c.way === 'side-top') { from = side; t = 1.6 * S; go = 'climb'; dir = -1; to = 'floor'; }
  else if (c.way === 'side-under') { from = side; t = len(side) - 1.6 * S; go = 'climb'; dir = 1; to = 'ceil'; }
  else { from = under; t = c.side === 'right' ? len(under) - 1.6 * S : 1.6 * S; go = 'crawl'; dir = sideN; to = where(side); }
  pet.P.on = { surface: from, t }; const p = w.terrain.pointOn(from, t); pet.P.x = p.x; pet.P.y = p.y; pet.P.vx = pet.P.vy = 0;
  pet.go(go, { dir }); w.frame();
  /* As the overlay of the monitor under her middle draws her, at its scale: every overlay draws her
     the same size in its own pixels, so on a 150% monitor her box is half as big again. */
  const look = () => {
    let f = pet.frame({ x: 0, y: 0, scale: 1 }), d = outline(f, bbs.get(f.src!)!);
    const mx = d.pts.reduce((a, p) => a + p.x, 0) / 4, my = d.pts.reduce((a, p) => a + p.y, 0) / 4;
    const m = mons.reduce((a, b) => (gap(b, mx, my) < gap(a, mx, my) ? b : a)), k = m.scale ?? 1;
    if (k !== 1) { f = pet.frame({ x: m.x, y: m.y, scale: k }); const o = outline(f, bbs.get(f.src!)!); d = { pts: o.pts.map(p => ({ x: m.x + p.x * k, y: m.y + p.y * k })), rot: o.rot }; }
    return { ...d, k, win: depthInto(d.pts, wr), off: outOfAll(d.pts, mons), shown: onAny(d.pts, mons), surf: pet.P.surf as string };
  };
  const frames: Seen[] = [];
  let at = -1;
  let done = -1, tip = false, began = -1, eased = 0, left = 0, cut = false, carried = 0;
  for (let i = 0; i < 2000 && (at < 0 || (o.easing ? done < 0 || i < done + 45 : i < at + Math.max(30, Math.ceil(.15 * S) + 20) + 15)); i++) {
    if (pet.P.state === 'climb' || pet.P.state === 'crawl' || pet.P.state === 'climbGo') pet.P.dur = 1e9;
    /* toward the corner till she's round it, so a turn back at the end doesn't keep her off it */
    if (at < 0 && (pet.P.state === 'climb' || pet.P.state === 'crawl')) pet.P.dir = dir;
    let dx = 0, dy = 0;
    if (o.move && began >= 0 && i - began > o.move.after && i - began <= o.move.after + o.move.ticks) {
      ({ x: dx, y: dy } = o.move.by); wr.x += dx; wr.y += dy; if (dx || dy) carried++;
      rects = rects.map(r => r.kind === 'window' ? { ...r, rect: { ...wr } } : r); w.sim.setRects(rects);
    }
    if (o.easing) { o.easing.corner = o.easing.tip = false; o.easing.ends = null; o.easing.endsOn = null; }
    w.frame();
    const now = look(); frames.push({ frame: i, ...now, dx, dy, ends: o.easing?.ends ?? null, endsOn: o.easing?.endsOn ?? null });
    if (began < 0 && o.easing?.corner) began = i;
    if (o.easing?.corner) { eased++; left = o.easing.left ?? 0; }
    if (at < 0 && now.surf === to) at = frames.length - 1;
    /* A turn drawn to its end leaves at most a tick or two of its time (stepping past finishes when
       she's there); one cut short leaves more, and she's drawn at her end at once. */
    if (o.easing && at >= 0 && done < 0 && frames.length - 1 > at && !o.easing.corner) { done = frames.length - 1; cut = eased > 0 && left > 2; }
    if (o.easing?.tip) tip = true;
  }
  const out: Run = { corner: c, went: at >= 0, frames, at, n: 0, overlap: 0, deepest: 0, offFrames: 0, furthest: 0, move: 0, mid: 0, turn: 0, ends: { win: 0, off: 0 }, wins: [], offs: [], done, tip, own: { mid: 0, turn: 0 }, rel: { move: 0, mid: 0 }, past: 0, eased, cut, carried, wholly: 0 };
  if (at < 0) return out;
  /* the turn: from the tick before it starts to well after it's drawn, which takes longer for a bigger buddy */
  const long = o.easing ? done - at + 2 : Math.max(30, Math.ceil(.15 * S) + 20), span = frames.slice(Math.max(0, at - 1), at + long), before = frames[Math.max(0, at - 1)]!, after = frames[Math.min(frames.length - 1, at + long + 10)]!;
  /* Once she's verifiably round, after is the most of the 40 ticks that follow: her climbing tips
     her in and out of the wall as it goes. */
  const later = o.easing ? frames.slice(done + 1, done + 41) : [after];
  out.ends = { win: Math.max(before.win, ...later.map(f => f.win)), off: Math.max(before.off, ...later.map(f => f.off)) };
  const centre = (f: Seen) => ({ x: f.pts.reduce((a, p) => a + p.x, 0) / 4, y: f.pts.reduce((a, p) => a + p.y, 0) / 4 });
  for (let i = 1; i < later.length; i++) {
    const a = centre(later[i - 1]!), b = centre(later[i]!);
    out.own.mid = Math.max(out.own.mid, Math.hypot(b.x - a.x, b.y - a.y)); out.own.turn = Math.max(out.own.turn, Math.abs(((later[i]!.rot - later[i - 1]!.rot + 540) % 360) - 180));
  }
  out.wins = span.map(f => f.win); out.offs = span.map(f => f.off);
  const mid = (f: Seen) => ({ x: f.pts.reduce((a, p) => a + p.x, 0) / 4, y: f.pts.reduce((a, p) => a + p.y, 0) / 4 });
  const aabb = (f: Seen) => ({ x0: Math.min(...f.pts.map(p => p.x)), x1: Math.max(...f.pts.map(p => p.x)), y0: Math.min(...f.pts.map(p => p.y)), y1: Math.max(...f.pts.map(p => p.y)) });
  for (let i = 0; i < span.length; i++) {
    const f = span[i]!;
    if (f.win > .5) out.overlap++;
    if (f.off > .5) out.offFrames++;
    out.deepest = Math.max(out.deepest, f.win); out.furthest = Math.max(out.furthest, f.off);
    if (!i) continue;
    out.turn = Math.max(out.turn, Math.abs(((f.rot - span[i - 1]!.rot + 540) % 360) - 180));
    /* Drawn by another overlay, at another scale, she's another size: no move of hers (the
       mixed-scale known issue). */
    if (f.k !== span[i - 1]!.k) continue;
    const a = aabb(span[i - 1]!), b = aabb(f), m0 = mid(span[i - 1]!), m1 = mid(f);
    out.move = Math.max(out.move, Math.abs(b.x0 - a.x0), Math.abs(b.x1 - a.x1), Math.abs(b.y0 - a.y0), Math.abs(b.y1 - a.y1));
    out.mid = Math.max(out.mid, Math.hypot(m1.x - m0.x, m1.y - m0.y));
    out.rel.move = Math.max(out.rel.move, Math.abs(b.x0 - a.x0 - f.dx), Math.abs(b.x1 - a.x1 - f.dx), Math.abs(b.y0 - a.y0 - f.dy), Math.abs(b.y1 - a.y1 - f.dy));
    out.rel.mid = Math.max(out.rel.mid, Math.hypot(m1.x - m0.x - f.dx, m1.y - m0.y - f.dy));
  }
  /* Each tick against how far her ends reach off the screen that same tick. A tick not drawn going
     round a corner is drawn where she is, which is its own end. */
  out.past = Math.max(...span.map(f => f.ends === null ? 0 : f.off - Math.max(0, f.ends)));
  out.wholly = span.filter(f => f.endsOn && !f.shown).length;
  return out;
}

/* Tight and roomy corners: each way round, each side, sizes from 64 to 512 px, tall and square art,
   her main image turned and her own climbing art, and the room beside, above or below the window
   from her height to a size and a half, or plenty. */
export function corners(o: { sizes?: number[]; rooms?: number[]; both?: boolean } = {}): Corner[] {
  const out: Corner[] = [], sizes = o.sizes || [64, 120, 240, 512], rooms = o.rooms || [1.05, 1.15, 1.3, 1.45, 1.6];
  for (const size of sizes) for (const shape of ['tall', 'square'] as const) for (const art of ['main', 'own'] as const) for (const side of ['right', 'left'] as const) for (const way of ['top-side', 'side-top', 'side-under', 'under-side'] as const) {
    const roomy = 5 * size, tightOf = way === 'side-under' || way === 'under-side' ? 'below' : 'above';
    for (const room of rooms) {
      /* tight beside, roomy above and below */
      out.push({ way, side, size, shape, art, gap: Math.round(room * size), above: roomy, below: roomy });
      /* tight above (or below), roomy beside */
      out.push({ way, side, size, shape, art, gap: roomy, above: tightOf === 'above' ? Math.round(room * size) : roomy, below: tightOf === 'below' ? Math.round(room * size) : roomy });
      /* tight both ways: the window in a corner of the screen */
      if (o.both) out.push({ way, side, size, shape, art, gap: Math.round(room * size), above: tightOf === 'above' ? Math.round(room * size) : roomy, below: tightOf === 'below' ? Math.round(room * size) : roomy });
    }
    /* roomy all round */
    out.push({ way, side, size, shape, art, gap: roomy, above: roomy, below: roomy });
  }
  return out;
}
/* Monitors in place of a corner's one screen, as people set them up, each with how her window moves
   across the seam toward the tight edge, 6 px a tick:
   - split: the screen in two at the corner, give or take half her size, so the room is the same;
   - step: a second monitor past the tight edge, its edge a step at the corner, give or take half
     her size, so past the seam on the window's side of the step there's no monitor;
   - small: a third the size past the tight edge, flush with the corner's side of the screen or the
     far one;
   - three: the screen in three, the seams half her size either side of the corner;
   - a step further from the corner, a size and a half, and a step onto a monitor at 150%;
   - apart: the screen in two with a gap of half her size between them, at the corner's point;
   - hole: the screen in four round a 16 px hole, by the corner where she swings round it. */
export type Layout = { name: string; monitors: (screen: Rect, win: Rect) => (Rect & { scale?: number })[]; across: Pt; gap?: number };
export function layouts(c: Corner): Layout[] {
  const S = c.size, beside = c.gap < 5 * S, low = c.way === 'side-under' || c.way === 'under-side', right = c.side === 'right';
  const P = (w: Rect) => ({ x: right ? w.x + w.w : w.x, y: low ? w.y + w.h : w.y });
  const across = beside ? { x: right ? 6 : -6, y: 0 } : { x: 0, y: low ? 6 : -6 }, out: Layout[] = [];
  for (const d of [-.5, 0, .5]) out.push({ name: `split ${d}`, across, monitors: (sr, wr) => {
    if (beside) { const x = Math.round(P(wr).x + d * S); return [{ ...sr, w: x - sr.x }, { ...sr, x, w: sr.x + sr.w - x }]; }
    const y = Math.round(P(wr).y + d * S); return [{ ...sr, h: y - sr.y }, { ...sr, y, h: sr.y + sr.h - y }];
  } });
  for (const [d, scale] of [[-.5, 1], [.5, 1], [-1.5, 1], [1.5, 1], [-.5, 1.5], [.5, 1.5]] as const) out.push({ name: `step${scale === 1 ? '' : '-scale'} ${d}`, across, monitors: (sr, wr) => {
    if (beside) { const y = Math.round(P(wr).y + d * S), x = right ? sr.x + sr.w : sr.x - sr.w; return [sr, { x, y: low ? y - sr.h : y, w: sr.w, h: sr.h, scale }]; }
    const x = Math.round(P(wr).x + d * S), y = low ? sr.y + sr.h : sr.y - sr.h; return [sr, { x: right ? x - sr.w : x, y, w: sr.w, h: sr.h, scale }];
  } });
  for (const far of [false, true]) out.push({ name: `small ${far ? 'far' : 'near'}`, across, monitors: sr => {
    if (beside) { const h = Math.round(sr.h / 3); return [sr, { x: right ? sr.x + sr.w : sr.x - sr.w / 2, y: low !== far ? sr.y + sr.h - h : sr.y, w: sr.w / 2, h }]; }
    const w = Math.round(sr.w / 3); return [sr, { x: right !== far ? sr.x + sr.w - w : sr.x, y: low ? sr.y + sr.h : sr.y - sr.h / 2, w, h: sr.h / 2 }];
  } });
  out.push({ name: 'three', across, monitors: (sr, wr) => {
    if (beside) { const a = Math.round(P(wr).x - .5 * S), b = Math.round(P(wr).x + .5 * S); return [{ ...sr, w: a - sr.x }, { ...sr, x: a, w: b - a }, { ...sr, x: b, w: sr.x + sr.w - b }]; }
    const a = Math.round(P(wr).y - .5 * S), b = Math.round(P(wr).y + .5 * S); return [{ ...sr, h: a - sr.y }, { ...sr, y: a, h: b - a }, { ...sr, y: b, h: sr.y + sr.h - b }];
  } });
  out.push({ name: 'apart', across, gap: Math.round(.5 * S), monitors: (sr, wr) => {
    const g = Math.round(.5 * S);
    if (beside) { const x = Math.round(P(wr).x); return right ? [{ ...sr, w: x - sr.x }, { ...sr, x: x + g, w: sr.x + sr.w - x - g }] : [{ ...sr, w: x - g - sr.x }, { ...sr, x, w: sr.x + sr.w - x }]; }
    const y = Math.round(P(wr).y + (low ? -.05 : .05) * S); return low ? [{ ...sr, h: y - g - sr.y }, { ...sr, y, h: sr.y + sr.h - y }] : [{ ...sr, h: y - sr.y }, { ...sr, y: y + g, h: sr.y + sr.h - y - g }];
  } });
  out.push({ name: 'hole', across, gap: 16, monitors: (sr, wr) => {
    const hx = Math.round(P(wr).x + (right ? .3 : -.3) * S) - 8, hy = Math.round(P(wr).y + (low ? .3 : -.3) * S) - 8;
    return [{ ...sr, w: hx - sr.x }, { ...sr, x: hx + 16, w: sr.x + sr.w - hx - 16 }, { x: hx, y: sr.y, w: 16, h: hy - sr.y }, { x: hx, y: hy + 16, w: 16, h: sr.y + sr.h - hy - 16 }];
  } });
  return out;
}
export const label = (c: Corner) => `${c.way} ${c.side} ${c.size} ${c.shape} ${c.art} gap ${(c.gap / c.size).toFixed(2)} above ${(c.above / c.size).toFixed(2)} below ${(c.below / c.size).toFixed(2)}`;

/* The runs the multi-monitor test draws: every tight corner still on one layout (every layout at
   512 px), and moving on one layout with one move, picked by a fixed draw so the same runs are
   drawn on any version of the engine (multi-7c2e3c7.json holds what 7c2e3c7 drew). */
export type Sampled = { c: Corner; name: string; layout: Layout; move?: { by: Pt; after: number; ticks: number } };
export function sampled(): Sampled[] {
  const draw = mulberry32(23), out: Sampled[] = [], tight = corners({ rooms: [1.05, 1.3] }).filter(c => !(c.gap >= 5 * c.size && c.above >= 5 * c.size && c.below >= 5 * c.size));
  const pick = <T,>(xs: T[]) => xs[Math.floor(draw() * xs.length)]!;
  for (const c of tight) {
    const all = layouts(c);
    for (const l of c.size === 512 ? all : [pick(all)]) out.push({ c, name: `${label(c)} on ${l.name}`, layout: l });
    const l = pick(all), how = pick(['across', 'back', 'drift'] as const);
    const move = how === 'drift' ? { by: { x: Math.round(draw() * 12 - 6) / 2, y: Math.round(draw() * 12 - 6) / 2 }, after: Math.floor(draw() * 12), ticks: 5 + Math.floor(draw() * 25) }
      : { by: how === 'across' ? l.across : { x: -l.across.x, y: -l.across.y }, after: 0, ticks: 20 };
    out.push({ c, name: `${label(c)} on ${l.name}, her window moving ${how}`, layout: l, move });
  }
  return out;
}

/* The runs the one-monitor stepping-past test draws: every snug room at every size still; moving,
   every tight corner at 512 px pushed toward the screen's edge and drifting at random, and at the
   other sizes a random drift on a third of them, drawn, so each placement (tight beside, above or
   below, or both) has its share. */
export const SNUG = [.9, .95, 1, 1.02];
export function oneRuns(): { c: Corner; move?: { by: Pt; after: number; ticks: number } }[] {
  const draw = mulberry32(17), out: { c: Corner; move?: { by: Pt; after: number; ticks: number } }[] = [];
  const roomy = (c: Corner) => c.gap >= 5 * c.size && c.above >= 5 * c.size && c.below >= 5 * c.size;
  for (const c of corners({ both: true, rooms: SNUG })) if (!roomy(c)) out.push({ c });
  const tight = [...corners({ both: true }), ...corners({ both: true, rooms: SNUG })].filter(c => !roomy(c));
  tight.forEach(c => {
    const toward = c.way === 'side-under' || c.way === 'under-side' ? { x: 0, y: 2 } : { x: 0, y: -2 }, edge = draw() < .5 ? { x: c.side === 'right' ? 2 : -2, y: 0 } : toward;
    const drift = () => ({ by: { x: Math.round(draw() * 12 - 6) / 2, y: Math.round(draw() * 12 - 6) / 2 }, after: Math.floor(draw() * 12), ticks: 5 + Math.floor(draw() * 25) });
    if (c.size === 512) { out.push({ c, move: { by: edge, after: 0, ticks: 10 } }); out.push({ c, move: drift() }); }
    else if (draw() < 1 / 3) out.push({ c, move: drift() });
  });
  return out;
}
