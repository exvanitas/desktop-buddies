/* How far off the monitors a turned box reaches: any point of it, not just its corners. */
import assert from 'node:assert';
import { test } from 'vitest';
import { asOne, boxAt, drawnOn, keptShown, offAll, onAny, shows, toShow } from './off';

const STEP = [{ x: 0, y: 0, w: 1920, h: 1080 }, { x: 1920, y: 360, w: 1920, h: 1080 }];

test('a box turned over a step between monitors: its corners are on them, the middle of an edge isn\'t', () => {
  /* 120 px, turned 45 degrees over the step's corner: the top corner on the first monitor, the right
     one on the second, and the edge between them 32.43 px past both */
  const box = boxAt({ x: 1910, y: 370 }, 45, { w: 120, h: 120 });
  assert.ok(Math.abs(offAll(box, STEP) - 32.43) < .5, String(offAll(box, STEP)));
});

test('one monitor, or all of her on one of two: her corners say it, and it\'s exact', () => {
  const one = [{ x: 0, y: 0, w: 1000, h: 800 }];
  assert.strictEqual(offAll(boxAt({ x: 990, y: 400 }, 0, { w: 100, h: 100 }), one), 40);
  assert.strictEqual(offAll(boxAt({ x: 500, y: 400 }, 30, { w: 100, h: 100 }), one), 0);
  assert.strictEqual(offAll(boxAt({ x: 1000, y: 700 }, 0, { w: 100, h: 100 }), STEP), 0);
  /* straddling the seam where the two meet edge to edge: on them all along */
  assert.ok(offAll(boxAt({ x: 1920, y: 700 }, 20, { w: 100, h: 100 }), STEP) < .5);
});

test('a hole between monitors under the middle of her box is counted', () => {
  /* two monitors 100 px apart, her box over the gap, all four corners on one or the other */
  const gap = [{ x: 0, y: 0, w: 1000, h: 1000 }, { x: 1100, y: 0, w: 1000, h: 1000 }];
  const off = offAll(boxAt({ x: 1050, y: 500 }, 0, { w: 400, h: 200 }), gap);
  assert.ok(Math.abs(off - 50) < .5, String(off));
});

test('a hole with monitors all round it, under the middle of her box, is counted exactly', () => {
  /* Astra's: four monitors round a 16 px square hole, her 100 px box square over it: every corner
     and every edge on a monitor, the middle of the hole 8 px off them */
  const hole = [{ x: 0, y: 0, w: 1000, h: 2000 }, { x: 1016, y: 0, w: 1000, h: 2000 }, { x: 1000, y: 0, w: 16, h: 1000 }, { x: 1000, y: 1016, w: 16, h: 984 }];
  const box = boxAt({ x: 1008, y: 1008 }, 0, { w: 100, h: 100 });
  assert.ok(Math.abs(offAll(box, hole) - 8) < 1e-6, String(offAll(box, hole)));
  /* turned, the same */
  assert.ok(Math.abs(offAll(boxAt({ x: 1008, y: 1008 }, 30, { w: 100, h: 100 }), hole) - 8) < 1e-6);
  /* and moved so the hole is under one corner, only that corner's share of it */
  const off = offAll(boxAt({ x: 1060, y: 1060 }, 0, { w: 100, h: 100 }), hole);
  assert.ok(Math.abs(off - 6) < 1e-6, String(off));
});

test('some of her on a monitor: sharing any area with one, not touching it along an edge', () => {
  const two = [{ x: 0, y: 0, w: 1000, h: 1000 }, { x: 1100, y: 0, w: 1000, h: 1000 }];
  assert.ok(onAny(boxAt({ x: 1050, y: 500 }, 0, { w: 80, h: 80 }), two) === false, 'wholly in the gap');
  assert.ok(onAny(boxAt({ x: 1050, y: 500 }, 0, { w: 100, h: 100 }), two) === false, 'touching both along an edge');
  assert.ok(onAny(boxAt({ x: 1050, y: 500 }, 0, { w: 101, h: 100 }), two), 'half a pixel on each');
  /* turned 45 degrees, its corner just over the first one's edge */
  assert.ok(onAny(boxAt({ x: 1050, y: 500 }, 45, { w: 72, h: 72 }), two));
  assert.ok(!onAny(boxAt({ x: 1050, y: 500 }, 45, { w: 70, h: 70 }), two));
});

/* moved by v */
const by = (pts: { x: number; y: number }[], v: { x: number; y: number }) => pts.map(p => ({ x: p.x + v.x, y: p.y + v.y }));

test('what an overlay shows of her: at least 8 px along each of her sides, or all of her where she\'s smaller', () => {
  const r = { x: 0, y: 0, w: 100, h: 100 };
  assert.ok(shows(boxAt({ x: 50, y: 50 }, 30, { w: 40, h: 40 }), r, 8));
  /* 8 px in across her width, all of her height: shows */
  assert.ok(shows(boxAt({ x: 112, y: 50 }, 0, { w: 40, h: 20 }), r, 8));
  /* 7 px in: doesn't */
  assert.ok(!shows(boxAt({ x: 113, y: 50 }, 0, { w: 40, h: 20 }), r, 8));
  /* a 6 px sliver of a buddy 6 px wide: all of her shows */
  assert.ok(shows(boxAt({ x: 97, y: 50 }, 0, { w: 6, h: 20 }), r, 8));
  /* Astra's: a box touching the monitor along one line only shares no area, and shows nothing */
  assert.ok(!shows([{ x: 99, y: 100 }, { x: 119, y: 100 }, { x: 119, y: 120 }, { x: 99, y: 120 }], r, 8));
  /* turned 45 degrees, its corner 8 px in: an 8 px box turned as she is doesn't fit in that corner */
  assert.ok(!shows(boxAt({ x: 100 + 20 * Math.SQRT2 - 8, y: 50 }, 45, { w: 40, h: 40 }), r, 8));
});

test('the shortest move that shows her: exact, and none when she shows already', () => {
  const r = { x: 0, y: 0, w: 100, h: 100 };
  /* Astra's: a frame at [105,125] x [100,120] by a monitor at [0,100]^2: 13 px left and 8 up */
  const pts = [{ x: 105, y: 100 }, { x: 125, y: 100 }, { x: 125, y: 120 }, { x: 105, y: 120 }], t = toShow(pts, r, 8)!;
  assert.ok(Math.abs(t.x + 13) < 1e-9 && Math.abs(t.y + 8) < 1e-9, JSON.stringify(t));
  assert.ok(shows(by(pts, t), r, 8));
  assert.deepStrictEqual(toShow(boxAt({ x: 50, y: 50 }, 10, { w: 40, h: 40 }), r, 8), { x: 0, y: 0 });
  /* turned: moved so an 8 px box turned as she is fits, no further */
  const q = boxAt({ x: 140, y: 50 }, 45, { w: 40, h: 40 }), m = toShow(q, r, 8)!;
  assert.ok(shows(by(q, { x: m.x * .9999, y: m.y }), r, 8) === false && shows(by(q, { x: m.x * 1.001, y: m.y }), r, 8), JSON.stringify(m));
  /* a monitor smaller than that can't show it */
  assert.strictEqual(toShow(q, { x: 0, y: 0, w: 5, h: 5 }, 8), null);
});

test('kept shown: on the nearest overlay, each drawing her at its own scale about the point she\'s placed at', () => {
  /* Sol's: a 100% monitor above y = 4, a 200% one below y = 84, a 12 px upright box by the upper
     one's edge: the upper overlay draws it 12 px, the lower 24 px about the point she's placed at */
  const over = [{ rect: { x: -3000, y: -3000, w: 6000, h: 3004 }, scale: 1 }, { rect: { x: -3000, y: 84, w: 6000, h: 3000 }, scale: 2 }];
  const at = { x: 0, y: 9 }, m = { x: 0, y: 9 }, z = { w: 12, h: 12 }, k = 2;
  const seen = (v: { x: number; y: number }) => over.some(o => shows(drawnOn({ x: at.x + v.x, y: at.y + v.y }, { x: m.x + v.x, y: m.y + v.y }, 0, z, k, o.scale), o.rect, 8 * o.scale));
  assert.ok(!seen({ x: 0, y: 0 }), 'not seen as placed');
  const t = keptShown(at, m, 0, z, k, over);
  assert.ok(seen(t), JSON.stringify(t));
  /* the upper one is nearer: it draws her 6 px, so all of her shows there 8 px up, a 200% one 81 px down */
  assert.ok(Math.abs(t.x) < 1e-9 && Math.abs(t.y + 8.5) < 1e-6, JSON.stringify(t));
  assert.deepStrictEqual(keptShown({ x: 0, y: -50 }, { x: 0, y: -50 }, 0, z, k, over), { x: 0, y: 0 });
  /* no monitors, or none with area: nothing to do */
  assert.deepStrictEqual(keptShown(at, m, 0, z, k, []), { x: 0, y: 0 });
  assert.deepStrictEqual(keptShown(at, m, 0, z, k, [{ rect: { x: 0, y: 0, w: 0, h: 0 }, scale: 1 }]), { x: 0, y: 0 });
});

test('one screen: one monitor, or monitors side by side at one scale making one rectangle', () => {
  const m = (x: number, y: number, w: number, h: number, scale = 1) => ({ rect: { x, y, w, h }, scale });
  assert.ok(asOne([]) && asOne([m(0, 0, 1920, 1080, 1.5)]));
  assert.ok(asOne([m(0, 0, 960, 1080), m(960, 0, 960, 1080)]));
  assert.ok(asOne([m(0, 0, 640, 1080), m(640, 0, 640, 1080), m(1280, 0, 640, 1080)]));
  /* a step, a gap, another scale */
  assert.ok(!asOne([m(0, 0, 1920, 1080), m(1920, 360, 1920, 1080)]));
  assert.ok(!asOne([m(0, 0, 1920, 1080), m(2000, 0, 1920, 1080)]));
  assert.ok(!asOne([m(0, 0, 960, 1080), m(960, 0, 960, 1080, 2)]));
});
