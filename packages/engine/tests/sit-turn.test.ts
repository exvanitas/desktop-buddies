/* The sitting turn: watching the cursor, she turns to it only once it's well past her middle, near her,
   and has stayed there half a second, whatever the tick's length. With her shut-eyed frames named, she
   turns in a blink: the first shut frame, the turn, the next, then her loop again. */
import assert from 'node:assert';
import { test } from 'vitest';
import { TURN, type BuddyData } from '../src/index';
import { BUDDY, screen, world } from './support';

/* her standing art fills her picture, so her standing height is her size: 120 px */
const H = 120, PAST = TURN.past * H;
const watchArt = (blink?: number[]) => ({ fps: 10, frames: Array.from({ length: 6 }, (_, i) => ({ src: `data:image/png;base64,watch${i}`, bb: { x0: .2, y0: .3, x1: .8, y1: 1 } })), ...(blink ? { blink } : {}) });

/* Her sitting and watching from the start, facing right, with the world's clock in her own hands:
   each step is `step` of a 60 Hz frame. */
function sitting(o: { blink?: number[]; step?: number } = {}) {
  const poses: BuddyData['poses'] = { watch_cursor: watchArt(o.blink) };
  const w = world([screen('s', 0, 0, 1600, 900)]), pet = w.add(BUDDY('a', { poses }));
  assert.ok(w.until(() => pet.P.surf === 'floor' && pet.P.state !== 'land', 2000));
  w.sim.input.pointer(pet.P.x + 100, pet.P.y - 50);
  pet.go('watch_cursor'); pet.P.dur = 1e9; pet.P.dir = 1; w.frame();
  const step = o.step || 1;
  let t = w.now.t;
  const P = pet.P, x = P.x, y = P.y;
  /* one step with the cursor `dx` across from her middle and `up` above her feet; the frame drawn */
  const tick = (dx: number, up = 50) => { w.sim.input.pointer(x + dx, y - up); t += 16.667 * step; w.now.t = t; w.sim.advance(t); return w.sim.frame({ x: 0, y: 0, scale: 1 }).pets[0]!; };
  /* steps for `frames` 60 Hz frames, the cursor where `at` says at each step's world time; the time of each turn */
  const hold = (frames: number, at: (f: number) => [number, number?]) => {
    const turns: number[] = [];
    for (let f = 0; f < frames - 1e-9; f += step) { const was = P.dir, [dx, up] = at(f); tick(dx, up); if (P.dir !== was) turns.push(f + step); }
    return turns;
  };
  return { w, pet, P, tick, hold, step };
}

const STEPS = [1, 1 / 2, 1 / 4];

test('the rule as numbers: her standing height is what they are shares of', () => {
  assert.deepStrictEqual(TURN, { past: .47, across: 3.03, up: 2.36, dwell: 30, blink: 12 });
  /* Rumi stands 148.6 px tall at size 150: 70 px past her, 450 across, 350 up, as picked */
  const rumi = 150 * (0.99427 - 0.00382);
  assert.deepStrictEqual([TURN.past, TURN.across, TURN.up].map(k => Math.round(k * rumi)), [70, 450, 351]);
});

for (const step of STEPS) {
  test(`a cursor wobbling near her never turns her (ticks of ${step})`, () => {
    const s = sitting({ step });
    /* across her middle, never past her by the margin, for 10 s */
    assert.deepStrictEqual(s.hold(600, f => [Math.sin(f / 7) * (PAST - 4)]), []);
    /* well past her either way, but never 0.5 s on the far side: a sweep there and back in 0.8 s */
    assert.deepStrictEqual(s.hold(600, f => [Math.sin(f / 24 * Math.PI) * 200]), []);
    assert.strictEqual(s.P.dir, 1);
  });

  test(`behind her for under 0.5 s doesn't turn her; for 0.5 s does (ticks of ${step})`, () => {
    const s = sitting({ step });
    assert.deepStrictEqual(s.hold(27, () => [-200]), []);
    assert.deepStrictEqual(s.hold(60, () => [100]), [], 'in front again, the count starts over');
    /* first seen behind her at the first step: half a second of world time later she turns, to the frame */
    const turns = s.hold(60, () => [-200]);
    assert.deepStrictEqual(turns, [30 + step]);
    assert.strictEqual(s.P.dir, -1);
    /* now she faces it, farther off too */
    assert.deepStrictEqual(s.hold(60, () => [-400]), []);
  });

  test(`far off, or high above her, she keeps her facing (ticks of ${step})`, () => {
    const s = sitting({ step });
    assert.deepStrictEqual(s.hold(120, () => [-(TURN.across * H + 5)]), [], 'farther across than the rule');
    assert.deepStrictEqual(s.hold(120, () => [-200, TURN.up * H + 5]), [], 'higher above her feet');
    /* below her feet, at any depth, counts */
    assert.deepStrictEqual(s.hold(120, () => [-200, -600]), [30 + step]);
  });
}

test('the turn comes at the same world time at every tick length', () => {
  const at = STEPS.map(step => { const s = sitting({ step }); s.hold(10, () => [80]); return s.hold(60, () => [-150])[0]! - step; });
  assert.deepStrictEqual(at, [30, 30, 30]);
});

test('without a blink, she turns plainly: her loop goes on through it', () => {
  const s = sitting();
  const shown: [string, number][] = [];
  for (let i = 0; i < 40; i++) { const f = s.tick(-200); shown.push([f.src!, Math.sign(f.parts!.sx)]); }
  const turn = shown.findIndex(([, d]) => d < 0);
  assert.strictEqual(turn, 30);
  const loop = (i: number) => `data:image/png;base64,watch${Math.floor(s.P.t * 10 / 60 - (39 - i) / 6) % 6}`;
  assert.deepStrictEqual(shown.slice(24, 36).map(([src]) => src), Array.from({ length: 12 }, (_, i) => loop(24 + i)), 'no shut frames shown');
});

for (const step of [1, 1 / 2]) {
  test(`with her shut frames named, she turns behind them, then her loop goes on (ticks of ${step})`, () => {
    const s = sitting({ blink: [3, 4], step });
    const per = 1 / step, shown: [string, number][] = [];
    for (let i = 0; i < 60 * per; i++) { const f = s.tick(-200); shown.push([f.src!, Math.sign(f.parts!.sx)]); }
    const start = 30 * per, half = TURN.blink / 2 * per;
    /* until the rule's time she watches as ever */
    assert.ok(shown.slice(0, start).every(([, d]) => d > 0));
    /* the first shut frame, facing as she was; then she turns, on the second; then the loop */
    assert.deepStrictEqual(shown.slice(start, start + half), Array(half).fill(['data:image/png;base64,watch3', 1]));
    assert.deepStrictEqual(shown.slice(start + half, start + 2 * half), Array(half).fill(['data:image/png;base64,watch4', -1]));
    const after = shown.slice(start + 2 * half);
    assert.ok(after.every(([, d]) => d < 0), 'she stays turned');
    assert.strictEqual(s.P.blink, null);
    const t = s.P.t, back = (i: number) => `data:image/png;base64,watch${Math.floor((t - (after.length - 1 - i) * step) * 10 / 60) % 6}`;
    assert.deepStrictEqual(after.map(([src]) => src), after.map((_, i) => back(i)), 'her loop, as its clock says');
  });
}

test('one shut frame: shown the whole blink, turning halfway; a blink naming frames she lacks turns plainly', () => {
  const s = sitting({ blink: [5] });
  const shown: [string, number][] = [];
  for (let i = 0; i < 42; i++) { const f = s.tick(-200); shown.push([f.src!, Math.sign(f.parts!.sx)]); }
  assert.deepStrictEqual(shown.slice(30, 42), [...Array(6).fill(['data:image/png;base64,watch5', 1]), ...Array(6).fill(['data:image/png;base64,watch5', -1])]);
  const gone = sitting({ blink: [9] });
  const turns = gone.hold(40, () => [-200]);
  assert.deepStrictEqual(turns, [31]);
  assert.strictEqual(gone.P.blink, null);
});

test('mid-blink, the cursor going back in front doesn\'t stop the turn; once turned, the rule starts over', () => {
  const s = sitting({ blink: [3, 4] });
  s.hold(31, () => [-200]);
  assert.ok(s.P.blink, 'blinking');
  s.hold(12, () => [200]);
  assert.strictEqual(s.P.dir, -1);
  assert.strictEqual(s.P.blink, null);
  /* in front of where she started, it's behind her now: half a second, a blink, and she turns back */
  assert.deepStrictEqual(s.hold(60, () => [200]), [37]);
});

test('leaving mid-blink and watching again starts clean', () => {
  const s = sitting({ blink: [3, 4] });
  s.hold(33, () => [-200]);
  assert.ok(s.P.blink);
  s.pet.go('idle'); s.w.frame();
  assert.notStrictEqual(s.w.sim.frame({ x: 0, y: 0, scale: 1 }).pets[0]!.src, 'data:image/png;base64,watch3');
  s.pet.go('watch_cursor'); s.P.dur = 1e9;
  assert.strictEqual(s.P.blink, null);
  assert.strictEqual(s.P.behind, -1);
});
