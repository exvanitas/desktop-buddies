/* How far off the monitors a turned box reaches: any point of it, not just its corners. */
import assert from 'node:assert';
import { test } from 'vitest';
import { boxAt, offAll, onAny, ontoNearest } from './off';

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

test('wholly off the monitors, the shortest way onto the nearest, by as much as asked', () => {
  const two = [{ x: 0, y: 0, w: 1000, h: 1000 }, { x: 1100, y: 0, w: 1000, h: 1000 }];
  const pts = boxAt({ x: 1040, y: 500 }, 0, { w: 40, h: 40 }), by = ontoNearest(pts, two, 1)!;
  assert.deepStrictEqual(by, { x: -21, y: 0 });
  assert.ok(onAny(pts.map(p => ({ x: p.x + by.x, y: p.y + by.y })), two));
  assert.strictEqual(ontoNearest(boxAt({ x: 900, y: 500 }, 0, { w: 40, h: 40 }), two, 1), null);
  /* turned, nearest at its corner */
  const t = boxAt({ x: 1050, y: 500 }, 45, { w: 40, h: 40 }), m = ontoNearest(t, two, 1)!;
  assert.ok(onAny(t.map(p => ({ x: p.x + m.x, y: p.y + m.y })), two) && Math.hypot(m.x, m.y) < 50 - 20 * Math.SQRT2 + 1 + 1e-6, JSON.stringify(m));
});
