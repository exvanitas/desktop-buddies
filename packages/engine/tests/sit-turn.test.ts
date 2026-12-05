/* The sitting turn: watching the cursor, she turns to it only once it's well past her middle, near her,
   and has stayed there half a second, whatever the tick's length. With her shut-eyed frames named, she
   turns in a blink: the first shut frame, the turn, the next, then her loop again. A turn the rule has
   settled on always happens, to the facing it chose. */
import assert from 'node:assert';
import { test } from 'vitest';
import { TURN, type BuddyData } from '../src/index';
import { passEnd } from '../src/runner';
import { BUDDY, screen, world } from './support';

/* with no Stand art her main image stands in, and it fills her picture: 120 px */
const H = 120, PAST = TURN.past * H;
const SRC = (name: string, i: number) => `data:image/png;base64,${name}${i}`;
/* six frames at 10 fps, drawn low (a seated pose), so getting up plays Stand from sit when she has it */
const watchArt = (blink?: number[]) => ({ fps: 10, frames: Array.from({ length: 6 }, (_, i) => ({ src: SRC('watch', i), bb: { x0: .2, y0: .3, x1: .8, y1: 1 } })), ...(blink ? { blink } : {}) });
const getUp = { fps: 6, frames: [0, 1].map(i => ({ src: SRC('up', i), bb: { x0: .2, y0: 0, x1: .8, y1: 1 } })) };

interface Options { blink?: number[]; step?: number; dur?: number; poses?: BuddyData['poses']; base?: BuddyData['base'] }
/* Her sitting and watching, facing right, with the world's clock in the test's hands: each tick is
   `step` of a 60 Hz frame. `dur`: how long she watches, or as long as the test likes. */
function sitting(o: Options = {}) {
  const poses: BuddyData['poses'] = { watch_cursor: watchArt(o.blink), ...o.poses };
  const w = world([screen('s', 0, 0, 1600, 900)]), pet = w.add(BUDDY('a', { poses, ...(o.base ? { base: o.base } : {}) }));
  assert.ok(w.until(() => pet.P.surf === 'floor' && pet.P.state !== 'land', 2000));
  const P = pet.P, x = P.x, y = P.y;
  w.sim.input.pointer(x + 100, y - 50);
  pet.go('watch_cursor'); P.dur = o.dur ?? 1e9; P.dir = 1; w.frame();
  const step = o.step || 1;
  let t = w.now.t;
  /* one tick with the cursor `dx` across from her middle and `up` above her feet; the frame drawn */
  const tick = (dx: number, up = 50, by = step) => { w.sim.input.pointer(x + dx, y - up); t += 16.667 * by; w.now.t = t; w.sim.advance(t); return w.sim.frame({ x: 0, y: 0, scale: 1 }).pets[0]!; };
  /* Ticks for `frames` 60 Hz frames, the cursor where `at` says at each tick's time. Gives the time of
     each turn, counting the first tick of the hold as 0. */
  const hold = (frames: number, at: (f: number) => [number, number?]) => {
    const turns: number[] = [];
    for (let i = 0; i * step < frames - 1e-9; i++) { const f = i * step, was = P.dir, [dx, up] = at(f); tick(dx, up); if (P.dir !== was) turns.push(f); }
    return turns;
  };
  return { w, pet, P, tick, hold, step };
}
/* the first tick at or after world time `f`, ticks `step` long from 0 */
const onTick = (f: number, step: number) => Math.ceil(f / step - 1e-9) * step;
const near = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 1e-6);

/* ticks that divide the dwell and the blink, and ticks that don't */
const STEPS = [1, 1 / 2, 1 / 4, 2.4, .7];

test('the rule as numbers: shares of her standing height', () => {
  assert.deepStrictEqual(TURN, { past: .465, across: 2.99, up: 2.327, dwell: 30, blink: 12, floor: .25 });
  /* Rumi's Stand stands 150.4 px tall at size 150: 70 px past her, 450 across, 350 up, as picked */
  const rumi = 150 * (0.98307 - 0.00308) * 1.0234;
  assert.deepStrictEqual([TURN.past, TURN.across, TURN.up].map(k => Math.round(k * rumi)), [70, 450, 350]);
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

  test(`behind her for under 0.5 s doesn't turn her; for 0.5 s does, on the first tick at or after it (ticks of ${step})`, () => {
    const s = sitting({ step });
    assert.deepStrictEqual(s.hold(27, () => [-200]), []);
    assert.deepStrictEqual(s.hold(60, () => [100]), [], 'in front again, the count starts over');
    const turns = s.hold(60, () => [-200]);
    assert.ok(near(turns, [onTick(TURN.dwell, step)]), `${turns} for ${onTick(TURN.dwell, step)}`);
    assert.strictEqual(s.P.dir, -1);
    assert.deepStrictEqual(s.hold(60, () => [-400]), [], 'now she faces it, farther off too');
  });

  test(`far off, or high above her, she keeps her facing; below her feet counts (ticks of ${step})`, () => {
    const s = sitting({ step });
    assert.deepStrictEqual(s.hold(120, () => [-(TURN.across * H + 5)]), [], 'farther across than the rule');
    assert.deepStrictEqual(s.hold(120, () => [-200, TURN.up * H + 5]), [], 'higher above her feet');
    assert.ok(near(s.hold(120, () => [-200, -600]), [onTick(TURN.dwell, step)]));
  });

  test(`with a blink, the turn lands on the first tick at or after halfway through it, whatever the tick (ticks of ${step})`, () => {
    const s = sitting({ step, blink: [3, 4] });
    const turns = s.hold(80, () => [-200]);
    assert.ok(near(turns, [onTick(TURN.dwell + TURN.blink / 2, step)]), `${turns} for ${onTick(TURN.dwell + TURN.blink / 2, step)}`);
    assert.strictEqual(s.P.blink, null, 'over');
  });
}

test('two tick lengths that both tick at the blink\'s middle turn her there, both', () => {
  /* 36 is a tick of 2.4 and of 1: both see the cursor first at 0 and turn at 36 */
  for (const step of [1, 2.4]) {
    const s = sitting({ step, blink: [3, 4] }), turns = s.hold(60, () => [-200]);
    assert.ok(near(turns, [36]), `${step}: ${turns}`);
  }
});

test('without a blink, she turns plainly: her loop goes on through it', () => {
  const s = sitting();
  const shown: [string, number][] = [];
  for (let i = 0; i < 40; i++) { const f = s.tick(-200); shown.push([f.src!, Math.sign(f.parts!.sx)]); }
  assert.strictEqual(shown.findIndex(([, d]) => d < 0), 30);
  const loop = (i: number) => SRC('watch', Math.floor(s.P.t * 10 / 60 - (39 - i) / 6) % 6);
  assert.deepStrictEqual(shown.slice(24, 36).map(([src]) => src), Array.from({ length: 12 }, (_, i) => loop(24 + i)), 'no shut frames shown');
});

for (const step of [1, 1 / 2]) {
  test(`with her shut frames named, she turns behind them, then her loop goes on (ticks of ${step})`, () => {
    const s = sitting({ blink: [3, 4], step });
    const per = 1 / step, shown: [string, number][] = [];
    for (let i = 0; i < 60 * per; i++) { const f = s.tick(-200); shown.push([f.src!, Math.sign(f.parts!.sx)]); }
    const start = 30 * per, half = TURN.blink / 2 * per;
    assert.ok(shown.slice(0, start).every(([, d]) => d > 0));
    /* the first shut frame, facing as she was; then she turns, on the second; then the loop */
    assert.deepStrictEqual(shown.slice(start, start + half), Array(half).fill([SRC('watch', 3), 1]));
    assert.deepStrictEqual(shown.slice(start + half, start + 2 * half), Array(half).fill([SRC('watch', 4), -1]));
    const after = shown.slice(start + 2 * half);
    assert.ok(after.every(([, d]) => d < 0), 'she stays turned');
    assert.strictEqual(s.P.blink, null);
    const t = s.P.t, back = (i: number) => SRC('watch', Math.floor((t - (after.length - 1 - i) * step) * 10 / 60) % 6);
    assert.deepStrictEqual(after.map(([src]) => src), after.map((_, i) => back(i)), 'her loop, as its clock says');
  });
}

test('a tick that crosses the dwell carries its extra time into the blink', () => {
  /* ticks of 2.4: seen first at 0, the dwell met at 31.2 with 1.2 over; the blink is 1.2 in, and at 33.6, 3.6 in */
  const s = sitting({ blink: [3, 4], step: 2.4 });
  s.hold(32, () => [-200]);
  assert.ok(s.P.blink && Math.abs(s.P.blink.t - 1.2) < 1e-6, JSON.stringify(s.P.blink));
  s.tick(-200);
  assert.ok(Math.abs(s.P.blink!.t - 3.6) < 1e-6);
});

test('one shut frame: shown the whole blink, turning halfway; a blink naming frames she lacks turns plainly', () => {
  const s = sitting({ blink: [5] });
  const shown: [string, number][] = [];
  for (let i = 0; i < 42; i++) { const f = s.tick(-200); shown.push([f.src!, Math.sign(f.parts!.sx)]); }
  assert.deepStrictEqual(shown.slice(30, 42), [...Array(6).fill([SRC('watch', 5), 1]), ...Array(6).fill([SRC('watch', 5), -1])]);
  const gone = sitting({ blink: [9] });
  assert.deepStrictEqual(gone.hold(40, () => [-200]), [30]);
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
  assert.deepStrictEqual(s.hold(60, () => [200]), [36]);
});

test('turned some other way mid-blink, as a greeting does, she still turns to the facing the blink chose', () => {
  const s = sitting({ blink: [3, 4] });
  s.hold(31, () => [-200]);
  assert.strictEqual(s.P.blink!.to, -1);
  /* a buddy greeting her from her left faces her left before the blink's middle */
  s.pet.faceTo(s.P.x - 50);
  assert.strictEqual(s.P.dir, -1);
  s.hold(12, () => [-200]);
  assert.strictEqual(s.P.dir, -1, 'towards the cursor, not away from it');
  assert.strictEqual(s.P.blink, null);
});

for (const blink of [[3, 4], undefined]) {
  test(`her watching running out on its own just after the rule is met: she turns as she gets up (${blink ? 'blink' : 'no blink'})`, () => {
    /* her own time, from the pace table: no stretched fixture */
    const s = sitting({ blink, dur: NaN, poses: { stand_from_sit: getUp } });
    s.pet.go('idle'); s.pet.go('watch_cursor'); s.P.dir = 1;
    const P = s.P, ends = passEnd(P.dur, 36);
    assert.ok(P.dur >= 180 && P.dur <= 420, String(P.dur));
    /* the cursor goes behind her so the rule is met 3 frames before she gets up: a blink would turn her 3 after */
    const from = Math.floor(ends) - 33;
    let dirLeaving = 0;
    for (let i = 0; i < 600 && !dirLeaving; i++) {
      const was = P.state, inClip = !!P.clip;
      s.tick(P.t >= from ? -200 : 100);
      if (was === 'watch_cursor' && !inClip && (P.clip || P.state !== 'watch_cursor')) dirLeaving = P.dir;
      if (P.state === 'watch_cursor' && !P.clip && P.t < from + 28) assert.strictEqual(P.dir, 1, 'not before the rule is met');
    }
    assert.strictEqual(P.clip && P.clip.pose, 'stand_from_sit', 'getting up');
    assert.strictEqual(dirLeaving, -1, 'turned as she leaves');
    assert.strictEqual(P.blink, null);
  });
}

test('cut short by something else, the new behaviour has its way: the turn isn\'t forced on it', () => {
  const s = sitting({ blink: [3, 4] });
  s.hold(31, () => [-200]);
  assert.ok(s.P.blink);
  s.pet.faceTo(s.P.x + 50); s.pet.go('wave');
  s.tick(-200);
  assert.strictEqual(s.P.dir, 1, 'waving at who greeted her');
});

test('leaving mid-blink and watching again starts clean', () => {
  const s = sitting({ blink: [3, 4] });
  s.hold(33, () => [-200]);
  assert.ok(s.P.blink);
  s.pet.go('idle'); s.w.frame();
  assert.notStrictEqual(s.w.sim.frame({ x: 0, y: 0, scale: 1 }).pets[0]!.src, SRC('watch', 3));
  s.pet.go('watch_cursor'); s.P.dur = 1e9;
  assert.strictEqual(s.P.blink, null);
  assert.strictEqual(s.P.behind, -1);
});

test('her standing height is Stand\'s, and never under a quarter of her size: a flat main image still turns her', () => {
  /* a main image whose box has no height, and full-height Stand art: Stand sets the reach */
  const flat = { src: SRC('base', 0), bb: { x0: .2, y0: .5, x1: .8, y1: .5 } };
  const stand = { frames: [{ src: SRC('stand', 0), bb: { x0: .2, y0: 0, x1: .8, y1: 1 } }] };
  const a = sitting({ base: flat, poses: { stand } });
  assert.deepStrictEqual(a.hold(60, () => [-200]), [30], 'Stand is 120 px: 200 px off is within reach');
  /* no Stand art either: the floor, a quarter of 120 px, still lets a near cursor turn her */
  const b = sitting({ base: flat });
  assert.deepStrictEqual(b.hold(60, () => [-60]), [30]);
  assert.deepStrictEqual(b.hold(60, () => [200]), [], 'and 90 px is past her reach that way: 3 x 30');
});

test('met a hair under the dwell by float error, the blink starts at 0, and a blink clock under 0 still draws a shut frame', () => {
  const s = sitting({ blink: [1] });
  s.P.behind = TURN.dwell - 1 - 5e-7;
  s.tick(-200);
  assert.ok(s.P.blink, 'the rule is met');
  assert.ok(s.P.blink.t >= 0 && s.P.blink.t < 1e-9, String(s.P.blink.t));
  /* the frame index clamps too, wherever the clock came from */
  s.P.blink.t = -1e-5;
  s.w.sim.advance(s.w.now.t);
  assert.strictEqual(s.w.sim.frame({ x: 0, y: 0, scale: 1 }).pets[0]!.src, SRC('watch', 1));
});

/* Watch held 199 frames with two frames at 12 fps: its last pass ends at 200. The cursor goes behind her
   at `seen` and stays; ticks of `step`. Her facing as she gets up. */
function leaving(step: number, seen: number, blink?: number[]) {
  const art = { fps: 12, frames: [0, 1].map(i => ({ src: SRC('watch', i), bb: { x0: .2, y0: .3, x1: .8, y1: 1 } })), ...(blink ? { blink } : {}) };
  const s = sitting({ step, poses: { watch_cursor: art, stand_from_sit: getUp } }), P = s.P;
  s.pet.go('watch_cursor'); P.dur = 199; P.dir = 1;
  assert.strictEqual(passEnd(P.dur, 10), 200);
  for (let i = 0; i < 400; i++) {
    s.tick(P.t + step >= seen - 1e-6 ? -200 : 100);
    if (P.clip) { assert.strictEqual(P.clip.pose, 'stand_from_sit'); assert.strictEqual(P.blink, null); return P.dir; }
  }
  throw new Error('she never got up');
}
for (const blink of [[1], undefined]) {
  test(`the turn on her way out is judged as of her watching's due end, so the tick length never decides it (${blink ? 'blink' : 'no blink'})`, () => {
    /* seen at 171, the rule is met at 201: after the end at 200, so no turn, at ticks of 1 or 3 */
    assert.deepStrictEqual([1, 3].map(step => leaving(step, 171, blink)), [1, 1]);
    /* seen at 168, met at 198: she turns, at ticks of 1 or 3 */
    assert.deepStrictEqual([1, 3].map(step => leaving(step, 168, blink)), [-1, -1]);
  });
}
