/* Dangle legs: walking a window's top to its end, she sits on the edge now and then, her seat on the
   corner and her legs over the side, then goes back along it or hops off. Only where there's a drop
   for her legs, and a person's hands always win. */
import assert from 'node:assert';
import { test } from 'vitest';
import type { Rectangle } from '@buddies/terrain';
import { lively, type BuddyData, type Pace, type Pet, type Viewport } from '../src/index';
import { seatOf } from '../src/ledge';
import { PERCH_EASE } from '../src/look';
import { AGAIN } from '../src/ledge';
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
  const { w, pet } = walking(WIN(), 900, 400, 1, { pace: only({ walk: 1, edgeSit: 1, edgeLeap: 0 }, { perch: [60, 60] }) });
  /* her middle, as drawn */
  const mid = () => { pet.frame(VP); return pet.center(); };
  let last = mid(), most = 0, sat = false, after = 0;
  /* on until she's been off the edge for all of the move off it */
  for (let i = 0; i < 400 && after <= PERCH_EASE + 2; i++) {
    w.frame();
    const a = mid();
    if (pet.P.state === 'air') break;
    most = Math.max(most, Math.hypot(a.x - last.x, a.y - last.y)); last = a;
    if (pet.P.state === 'perch') sat = true; else if (sat) after++;
  }
  assert.ok(sat, 'sat');
  assert.ok(after > PERCH_EASE, 'got up and walked off');
  assert.ok(most < 8, `moved ${most.toFixed(1)} px in one frame at most`);
});

/* What she does after, for a few seeds, at those odds of leaving a window's top at its end. */
function after(edgeLeap: number) {
  const out = new Set<string>();
  for (let seed = 1; seed <= 12; seed++) {
    const w = world(WIN(), { seed, pace: only({ walk: 1, edgeSit: 1, edgeLeap }, { perch: [30, 30] }) }), pet = placed(w, 900, 400, w.add(SITTER()));
    pet.go('walk', { dir: 1 }); pet.P.dur = 1e9;
    assert.ok(w.until(() => pet.P.state === 'perch', 2000));
    assert.ok(w.until(() => pet.P.state !== 'perch', 200));
    out.add(pet.P.state === 'walk' ? `walk ${pet.P.dir}` : pet.P.state);
  }
  return [...out].sort();
}
test('her time up, she goes back along the top or hops off its end, at the odds of leaving a top at its end', () => {
  assert.deepStrictEqual(after(.5), ['air', 'walk -1']);
  assert.deepStrictEqual(after(0), ['walk -1'], 'with no leaps off ends, she never hops off');
  assert.deepStrictEqual(after(1), ['air']);
});

test('getting up to walk, she walks back along the top, away from the edge, even on a short top', () => {
  /* her footing at the right end of a 160 px top is .78 along it, where a walk would pick either way */
  for (let seed = 1; seed <= 12; seed++) {
    const w = world([screen('s', 0, 0, 1600, 900), windowRect('w', 940, 400, 160, 300)], { seed, pace: only({ walk: 1, edgeSit: 1 }, { perch: [30, 30] }) });
    const pet = placed(w, 1020, 400, w.add(SITTER()));
    pet.go('walk', { dir: 1 }); pet.P.dur = 1e9;
    assert.ok(w.until(() => pet.P.state === 'perch', 2000));
    assert.ok(w.until(() => pet.P.state !== 'perch', 200));
    assert.deepStrictEqual([pet.P.state, pet.P.dir], ['walk', -1], `seed ${seed}`);
  }
});

/* Where she never sits. */
for (const [name, rects, x, y] of <[string, Rectangle[], number, number][]>[
  ["a screen's bottom edge", [screen('s', 0, 0, 1600, 900)], 1400, FLOOR],
  ['a window cut off at the monitor', [screen('s', 0, 0, 1600, 900), windowRect('w', 1000, 400, 600, 300, 1, { cut: ['right'] })], 1300, 400],
  ['a window whose side is the edge of the screen', [screen('s', 0, 0, 1600, 900), windowRect('w', 1000, 400, 600, 300)], 1300, 400],
  /* the screen's floor is past it, but her sitting art would reach off the screen */
  ["a window whose side is 2 px short of the screen's edge", [screen('s', 0, 0, 1600, 900), windowRect('w', 998, 400, 600, 300)], 1300, 400],
  /* a monitor beside it, lower down: nothing beside her seat to show her legs on */
  ['a window flush with the edge of a monitor that has a lower one beside it', [screen('a', 0, 0, 1600, 900), screen('b', 1600, 500, 1600, 900), windowRect('w', 1000, 400, 600, 300)], 1300, 400],
  ['a drop too short for her legs', [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 2), windowRect('low', 1000, 400 + LEGS, 400, 200, 1)], 900, 400],
  ['a window beside it at the same height', [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 1), windowRect('next', 1100, 400, 300, 200, 2)], 900, 400],
  ['a window in front, over where she would sit', [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 1), windowRect('front', 1060, 250, 300, 120, 2)], 900, 400],
  ['a window behind, beside it at the same height', [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 2), windowRect('next', 1100, 400, 300, 200, 1)], 900, 400],
  ['a shallow window just past the corner', [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 2), windowRect('next', 1102, 400 + LEGS / 2, 300, 200, 1)], 900, 400],
  /* a wider monitor stacked under a narrower one: past the corner is off the upper one at her height */
  ['a corner flush with the edge of a monitor that has a wider one below', [screen('top', 0, 0, 1100, 600), screen('low', 0, 600, 1600, 600), windowRect('w', 500, 300, 600, 200)], 900, 300]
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
    /* rubbed: quick back and forth over her */
    const { w, pet } = perched(), c = pet.center(), { input } = w.sim;
    input.pointer(c.x, c.y); input.enter(pet.id);
    for (let i = 0; i < 8 && pet.P.state === 'perch'; i++) { input.move(pet.id, c.x + (i % 2 ? 30 : -30), c.y); w.frame(); }
    assert.strictEqual(pet.P.state, 'love');
  }
});

test('when the corner loses its room, she gets up: a window raised in front of her sitting art', () => {
  /* over her seated head past the corner, clear of her standing body: only the seated check sees it */
  const { w, pet } = perched();
  w.sim.setRects([...WIN(), windowRect('front', 1102, 330, 200, 30, 5)]);
  w.run(3);
  assert.notStrictEqual(pet.P.state, 'perch');
  assert.strictEqual(pet.P.on?.surface.owner, 'w', 'still on her window, not dropped from it');
});

test('the window she sits on closing, she falls', () => {
  const { w, pet } = perched();
  w.sim.setRects([screen('s', 0, 0, 1600, 900)]);
  w.run(3);
  assert.strictEqual(pet.P.state, 'air');
});

test('riding along on a window that moves, she stays sat on its corner while it still has room', () => {
  const { w, pet } = perched();
  for (let i = 1; i <= 10; i++) { w.sim.setRects([screen('s', 0, 0, 1600, 900), windowRect('w', 500 - i * 3, 400 + i * 2, 600, 300)]); w.frame(); }
  assert.strictEqual(pet.P.state, 'perch');
  w.run(PERCH_EASE + 2);
  const a = anchor(pet);
  assert.deepStrictEqual([Math.round(a.x), Math.round(a.y)], [1100 - 30, 420]);
});

test('when the window she rides on takes her corner where it has no room, she gets up', () => {
  const { w, pet } = perched();
  /* dragged right till its side is the screen's edge: nowhere past it for her legs */
  let x = 500;
  for (let i = 0; i < 200 && x < 1000; i++) { x = Math.min(1000, x + 4); w.sim.setRects([screen('s', 0, 0, 1600, 900), windowRect('w', x, 400, 600, 300)]); w.frame(); }
  w.run(2);
  assert.strictEqual(pet.P.on?.surface.owner, 'w', 'still on her window');
  assert.notStrictEqual(pet.P.state, 'perch');
});

test('a window closed under her, then her pose asked for before the next tick, does nothing', () => {
  const { w, pet } = walking(WIN(), 900, 400, 1, { pace: only({}) });
  assert.ok(w.until(() => pet.P.x >= 1100 - 37, 1000)); hold(pet);
  w.sim.setRects([screen('s', 0, 0, 1600, 900)]);
  pet.act('dangle_legs');
  assert.notStrictEqual(pet.P.state, 'perch');
  w.frame();
  assert.notStrictEqual(pet.P.state, 'perch');
});

test('asked for, she never sits on a corner her walk would be turned back from', () => {
  /* a window in front just past where she stops: her standing body can't step on, but it's above her sitting art */
  const rects = [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 1), windowRect('front', 1100, 400 - 120, 200, 30, 2)];
  const { w, pet } = walking(rects, 900, 400, 1, { pace: only({}) });
  assert.ok(w.until(() => pet.P.x >= 1100 - 37, 1000)); hold(pet);
  pet.act('dangle_legs'); w.frame();
  assert.notStrictEqual(pet.P.state, 'perch');
});

/* art twice as wide as her standing body */
const WIDE = () => SITTER({ poses: { sit: art('U2', .3), dangle_legs: { frames: [{ src: 'data:image/png;base64,Vw', bb: { x0: 0, y0: .1, x1: 1, y1: 1 } }] } } });
test('a window in front over only her sitting art, not her standing body, keeps her off that corner', () => {
  /* her sitting art reaches 60 px past the corner, her standing body 36 */
  const rects = [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 1), windowRect('front', 1100 + 45, 400 - 60, 200, 30, 2)];
  const { w, pet } = walking(rects, 900, 400, 1, { buddy: WIDE() });
  let sat = false, turned = false;
  for (let i = 0; i < 1500 && !turned; i++) { w.frame(); sat ||= pet.P.state === 'perch'; turned = pet.P.dir === -1; }
  assert.ok(turned); assert.strictEqual(sat, false);
  /* and without it, she sits there */
  const ok = walking([screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 1)], 900, 400, 1, { buddy: WIDE() });
  assert.ok(ok.w.until(() => ok.pet.P.state === 'perch', 2000));
});

test('a floor lift that sinks her counts in the drop her legs need', () => {
  /* legs 24 px, sunk 12 more: a drop of 30 is short */
  const rects = [screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 600, 300, 2), windowRect('low', 1000, 400 + 30, 400, 200, 1)];
  const { w, pet } = walking(rects, 900, 400, 1, { buddy: SITTER({ lift: { floor: -.1 } }) });
  let sat = false, turned = false;
  for (let i = 0; i < 1500 && !turned; i++) { w.frame(); sat ||= pet.P.state === 'perch'; turned = pet.P.dir === -1; }
  assert.ok(turned); assert.strictEqual(sat, false);
});

test('with her art taken out of the same buddy she is updated with, she no longer sits on edges', () => {
  const data = SITTER(), { w, pet } = walking(WIN(), 900, 400, 1, { buddy: data });
  assert.ok(w.until(() => pet.P.state === 'perch', 2000), 'with it, she does');
  hold(pet);
  delete data.poses.dangle_legs;
  w.sim.sync({ pets: [data] });
  pet.go('walk', { dir: -1 }); pet.P.dur = 1e9;
  let sat = false;
  for (let i = 0; i < 1500; i++) { w.frame(); sat ||= pet.P.state === 'perch'; }
  assert.strictEqual(sat, false);
});

test('a window moved in front of her legs: she gets up, drawn standing at once, not moved through it', () => {
  const { w, pet } = perched();
  const front = { x: 1100 + 4, y: 400 + 6, w: 60, h: 14 };
  w.sim.setRects([...WIN(), windowRect('front', front.x, front.y, front.w, front.h, 5)]);
  w.frame();
  assert.notStrictEqual(pet.P.state, 'perch');
  const f = pet.frame(VP), c = pet.center();
  /* her middle is where she stands, over her footing, not between there and the seat */
  assert.ok(Math.abs(c.x - pet.P.x) < 1, `${c.x} against ${pet.P.x}`);
  assert.ok(f.box.t + f.box.oy <= 400 + .5, 'nothing of her below the top, where the window is');
});

test('she sits only at the end she is walking to: set down by one end, walking away from it, she does not', () => {
  const { w, pet } = walking(WIN(), 1100 - 5, 400, -1);
  for (let i = 0; i < 600; i++) {
    const was = pet.P.dir;
    w.frame();
    if (pet.P.state === 'perch') { assert.strictEqual(pet.P.dir, was, 'sat facing the way she walked'); break; }
  }
});

test('on a top barely wider than her, she sits on the corner she walked to', () => {
  const probe = world(WIN()), wide = Math.round(probe.add(SITTER()).bw()) + 1;
  const { w, pet } = walking([screen('s', 0, 0, 1600, 900), windowRect('w', 1000, 400, wide, 300)], 1000 + wide / 2, 400, 1);
  assert.ok(w.until(() => pet.P.state === 'perch', 2000));
  w.run(PERCH_EASE + 2);
  assert.strictEqual(pet.P.dir, 1);
  assert.strictEqual(Math.round(anchor(pet).x), 1000 + wide);
});

test('another buddy meets her on the edge where she is drawn, not where she stood', () => {
  /* each seed a different meeting: a wave, a hug, a bump; and she's first of the two, or second */
  for (let seed = 1; seed <= 16; seed++) {
    const pace = only({ walk: 1, edgeSit: 1 }, { perch: [1e5, 1e5], pairCool: [0, 0] }), w = world(WIN(), { seed, pace });
    const ids = seed % 2 ? ['a', 'b'] : ['b', 'a'];
    const pets = Object.fromEntries(ids.map(id => [id, w.add(SITTER({ id }))]));
    const a = placed(w, 900, 400, pets.a!);
    hold(pets.b!);
    a.go('walk', { dir: 1 }); a.P.dur = 1e9;
    assert.ok(w.until(() => a.P.state === 'perch', 2000));
    w.run(PERCH_EASE + 2);
    /* from here on, no one sits down again */
    pace.weights.edgeSit = 0;
    const b = placed(w, 700, 400, pets.b!);
    b.go('walk', { dir: 1 }); b.P.dur = 1e9;
    assert.ok(w.until(() => a.P.state !== 'perch' || b.P.state !== 'walk', 2000), 'they met');
    a.frame(VP); b.frame(VP);
    const gap = a.center().x - b.center().x;
    assert.ok(gap <= (a.bw() + b.bw()) * .45 + 1, `seed ${seed}: met ${gap.toFixed(1)} px apart, as drawn`);
    /* whatever they do, she gets up off the edge drawn moving, not snapped, while she's still on the window's top (off it, she may be falling) */
    let last = a.center(), most = 0;
    for (let i = 0; i < 60; i++) { w.frame(); a.frame(VP); const c = a.center(); if (a.P.on?.surface.owner === 'w' && a.P.surf === 'floor') most = Math.max(most, Math.hypot(c.x - last.x, c.y - last.y)); last = c; }
    assert.notStrictEqual(a.P.state, 'perch', `seed ${seed}`);
    assert.ok(most < 8, `seed ${seed}: moved ${most.toFixed(1)} px in one frame at most`);
  }
});

test('the window widened under her, she gets up drawn standing where she is, not inside it', () => {
  const { w, pet } = perched();
  w.sim.setRects([screen('s', 0, 0, 1600, 900), windowRect('w', 500, 400, 700, 300)]);
  w.frame();
  assert.notStrictEqual(pet.P.state, 'perch');
  const f = pet.frame(VP);
  assert.ok(f.box.t + f.box.oy <= 400 + .5, 'nothing of her below the top');
});

/* when she sits down and gets up, in frames of world time, from a frame loop */
function sittings(w: TestWorld, pet: Pet, frames: number) {
  const out: { on: number; off: number }[] = [];
  for (let i = 0, was = pet.P.state === 'perch'; i < frames; i++) {
    w.frame();
    const now = pet.P.state === 'perch';
    if (now && !was) out.push({ on: i, off: Infinity }); else if (!now && was && out.length) out[out.length - 1]!.off = i;
    was = now;
  }
  return out;
}
test('her walk back turned at once, she does not sit on that corner again until a while after she got up', () => {
  const { w, pet } = walking(WIN(), 900, 400, 1, { pace: only({ walk: 1, edgeSit: 1, edgeLeap: 0 }, { perch: [30, 30] }) });
  assert.ok(w.until(() => pet.P.state === 'perch', 2000));
  /* a window in front, flush with the inward side of her standing body: clear of her seat and footing, but in the way back */
  const x = pet.P.x - pet.bw() / 2;
  w.sim.setRects([...WIN(), windowRect('front', x - 200, 300, 200, 90, 5)]);
  w.frame();
  assert.strictEqual(pet.P.state, 'perch', 'still sat: the window is clear of her');
  assert.ok(w.until(() => pet.P.state !== 'perch', 200), 'got up');
  assert.deepStrictEqual(sittings(w, pet, AGAIN - 10), [], 'not again while it cools');
  /* once it has, set back on the top, she walks to it and sits */
  w.run(20); w.sim.setRects(WIN()); placed(w, 900, 400, pet);
  pet.go('walk', { dir: 1 }); pet.P.dur = 1e9;
  assert.ok(w.until(() => pet.P.state === 'perch', 2000), 'sits on it again');
});

test('on a top too short to walk far from a corner, she still comes back to sit on it, a while after getting up', () => {
  /* the top's left end is the screen's edge, and a window in front of its right side keeps her off that wall */
  const rects = [screen('s', 0, 0, 1600, 900), windowRect('w', 0, 400, 120, 300, 1, { cut: ['left'] }), windowRect('front', 100, 460, 300, 300, 5)];
  const { w, pet } = walking(rects, 60, 400, 1, { pace: only({ walk: 1, edgeSit: 1, edgeLeap: 0 }, { perch: [30, 30] }) });
  const sat = sittings(w, pet, 2 * AGAIN + 600);
  assert.ok(sat.length >= 2, `sat ${sat.length} times`);
  for (let i = 1; i < sat.length; i++) assert.ok(sat[i]!.on - sat[i - 1]!.off >= AGAIN, 'not before it cooled');
  assert.ok(sat[1]!.on - sat[0]!.off < AGAIN + 600, 'soon after it cooled');
  assert.strictEqual(pet.P.on?.surface.owner, 'w', 'all the while on that top');
});

/* Two monitors side by side, the window across where they meet. Each layout puts her footing on one and
   the corner, or some of her drawing, on the other: she never sits there. */
const NARROW = () => SITTER({ poses: { sit: art('U2', .3), dangle_legs: { frames: [{ src: 'data:image/png;base64,Tg', bb: { x0: .4, y0: .1, x1: .6, y1: 1 } }] } } });
for (const [name, rects, buddy] of <[string, Rectangle[], () => BuddyData][]>[
  ['footing on a 1x monitor, the corner on a 2x one', [screen('a', 0, 0, 1600, 900), screen('b', 1600, 200, 1600, 900, 2), windowRect('w', 1000, 400, 630, 300)], NARROW],
  ['footing on a 2x monitor, the corner on a 1x one, with a floor lift', [screen('a', 0, 0, 1600, 900, 2), screen('b', 1600, 300, 1600, 900), windowRect('w', 1000, 400, 630, 300)], () => SITTER({ lift: { floor: .1 }, poses: NARROW().poses })],
  ['footing on one 1x monitor, the corner on another, lower', [screen('a', 0, 0, 1600, 900), screen('b', 1600, 310, 1600, 900), windowRect('w', 1000, 400, 630, 300)], NARROW],
  ['the corner far enough over the seam for all of her sitting, her footing short of it', [screen('a', 0, 0, 1600, 900), screen('b', 1600, 0, 1600, 900), windowRect('w', 1000, 400, 630, 300)], NARROW]
]) {
  test(`she sits only where it all happens on one monitor: never with ${name}`, () => {
    const { w, pet } = walking(rects, 1300, 400, 1, { buddy: buddy() });
    let sat = false, turned = false;
    for (let i = 0; i < 1500 && !turned; i++) { w.frame(); sat ||= pet.P.state === 'perch'; turned = pet.P.dir === -1; }
    assert.ok(turned, 'reached the end');
    assert.ok(pet.P.x < 1600, 'her footing short of the seam');
    assert.strictEqual(sat, false);
  });
}

test('on a 2x monitor, all of it there, she sits with her seat on the corner at that size', () => {
  const rects = [screen('a', 0, 0, 1600, 900), screen('b', 1600, 0, 1600, 900, 2), windowRect('w', 2000, 400, 600, 300)];
  const { w, pet } = walking(rects, 2300, 400, 1);
  assert.ok(w.until(() => pet.P.state === 'perch', 2000));
  w.run(PERCH_EASE + 2);
  const a = anchor(pet);
  assert.deepStrictEqual([Math.round(a.x), Math.round(a.y)], [2600, 400]);
});

test('where getting onto the edge would take her off the top of the monitor, she does not sit', () => {
  /* sitting, she'd fit under the monitor's top; standing, and on the way between, she reaches past it */
  const { w, pet } = walking([screen('s', 0, 300, 1600, 600), windowRect('w', 500, 400, 600, 300)], 900, 400, 1);
  let sat = false, turned = false;
  for (let i = 0; i < 1500 && !turned; i++) { w.frame(); sat ||= pet.P.state === 'perch'; turned = pet.P.dir === -1; }
  assert.ok(turned, 'reached the end');
  assert.strictEqual(sat, false);
});
