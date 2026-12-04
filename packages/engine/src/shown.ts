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

/* The shortest way to move a shape that's wholly off the monitors so `by` px of it is on the
   nearest, or null when some of it is on one already. Two shapes apart are nearest at a corner of
   one, against a corner or an edge of the other. */
export function ontoNearest(pts: Pt[], rs: Rect[], by: number): Pt | null {
  if (!rs.length || onAny(pts, rs)) return null;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  let best: Pt | null = null, near: Rect = rs[0]!, d = Infinity;
  const take = (x: number, y: number, r: Rect) => { const l = Math.hypot(x, y); if (l < d) { d = l; best = { x, y }; near = r; } };
  for (const r of rs) {
    for (const p of pts) take(clamp(p.x, r.x, r.x + r.w) - p.x, clamp(p.y, r.y, r.y + r.h) - p.y, r);
    for (const q of [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }]) pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length]!, ex = b.x - a.x, ey = b.y - a.y, l = ex * ex + ey * ey, t = l ? clamp(((q.x - a.x) * ex + (q.y - a.y) * ey) / l, 0, 1) : 0;
      take(q.x - (a.x + t * ex), q.y - (a.y + t * ey), r);
    });
  }
  const v = best as Pt | null;
  if (!v) return null;
  if (d > 0) return { x: v.x * (d + by) / d, y: v.y * (d + by) / d };
  /* touching it, along an edge or at a corner: toward its middle */
  const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length, tx = near.x + near.w / 2 - cx, ty = near.y + near.h / 2 - cy, l = Math.hypot(tx, ty) || 1;
  return { x: tx / l * by, y: ty / l * by };
}
