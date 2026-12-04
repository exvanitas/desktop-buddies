/* Dangle legs: walking a window's top to its end, she sits on the edge now and then, her seat on the
   corner and her legs over the side, then goes back along it or hops off. Only where there's a drop
   for her legs, and a person's hands always win. */
import assert from 'node:assert';
import { test } from 'vitest';
import type { Rectangle } from '@buddies/terrain';
import { lively, type BuddyData, type Pace, type Pet, type Viewport } from '../src/index';
import { seatOf } from '../src/ledge';
import { PERCH_EASE } from '../src/look';
import { BUDDY, screen, windowRect, world, type TestWorld } from './support';

const VP: Viewport = { x: 0, y: 0, scale: 1 };
const FLOOR = 900;
const art = (n: string, y0: number, y1 = 1) => ({ frames: [{ src: `data:image/png;base64,${n}`, bb: { x0: .2, y0, x1: .8, y1 } }] });
/* Sitting she's .7 of her picture tall, so her seat is .8 down her Dangle legs art and her legs hang
   .2 of her size: 24 px at 120. */
const SITTER = (o: Partial<BuddyData> = {}) => BUDDY('a', { poses: { sit: art('U2', .3), dangle_legs: art('RA', .1) }, ...o });
const LEGS = 24, UP = 84;

/* A pace with nothing to pick but what's named. */
function only(weights: Record<string, number>, more: Partial<Pace> = {}): Pace {
  return { ...lively, ...more, weights: { ...Object.fromEntries(Object.keys(lively.weights).map(k => [k, 0])), ...weights } };
}
/* She walks, and always sits on an edge she can. */
const SITS = only({ walk: 1, edgeSit: 1 });

const hold = (pet: Pet) => { pet.go('sit'); pet.P.dur = 1e9; pet.P.chatT = 1e9; };
function placed(w: TestWorld, x: number, y: number, pet: Pet) {
  hold(pet);
  pet.go('air'); Object.assign(pet.P, { x, y: y - 2, vx: 0, vy: 0, thrown: false, hard: false, bound: null, on: null });
  assert.ok(w.until(() => pet.P.on && pet.P.state !== 'land', 200), 'stood');
  hold(pet);
  return pet;
}
/* On a window's top at x, walking one way, for as long as it takes. */
function walking(rects: Rectangle[], x: number, y: number, dir: number, o: { pace?: Pace; buddy?: BuddyData } = {}) {
  const w = world(rects, { pace: o.pace || SITS }), pet = placed(w, x, y, w.add(o.buddy || SITTER()));
  pet.go('walk', { dir }); pet.P.dur = 1e9;
  return { w, pet };
}
const WIN = () => [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300)];
/* where she's drawn from: the point of her picture put on what she's on */
const anchor = (pet: Pet) => { const f = pet.frame(VP); return { x: f.box.l + f.box.ox, y: f.box.t + f.box.oy, ay: f.box.oy, sx: f.parts!.sx }; };

test('her seat is found from her Sit art: from the top of her art down to it, she is as tall as sitting', () => {
  const s = seatOf(SITTER())!;
  assert.deepStrictEqual([+s.seat.toFixed(6), +s.legs.toFixed(6), +s.up.toFixed(6)], [.8, .2, .7]);
  /* a pose scale on either is her size there: taller sitting than this art, she has no legs to hang */
  assert.strictEqual(seatOf(SITTER({ poses: { sit: { ...art('U2', .3), scale: 1.4 }, dangle_legs: art('RA', .1) } })), null);
  const small = seatOf(SITTER({ poses: { sit: { ...art('U2', .3), scale: .8 }, dangle_legs: art('RA', .1) } }))!;
  assert.deepStrictEqual([+small.seat.toFixed(6), +small.legs.toFixed(6)], [.66, .34]);
  assert.strictEqual(seatOf(BUDDY()), null, 'no art of her own for it');
  assert.strictEqual(seatOf(SITTER({ poses: { sit: art('U2', .15), dangle_legs: art('RA', .1) } })), null, 'legs too short to hang');
});

for (const dir of [1, -1]) for (const faces of ['right', 'left'] as const) {
  test(`at the ${dir > 0 ? 'right' : 'left'} end of a window's top she sits on its corner, facing out, art facing ${faces}`, () => {
    const { w, pet } = walking(WIN(), 800, 400, dir, { buddy: SITTER({ faces }) });
    assert.ok(w.until(() => pet.P.state === 'perch', 2000), 'sat on the edge');
    w.run(PERCH_EASE + 2);
    const corner = dir > 0 ? 1100 : 500, a = anchor(pet);
    assert.strictEqual(pet.P.dir, dir, 'facing out');
    assert.deepStrictEqual([Math.round(a.x * 10) / 10, Math.round(a.y * 10) / 10], [corner, 400], 'her seat on the corner');
    assert.strictEqual(Math.round(a.ay * 10) / 10, .8 * 120, 'her seat, .8 down her picture');
    assert.strictEqual(Math.sign(a.sx), dir * (faces === 'right' ? 1 : -1), 'drawn facing out');
    assert.strictEqual(pet.frame(VP).stage.split(' ')[2], 'dangle_legs');
    /* still on the window's top, all of her footing on it */
    assert.strictEqual(pet.P.on!.surface.owner, 'w'); assert.strictEqual(pet.P.surf, 'floor');
  });
}

test('getting onto the edge and off it is drawn as a move, not a jump', () => {
  const { w, pet } = walking(WIN(), 900, 400, 1, { pace: only({ walk: 1, edgeSit: 1 }, { perch: [60, 60] }) });
  /* her middle, as drawn */
  const mid = () => { pet.frame(VP); return pet.center(); };
  let last = mid(), most = 0, sat = false, left = false;
  for (let i = 0; i < 400 && !left; i++) {
    w.frame();
    const a = mid();
    most = Math.max(most, Math.hypot(a.x - last.x, a.y - last.y)); last = a;
    if (pet.P.state === 'perch') sat = true; else if (sat) left = pet.P.state === 'walk';
    if (sat && pet.P.state === 'air') break;
  }
  assert.ok(sat, 'sat');
  assert.ok(most < 8, `moved ${most.toFixed(1)} px in one frame at most`);
});

test('her time up, she goes back along the top or hops off its end', () => {
  const after = new Set<string>();
  for (let seed = 1; seed <= 12; seed++) {
    const w = world(WIN(), { seed, pace: only({ walk: 1, edgeSit: 1 }, { perch: [30, 30] }) }), pet = placed(w, 900, 400, w.add(SITTER()));
    pet.go('walk', { dir: 1 }); pet.P.dur = 1e9;
    assert.ok(w.until(() => pet.P.state === 'perch', 2000));
    assert.ok(w.until(() => pet.P.state !== 'perch', 200));
    after.add(pet.P.state === 'walk' ? `walk ${pet.P.dir}` : pet.P.state);
  }
  assert.deepStrictEqual([...after].sort(), ['air', 'walk -1']);
});

/* Where she never sits. */
for (const [name, rects, x, y] of <[string, Rectangle[], number, number][]>[
  ["a screen's bottom edge", [screen('s', 0, 0, 1600, 900)], 1400, FLOOR],
  ['a window cut off at the monitor', [screen('s', 0, 0, 1600, 900), windowRect('w', 1000, 400, 600, 300, 1, { cut: ['right'] })], 1300, 400],
  ['a window whose side is the edge of the screen', [screen('s', 0, 0, 1600, 900), windowRect('w', 1000, 400, 600, 300)], 1300, 400],
  ['a drop too short for her legs', [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 2), windowRect('low', 1000, 400 + LEGS, 400, 200, 1)], 900, 400],
  ['a window beside it at the same height', [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 1), windowRect('next', 1100, 400, 300, 200, 2)], 900, 400],
  ['a window in front, over where she would sit', [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 1), windowRect('front', 1060, 250, 300, 120, 2)], 900, 400]
]) {
  test(`she never sits on ${name}`, () => {
    const { w, pet } = walking(rects, x, y, 1);
    let sat = false, turned = false;
    for (let i = 0; i < 1500 && !turned; i++) { w.frame(); sat ||= pet.P.state === 'perch'; turned = pet.P.dir === -1; }
    assert.ok(turned, 'reached the end');
    assert.strictEqual(sat, false);
  });
}

test('a drop just long enough for her legs will do', () => {
  const { w, pet } = walking([screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 2), windowRect('low', 1000, 400 + LEGS + 5, 400, 200, 1)], 900, 400, 1);
  assert.ok(w.until(() => pet.P.state === 'perch', 2000));
});

test('without her own art for it, or legs to hang, she never sits on an edge', () => {
  for (const buddy of [BUDDY(), SITTER({ poses: { sit: art('U2', .15), dangle_legs: art('RA', .1) } })]) {
    const { w, pet } = walking(WIN(), 900, 400, 1, { buddy });
    let sat = false;
    for (let i = 0; i < 600; i++) { w.frame(); sat ||= pet.P.state === 'perch'; }
    assert.strictEqual(sat, false);
  }
});

test('running, chasing or heading for a wall, she never stops to sit', () => {
  for (const go of ['run', 'climbGo', 'chase'] as const) {
    const w = world(WIN(), { pace: SITS }), pet = placed(w, 900, 400, w.add(SITTER()));
    w.sim.input.pointer(1500, 850);
    pet.go(go); pet.P.dur = 1e9; pet.P.dir = 1;
    let sat = false;
    for (let i = 0; i < 400; i++) { w.frame(); sat ||= pet.P.state === 'perch'; }
    assert.strictEqual(sat, false, go);
  }
});

test('asked for, she sits on an edge only where she could have come to it herself', () => {
  const { w, pet } = walking(WIN(), 800, 400, 1, { pace: only({}) });
  hold(pet);
  pet.act('dangle_legs'); w.frame();
  assert.strictEqual(pet.P.state, 'sit', 'in the middle of the top, nothing');
  pet.go('walk', { dir: 1 }); pet.P.dur = 1e9;
  assert.ok(w.until(() => pet.P.x >= 1100 - 37, 1000)); hold(pet);
  pet.act('dangle_legs'); w.frame();
  assert.strictEqual(pet.P.state, 'perch', 'at its end, she sits');
  /* on the screen's floor, nothing */
  const g = world([screen('s', 0, 0, 1600, 900)], { pace: only({}) }), q = placed(g, 1600 - 61, FLOOR, g.add(SITTER()));
  q.act('perch'); q.act('dangle_legs'); g.frame();
  assert.strictEqual(q.P.state, 'sit');
});

/* the person's hands win */
function perched() {
  const { w, pet } = walking(WIN(), 900, 400, 1);
  assert.ok(w.until(() => pet.P.state === 'perch', 2000));
  w.run(PERCH_EASE + 2);
  return { w, pet };
}

test('picked up off the edge, she is held at once, and let go she falls', () => {
  const { w, pet } = perched(), c = pet.center(), { input } = w.sim;
  input.down(pet.id, c.x, c.y); input.move(pet.id, c.x + 10, c.y - 10); w.frame();
  assert.strictEqual(pet.P.state, 'held');
  for (let i = 0; i < 20; i++) { input.move(pet.id, c.x + 10 + i * 5, c.y - 60); w.frame(); }
  assert.strictEqual(pet.P.state, 'held');
  assert.notStrictEqual(pet.frame(VP).stage.split(' ')[2], 'dangle_legs');
  input.up(pet.id); w.frame();
  assert.strictEqual(pet.P.state, 'air');
});

test('thrown from the edge, she flies', () => {
  const { w, pet } = perched(), c = pet.center(), { input } = w.sim;
  input.down(pet.id, c.x, c.y);
  let at = { x: c.x, y: c.y };
  for (let i = 0; i < 6; i++) { at = { x: at.x - 40, y: at.y - 30 }; input.move(pet.id, at.x, at.y); w.frame(); }
  input.up(pet.id); w.frame();
  assert.strictEqual(pet.P.state, 'air');
  assert.ok(pet.P.vx < 0, 'thrown the way she was flung');
});

test('clicked or petted on the edge, she gets up for it', () => {
  {
    const { w, pet } = perched(), c = pet.center();
    w.sim.input.down(pet.id, c.x, c.y); w.sim.input.up(pet.id); w.frame();
    assert.ok(['wave', 'spin'].includes(pet.P.state), pet.P.state);
  }
  {
    const { w, pet } = perched();
    pet.act('love'); w.frame();
    assert.strictEqual(pet.P.state, 'love');
  }
});

test('when the corner loses its room, she gets up: a window raised in front of it, or the window closing', () => {
  {
    const { w, pet } = perched();
    w.sim.setRects([...WIN(), windowRect('front', 1050, 300, 300, 300, 5)]);
    w.run(3);
    assert.notStrictEqual(pet.P.state, 'perch');
  }
  {
    const { w, pet } = perched();
    w.sim.setRects([screen('s', 0, 0, 1600, 900)]);
    w.run(3);
    assert.notStrictEqual(pet.P.state, 'perch');
  }
});

test('carried along on a window that moves, she stays sat on its corner', () => {
  const { w, pet } = perched();
  for (let i = 1; i <= 10; i++) { w.sim.setRects([screen('s', 0, 0, 1600, 900), windowRect('w', 500 - i * 3, 400 + i * 2, 600, 300)]); w.frame(); }
  assert.strictEqual(pet.P.state, 'perch');
  w.run(PERCH_EASE + 2);
  const a = anchor(pet);
  assert.deepStrictEqual([Math.round(a.x), Math.round(a.y)], [1100 - 30, 420]);
});
