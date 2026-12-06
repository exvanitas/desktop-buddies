/* Where a turned box is on a set of monitors, exactly: whether any of it is on one, how far off
   them any point of it is, and the shortest way back onto the nearest. The engine and its tests
   measure her with these, and no other engine code is here, so a test that mocks the rest of the
   engine still measures with the same. */
export interface Pt { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

/* how far a point is past a rectangle's edges, along whichever axis it's furthest past */
const gap = (p: Pt, r: Rect) => Math.max(0, r.x - p.x, p.x - r.x - r.w, r.y - p.y, p.y - r.y - r.h);
/* how far a point is from the nearest of them */
export const away = (p: Pt, rs: Rect[]) => Math.min(...rs.map(r => gap(p, r)));

/* the corners of a box this size, turned this far, with its middle at m, in order round it */
export function boxAt(m: Pt, rot: number, z: { w: number; h: number }): Pt[] {
  const r = rot * (Math.PI / 180), u = { x: Math.sin(r) * z.h / 2, y: -Math.cos(r) * z.h / 2 }, v = { x: Math.cos(r) * z.w / 2, y: Math.sin(r) * z.w / 2 };
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([i, j]) => ({ x: m.x + i! * u.x + j! * v.x, y: m.y + i! * u.y + j! * v.y }));
}

/* Whether a convex shape, its corners in order round it, and a rectangle share any area: no line
   parts them (touching along an edge shares none). */
export function overlaps(pts: Pt[], r: Rect) {
  const rc = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
  const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }, ...pts.map((a, i) => { const b = pts[(i + 1) % pts.length]!; return { x: a.y - b.y, y: b.x - a.x }; })];
  for (const a of axes) {
    if (!a.x && !a.y) continue;
    const l = Math.hypot(a.x, a.y), p = pts.map(q => (q.x * a.x + q.y * a.y) / l), q = rc.map(c => (c.x * a.x + c.y * a.y) / l);
    if (Math.min(Math.max(...p), Math.max(...q)) - Math.max(Math.min(...p), Math.min(...q)) <= 1e-9) return false;
  }
  return true;
}
/* Some of it is on a monitor. */
export const onAny = (pts: Pt[], rs: Rect[]) => rs.some(r => overlaps(pts, r));

/* Whether every point of it is within d of a monitor: what's left of it once the monitors, grown
   by d, are taken away, is nothing. Cut into the cells their edges make, a cell either lies on one
   of them or on none. */
function within(pts: Pt[], rs: Rect[], d: number) {
  const g = rs.map(r => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d }));
  const x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x)), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y));
  const cut = (lo: number, hi: number, at: number[]) => [lo, hi, ...at.filter(v => v > lo && v < hi)].sort((a, b) => a - b);
  const xs = cut(x0, x1, g.flatMap(r => [r.x, r.x + r.w])), ys = cut(y0, y1, g.flatMap(r => [r.y, r.y + r.h]));
  for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < ys.length; j++) {
    const cell = { x: xs[i]!, y: ys[j]!, w: xs[i + 1]! - xs[i]!, h: ys[j + 1]! - ys[j]! }, mx = cell.x + cell.w / 2, my = cell.y + cell.h / 2;
    if (!(cell.w > 0 && cell.h > 0) || g.some(r => mx > r.x && mx < r.x + r.w && my > r.y && my < r.y + r.h)) continue;
    if (overlaps(pts, cell)) return false;
  }
  return true;
}

/* How far off the monitors any point of a convex shape is. With one monitor its corners say it:
   how far a point is past one rectangle only grows away from it. With more, along an edge it's
   the least, over the monitors, of the most of five straight lines, so its furthest is at an end
   or where two monitors' lines cross; inside, a hole between monitors can be further off than any
   edge, and there it's found by halving: whether all of it is within d of them is exact. */
export function offBy(pts: Pt[], rs: Rect[]) {
  if (!rs.length) return 0;
  let worst = Math.max(...pts.map(p => away(p, rs)));
  if (rs.length < 2) return worst;
  for (let e = 0; e < pts.length; e++) {
    const a = pts[e]!, b = pts[(e + 1) % pts.length]!, dx = b.x - a.x, dy = b.y - a.y;
    const lines = rs.map(q => [[0, 0], [-dx, q.x - a.x], [dx, a.x - q.x - q.w], [-dy, q.y - a.y], [dy, a.y - q.y - q.h]] as const);
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) for (const [k1, c1] of lines[i]!) for (const [k2, c2] of lines[j]!) {
      const t = k1 === k2 ? -1 : (c2 - c1) / (k1 - k2);
      if (t > 0 && t < 1) worst = Math.max(worst, away({ x: a.x + t * dx, y: a.y + t * dy }, rs));
    }
  }
  if (within(pts, rs, worst + 1e-9)) return worst;
  let lo = worst, hi = worst + Math.max(...pts.map(p => Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y)));
  for (let i = 0; i < 60 && hi - lo > 1e-9; i++) { const mid = (lo + hi) / 2; if (within(pts, rs, mid)) hi = mid; else lo = mid; }
  return hi;
}

/* ---------- what an overlay shows of her ---------- */

/* Each monitor has an overlay of its own, and each draws her art the same size in its own CSS
   pixels, placed at the same point in the world (look.ts, frame): her drawing on an overlay at
   scale s is her box at her own scale k, grown about that point by s / k, and cut to the overlay's
   window. However she's moved or eased, it's the drawing each overlay makes that's seen. */
export interface Overlay { rect: Rect; scale: number }
/* the least of her an overlay shows for her to be seen there: this many CSS px, or all of her
   where she's smaller, along each of her own sides */
export const SHOWS = 8;

/* Her box as an overlay at scale s draws it: middle m, turned rot, her size z at her scale k,
   placed at `at`. */
export function drawnOn(at: Pt, m: Pt, rot: number, z: { w: number; h: number }, k: number, s: number): Pt[] {
  const f = s / k;
  return boxAt({ x: at.x + (m.x - at.x) * f, y: at.y + (m.y - at.y) * f }, rot, { w: z.w * f, h: z.h * f });
}

/* A frame as drawn: placed at `at`, the middle m of that frame's own art, turned rot, its art's
   size z at her scale k. */
export interface Art { at: Pt; m: Pt; rot: number; z: { w: number; h: number }; k: number }
/* What overlay o draws of a frame: its art's box at o's scale (artOn), drawn only where it shares
   some area with o's window (drawnBy); everything else is culled (look.ts, frame). The one measure
   of what's drawn: the cull and keptShown both use it. */
export const artOn = (o: Overlay, a: Art): Pt[] => drawnOn(a.at, a.m, a.rot, a.z, a.k, o.scale);
export const drawnBy = (o: Overlay, a: Art): boolean => o.rect.w > 0 && o.rect.h > 0 && overlaps(artOn(o, a), o.rect);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/* a segment ab and a rectangle meet (touching counts) */
function meets(a: Pt, b: Pt, r: Rect) {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.w - a.x], [-dy, a.y - r.y], [dy, r.y + r.h - a.y]] as const) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}
/* The shortest way to move a convex shape, its corners in order, so it meets a rectangle: none
   when it does. Apart, they're nearest at a corner of one against a corner or an edge of the
   other. */
function toMeet(pts: Pt[], r: Rect): Pt {
  if (pts.some((a, i) => meets(a, pts[(i + 1) % pts.length]!, r))) return { x: 0, y: 0 };
  const rc = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
  /* the rectangle inside the shape */
  const turn = pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]!; return s + a.x * b.y - a.y * b.x; }, 0);
  if (Math.abs(turn) > 1e-12 && pts.every((a, i) => { const b = pts[(i + 1) % pts.length]!; return Math.sign(turn) * ((b.x - a.x) * (rc[0]!.y - a.y) - (b.y - a.y) * (rc[0]!.x - a.x)) >= 0; })) return { x: 0, y: 0 };
  let best = { x: 0, y: 0 }, d = Infinity;
  const take = (x: number, y: number) => { const l = Math.hypot(x, y); if (l < d) { d = l; best = { x, y }; } };
  for (const p of pts) take(clamp(p.x, r.x, r.x + r.w) - p.x, clamp(p.y, r.y, r.y + r.h) - p.y);
  for (const q of rc) pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length]!, ex = b.x - a.x, ey = b.y - a.y, l = ex * ex + ey * ey, t = l ? clamp(((q.x - a.x) * ex + (q.y - a.y) * ey) / l, 0, 1) : 0;
    take(q.x - (a.x + t * ex), q.y - (a.y + t * ey));
  });
  return best;
}
/* The shortest way to move a turned box, its corners in order, so at least `d` px of it along each
   of its own sides (all of it, along a side shorter than that) shows inside r: none when it does
   already, and null when r is too small to show that much at all. That much of her shows where a
   box of it, turned as she is, fits in both: its middle is then in her box drawn in by half of it,
   and in r drawn in by half of what it spans across and down. */
export function toShow(pts: Pt[], r: Rect, d: number): Pt | null {
  const [p0, p1, , p3] = pts as [Pt, Pt, Pt, Pt], u = { x: p1.x - p0.x, y: p1.y - p0.y }, v = { x: p3.x - p0.x, y: p3.y - p0.y };
  const W = Math.hypot(u.x, u.y), H = Math.hypot(v.x, v.y), a = Math.min(d, W), b = Math.min(d, H);
  const fa = W ? a / (2 * W) : .5, fb = H ? b / (2 * H) : .5;
  const inner = [[fa, fb], [1 - fa, fb], [1 - fa, 1 - fb], [fa, 1 - fb]].map(([i, j]) => ({ x: p0.x + i! * u.x + j! * v.x, y: p0.y + i! * u.y + j! * v.y }));
  const ex = (W ? a * Math.abs(u.x) / W : 0) / 2 + (H ? b * Math.abs(v.x) / H : 0) / 2, ey = (W ? a * Math.abs(u.y) / W : 0) / 2 + (H ? b * Math.abs(v.y) / H : 0) / 2;
  if (r.w < 2 * ex || r.h < 2 * ey) return null;
  return toMeet(inner, { x: r.x + ex, y: r.y + ey, w: r.w - 2 * ex, h: r.h - 2 * ey });
}
/* At least that much of a box drawn by an overlay shows on it (a hair's give for rounding). */
export const shows = (pts: Pt[], r: Rect, d: number) => { const t = toShow(pts, r, d); return !!t && Math.hypot(t.x, t.y) <= 1e-6; };

/* Monitors that make one screen: all at one scale, and together one rectangle (they never overlap,
   so their areas add up to its). One monitor, or one split in two or three side by side. */
export function asOne(os: Overlay[]): boolean {
  if (!os.length || os.some(o => o.scale !== os[0]!.scale)) return os.length < 2;
  const x0 = Math.min(...os.map(o => o.rect.x)), y0 = Math.min(...os.map(o => o.rect.y)), x1 = Math.max(...os.map(o => o.rect.x + o.rect.w)), y1 = Math.max(...os.map(o => o.rect.y + o.rect.h));
  return Math.abs(os.reduce((a, o) => a + o.rect.w * o.rect.h, 0) - (x1 - x0) * (y1 - y0)) < .5;
}

/* The one place she's kept seen, after everything else: the shortest move of her drawing, placed at
   `at` with her middle m, turned rot, her size z at her scale k, so at least SHOWS CSS px of it
   along each of her sides shows on one overlay, the nearest; none when it does already. Shown
   that much, she shares area with its window, so that overlay draws her (drawnBy). It moves
   the point she's placed at, so every overlay's drawing moves by as much. Half a CSS px more, so
   the drawing shows that much however a frame's numbers are rounded (look.ts, frame). */
export function keptShown(at: Pt, m: Pt, rot: number, z: { w: number; h: number }, k: number, overlays: Overlay[]): Pt {
  let best: Pt | null = null, d = Infinity, s = 1;
  for (const o of overlays) {
    if (!(o.rect.w > 0 && o.rect.h > 0 && o.scale > 0)) continue;
    const pts = artOn(o, { at, m, rot, z, k }), r = o.rect;
    /* all of her drawn inside it shows all of her: nothing to work out, as on most ticks */
    if (pts.every(p => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h)) return { x: 0, y: 0 };
    const t = toShow(pts, r, SHOWS * o.scale);
    if (!t) continue;
    const l = Math.hypot(t.x, t.y);
    if (l <= 1e-9) return { x: 0, y: 0 };
    if (l < d) { d = l; best = t; s = o.scale; }
  }
  if (!best) return { x: 0, y: 0 };
  const t = best as Pt, more = (d + .5 * s) / d;
  return { x: t.x * more, y: t.y * more };
}
