/* Round 3's reviews: what an overlay draws of her is worked out from the frame it draws (its own
   art, its scale, its cull, and only once it's open), and a buddy is never lost for good. */
import assert from 'node:assert';
import { test } from 'vitest';
import type { ContentBox } from '@buddies/buddy-file';
import type { Rectangle } from '@buddies/terrain';
import { HOLD, lively, type Pace, type Pet } from '../src/index';
import { outline } from './corners';
import { shows, SHOWS } from './off';
import { BUDDY, screen, windowRect, world, type TestWorld } from './support';

const ALL = { x0: 0, y0: 0, x1: 1, y1: 1 };
/* Whether an overlay that's open shows her: given its size as the host gives it, it doesn't cull
   her, and its drawing of this frame's own art shows SHOWS CSS px of her on its monitor. */
function seen(pet: Pet, mons: Rectangle[], bbOf: (src: string) => ContentBox) {
  return mons.some(m => {
    if (m.view === null) return false;
    const s = m.scale, f = pet.frame({ x: m.rect.x, y: m.rect.y, scale: s, w: m.rect.w / s, h: m.rect.h / s });
    if (f.off || !f.src) return false;
    const d = outline(f, bbOf(f.src));
    return shows(d.pts.map(q => ({ x: m.rect.x + q.x * s, y: m.rect.y + q.y * s })), m.rect, SHOWS * s);
  });
}
const put = (w: TestWorld, pet: Pet, owner: string, kind: string, t: number) => {
  const s = w.terrain.surfaces().find(q => q.owner === owner && q.kind === kind)!;
  pet.P.on = { surface: s, t }; const p = w.terrain.pointOn(s, t); pet.P.x = p.x; pet.P.y = p.y; pet.P.vx = pet.P.vy = 0;
};

/* Astra's: the upper monitor ends at y = 0 and the lower starts at y = 80. A 100 px square hangs
   upside down from a window's underside at y = 0, over y = 0 to 100: the lower overlay shows 20 px
   of her, and its old cull, a box round her picture, put her off it. */
test('hanging over a gap, the overlay that shows some of her doesn\'t cull her', () => {
  const mons = [screen('up', 0, -900, 1600, 900), screen('low', 0, 80, 1600, 900)];
  const w = world([...mons, windowRect('w', 400, -300, 600, 300, 1)]), pet = w.add(BUDDY('a', { size: 100, base: { src: 'data:image/png;base64,AAAA', bb: ALL } }));
  w.run(2);
  const out: string[] = [];
  for (const t of [100, 300, 500]) {
    put(w, pet, 'w', 'ceil', t); pet.go('hang'); pet.P.dur = 1e9; pet.P.chatT = 1e9;
    for (let i = 0; i < 30; i++) { w.frame(); if (!seen(pet, mons, () => ALL)) { out.push(`at ${t}, tick ${i}: shown on no overlay`); break; } }
  }
  assert.deepStrictEqual(out, []);
});

/* Sol's: the upper monitor ends at y = 940 and the lower starts at 1000; she stands on a window at
   y = 1010. One frame is all of her, the other only her art from 0.7 to 0.9 of her height, which
   lies wholly in the gap: the pose's whole box showed on the upper monitor, that frame on none. */
test('every frame of a pose shows, not only the pose\'s whole box', () => {
  const full = 'data:image/png;base64,RnVsbA', low = 'data:image/png;base64,TG93', box: Record<string, ContentBox> = { [full]: { x0: .2, y0: 0, x1: .8, y1: 1 }, [low]: { x0: .2, y0: .7, x1: .8, y1: .9 } };
  const mons = [screen('up', 0, 40, 1600, 900), screen('low', 0, 1000, 1600, 900)];
  const w = world([...mons, windowRect('w', 400, 1010, 600, 300, 1)]);
  const pet = w.add(BUDDY('a', { poses: { sit: { fps: 6, frames: [{ src: full, bb: box[full]! }, { src: low, bb: box[low]! }] } } }));
  w.run(2);
  put(w, pet, 'w', 'floor', 300); pet.go('sit'); pet.P.dur = 1e9; pet.P.chatT = 1e9;
  const out: string[] = [], srcs = new Set<string>();
  for (let i = 0; i < 40; i++) { w.frame(); const f = pet.frame({ x: 0, y: 0, scale: 1 }); srcs.add(f.src!); if (!seen(pet, mons, s => box[s]!)) out.push(`tick ${i}, ${f.src === low ? 'the low frame' : 'the full one'}: shown on no overlay`); }
  assert.ok(srcs.has(low) && srcs.has(full), 'both frames drawn');
  assert.deepStrictEqual(out, []);
});

/* Astra's: a monitor added, and her window carried wholly onto it before its overlay opened. Only
   an open overlay draws, so she's kept on one that is. */
test('carried onto a monitor whose overlay isn\'t open yet, she\'s shown on one that is', () => {
  const a = screen('a', 0, 0, 1600, 900), b: Rectangle = { ...screen('b', 1600, 360, 1600, 900), view: null };
  const win = (x: number) => windowRect('w', x, 600, 300, 200, 1);
  const w = world([a, b, win(1000)]), pet = w.add(BUDDY());
  w.run(2);
  put(w, pet, 'w', 'floor', 150); pet.go('sit'); pet.P.dur = 1e9; pet.P.chatT = 1e9; w.frame();
  const out: string[] = [];
  for (let x = 1000; x <= 2400; x += 8) {
    w.sim.setRects([a, b, win(x)]); w.frame();
    if (pet.P.on?.surface.owner !== 'w') { out.push(`${x}: not on the window`); break; }
    if (!seen(pet, [a, b], () => BUDDY().base.bb)) { out.push(`${x}: shown on no open overlay`); break; }
  }
  assert.deepStrictEqual(out, []);
});

/* ---------- never lost for good ---------- */

const landed = (w: TestWorld, pet: Pet, id: string) => !!pet.P.on && pet.P.on.surface.owner === id && w.terrain.rectById(id)!.kind === 'screen';

/* Sol's: a 512 px buddy's monitor unplugged, leaving one 1080 px wide at 500%, narrower than she is
   there: put back beside it, the walls kept her outside it and she fell for ever. */
test('her monitor unplugged, put back on one narrower than she is, she lands on it', () => {
  const w = world([screen('a', 0, 0, 1920, 1080, 1), screen('b', 1920, 0, 1080, 1920, 5)]), pet = w.add(BUDDY('a', { size: 512, base: { src: 'data:image/png;base64,AAAA', bb: ALL } }));
  assert.ok(w.until(() => landed(w, pet, 'a'), 2000));
  w.sim.setRects([screen('b', 1920, 0, 1080, 1920, 5)]);
  assert.ok(w.until(() => landed(w, pet, 'b'), 1200), `at ${pet.P.x}, ${pet.P.y}, ${pet.P.state}`);
});

/* Astra's: brought to the lower monitor, then the upper one unplugged and the lower moved up to
   0 to 900 before she landed: already below its floor, she fell for ever. */
test('brought to a monitor that then moves up past her, she\'s put back on it', () => {
  const w = world([screen('up', 0, 0, 1920, 1440), screen('low', 720, 1440, 1280, 720)]), pet = w.add(BUDDY());
  assert.ok(w.until(() => landed(w, pet, 'up'), 2000));
  w.sim.bring(pet.id, { x: 1000, y: 1600 });
  w.sim.setRects([screen('low', 720, 0, 1280, 900)]);
  assert.ok(w.until(() => landed(w, pet, 'low'), 600), `at ${pet.P.x}, ${pet.P.y}, ${pet.P.state}`);
});

test('a place that isn\'t a number puts her back on a monitor at the next tick', () => {
  const w = world([screen('a', 0, 0, 1600, 900)]), pet = w.add(BUDDY());
  assert.ok(w.until(() => landed(w, pet, 'a'), 2000));
  pet.P.x = NaN; pet.P.vy = Infinity;
  w.frame();
  assert.ok(Number.isFinite(pet.P.x) && Number.isFinite(pet.P.y) && Number.isFinite(pet.P.vy), `${pet.P.x}, ${pet.P.y}`);
  assert.ok(w.until(() => landed(w, pet, 'a'), 600));
});

/* Astra's: paused, nothing was drawn again, so a monitor moved left her drawn where it was. */
test('paused, a monitor that moves takes her drawing with her', () => {
  const w = world([screen('a', 0, 0, 1600, 900)]), pet = w.add(BUDDY());
  assert.ok(w.until(() => landed(w, pet, 'a') && pet.P.state !== 'land', 2000));
  pet.go('sit'); pet.P.dur = 1e9; pet.P.chatT = 1e9; w.run(30);
  w.sim.world.paused = true;
  w.sim.setRects([screen('a', 3000, 500, 1600, 900)]);
  const f = pet.frame({ x: 3000, y: 500, scale: 1, w: 1600, h: 900 }), d = outline(f, BUDDY().base.bb), mx = d.pts.reduce((s, q) => s + q.x, 0) / 4 + 3000;
  assert.ok(!f.off && Math.abs(mx - pet.P.x) < 2, `drawn at ${mx}, she's at ${pet.P.x}`);
});

/* ---------- round 4's reviews ---------- */

/* Both: a floor the terrain gives her outside every work area (a seam bridging a gap between two
   monitors, here 160 px, as a side taskbar leaves) is footing. Sitting on it, she stays. */
test('sitting on a seam between two monitors\' work areas, she\'s never taken off it', () => {
  const w = world([screen('a', 0, 0, 1600, 900), screen('b', 1760, 0, 1600, 900)]), pet = w.add(BUDDY('a', { size: 64 }));
  w.run(2);
  const seam = w.terrain.surfaces().find(s => s.kind === 'floor' && w.terrain.pointOn(s, 0).x <= 1680 && w.terrain.pointOn(s, s.to - s.from).x >= 1680 && Math.abs(w.terrain.pointOn(s, 0).y - 900) < 1)!;
  assert.ok(seam, 'a floor over the gap');
  const t = 1680 - w.terrain.pointOn(seam, 0).x;
  pet.P.on = { surface: seam, t }; const p = w.terrain.pointOn(seam, t); pet.P.x = p.x; pet.P.y = p.y;
  pet.go('sit'); pet.P.dur = 1e9; pet.P.chatT = 1e9; w.frame();
  const placed = pet.P.placed;
  w.run(400);
  assert.deepStrictEqual({ on: pet.P.on?.surface.id, state: pet.P.state, placed: pet.P.placed }, { on: seam.id, state: 'sit', placed });
});

/* Both: paused on a window, every monitor unplugged, the window closed, the same monitor back, and
   a leap off asked while still paused: her footing was the closed window's, read as it was. */
test('her window closed while there was no monitor: when one is back she\'s in the air, and a leap off does nothing', () => {
  const a = screen('a', 0, 0, 1600, 900), w = world([a, windowRect('w', 400, 500, 600, 300, 1)]), pet = w.add(BUDDY());
  w.run(2);
  put(w, pet, 'w', 'floor', 300); pet.go('walk'); pet.P.dur = 1e9; w.frame();
  w.sim.world.paused = true;
  w.sim.setRects([]);
  w.sim.setRects([a]);
  assert.strictEqual(pet.P.on, null, 'her window gone, she\'s in the air');
  w.sim.act(pet.id, 'leapOff');
  w.sim.world.paused = false;
  assert.ok(w.until(() => !!pet.P.on && pet.P.on.surface.owner === 'a', 600));
});

/* Astra's: monitor b's overlay hasn't joined; its work area lines up with a's, so all the monitors
   made one rectangle and the correction was skipped as for one screen, while only a could draw her.
   Carried wholly onto b, she's kept on a. */
test('a monitor whose overlay isn\'t open never makes one screen with the others', () => {
  const a = screen('a', 0, 0, 1600, 900), b: Rectangle = { ...screen('b', 1600, 0, 1600, 900), view: null };
  const win = (x: number) => windowRect('w', x, 500, 300, 200, 1);
  const w = world([a, b, win(1000)]), pet = w.add(BUDDY());
  w.run(2);
  put(w, pet, 'w', 'floor', 150); pet.go('sit'); pet.P.dur = 1e9; pet.P.chatT = 1e9; w.frame();
  const out: string[] = [];
  for (let x = 1000; x <= 2400; x += 8) {
    w.sim.setRects([a, b, win(x)]); w.frame();
    if (pet.P.on?.surface.owner !== 'w') { out.push(`${x}: not on the window`); break; }
    if (!seen(pet, [a, b], () => BUDDY().base.bb)) { out.push(`${x}: shown on no open overlay`); break; }
  }
  assert.deepStrictEqual(out, []);
});

/* Astra's: asked straight, not through the sim, with no monitor. */
test('with no monitor, a buddy asked herself does nothing', () => {
  const w = world([screen('a', 0, 0, 1600, 900)]), pet = w.add(BUDDY());
  assert.ok(w.until(() => landed(w, pet, 'a') && pet.P.state !== 'land', 2000));
  pet.go('sit'); pet.P.dur = 1e9; pet.P.chatT = 1e9; w.frame();
  w.sim.setRects([]);
  for (const a of ['drop', 'walk', 'climb', 'hop', 'leapOff', 'hang']) pet.act(a);
  pet.go('walk');
  assert.strictEqual(pet.P.state, 'sit');
  w.sim.setRects([screen('a', 0, 0, 1600, 900)]);
  w.run(60);
  assert.ok(Number.isFinite(pet.P.x) && Number.isFinite(pet.P.y));
});

/* ---------- with dangle-legs and the local API (merged into next) ---------- */

/* LOST in body.ts is 120 frames: each of these runs three times that. */
const PAST_LOST = 360;

/* Perched on a window's corner (dangle-legs), her footing is the window's top: every setRects
   re-resolves it (fit) and finds it there, and kept never takes her off it. On one screen and on
   two monitors at different heights, where the look keeps her shown. */
test('perched on a window\'s corner, setRects with the window still there and time past LOST keep her perched', () => {
  const art = (n: string, y0: number) => ({ frames: [{ src: `data:image/png;base64,${n}`, bb: { x0: .2, y0, x1: .8, y1: 1 } }] });
  const sitter = BUDDY('a', { poses: { sit: art('U2', .3), dangle_legs: art('RA', .1) } });
  const pace: Pace = { ...lively, perch: [1e5, 1e5], weights: { ...Object.fromEntries(Object.keys(lively.weights).map(k => [k, 0])), walk: 1, edgeSit: 1 } };
  const win = windowRect('w', 500, 400, 600, 300, 1), other = windowRect('x', 60, 60, 200, 150, 2);
  for (const mons of [[screen('s', 0, 0, 1600, 900)], [screen('s', 0, 0, 1600, 900), screen('t', 1600, 200, 1600, 900)]]) {
    const w = world([...mons, win], { pace }), pet = w.add(sitter), name = `${mons.length} monitor(s)`;
    w.run(2);
    put(w, pet, 'w', 'floor', 300); pet.go('walk', { dir: 1 }); pet.P.dur = 1e9; pet.P.chatT = 1e9;
    assert.ok(w.until(() => pet.P.state === 'perch', 2000), `${name}: sat on the edge`);
    const placed = pet.P.placed, out: string[] = [];
    for (let i = 0; i < PAST_LOST; i++) {
      /* the same window, with another opened and closed elsewhere, so the terrain is built anew */
      w.sim.setRects(i % 2 ? [...mons, win, other] : [...mons, win]); w.frame();
      const on = pet.P.on;
      if (pet.P.state !== 'perch' || !on || on.surface.owner !== 'w' || on.surface.kind !== 'floor' || pet.P.placed !== placed) {
        out.push(`${name}, tick ${i}: ${pet.P.state} on ${on ? on.surface.owner + ' ' + on.surface.kind : 'nothing'}, placed ${pet.P.placed - placed}`); break;
      }
    }
    assert.deepStrictEqual(out, []);
  }
});

/* Held in a pose by an app (the local API's hold), she's on her surface the whole time: on a window
   dragged wholly off two monitors at different heights and left there past LOST, she stays held,
   on it, never put back. */
test('held in a pose by an app on a window dragged off every monitor, past LOST she\'s still held on it', () => {
  const think = { fps: 6, frames: [0, 1].map(i => ({ src: `data:image/png;base64,think${i}`, bb: ALL })) };
  const mons = [screen('a', 0, 0, 1600, 900), screen('b', 1600, 300, 1600, 900)];
  const win = (x: number, y: number) => windowRect('w', x, y, 300, 200, 1);
  const w = world([...mons, win(600, 500)]), pet = w.add(BUDDY('a', { poses: { think } }));
  w.run(2);
  put(w, pet, 'w', 'floor', 150); pet.go('sit'); pet.P.dur = 1e9; pet.P.chatT = 1e9; w.frame();
  w.sim.hold('a', 'think'); w.run(10);
  assert.strictEqual(pet.P.state, HOLD);
  const placed = pet.P.placed, out: string[] = [];
  const check = (at: string) => {
    const on = pet.P.on;
    if (pet.P.state !== HOLD || pet.P.hold !== 'think' || !on || on.surface.owner !== 'w' || pet.P.placed !== placed) {
      out.push(`${at}: ${pet.P.state} holding ${pet.P.hold} on ${on ? on.surface.owner : 'nothing'}, placed ${pet.P.placed - placed}`); return false;
    }
    return true;
  };
  let at = { x: 600, y: 500 };
  while (at.y !== 2400 && !out.length) {
    at = { x: at.x, y: Math.min(2400, at.y + 8) };
    w.sim.setRects([...mons, win(at.x, at.y)]); w.frame(); check(`dragged to ${at.y}`);
  }
  for (let i = 0; i < PAST_LOST && !out.length; i++) { w.frame(); check(`left there, tick ${i}`); }
  assert.deepStrictEqual(out, []);
});

/* With no monitor, an app's pose and an app's hold start nothing (create-pet's act and go are the
   door). The hold is kept: once a monitor is back she takes it when she next goes idle. */
test('with no monitor, an app\'s pose and hold start nothing; the hold takes once a monitor is back', () => {
  const think = { fps: 6, frames: [0, 1].map(i => ({ src: `data:image/png;base64,think${i}`, bb: ALL })) };
  const a = screen('a', 0, 0, 1600, 900), w = world([a]), pet = w.add(BUDDY('a', { poses: { think } }));
  assert.ok(w.until(() => landed(w, pet, 'a') && pet.P.state !== 'land', 2000));
  pet.go('sit'); pet.P.dur = 1e9; pet.P.chatT = 1e9; w.frame();
  w.sim.setRects([]);
  pet.act('wave', 1); w.sim.act(pet.id, 'jump', 2); w.sim.hold(pet.id, 'think');
  assert.deepStrictEqual({ state: pet.P.state, next: pet.P.next, hold: pet.P.hold }, { state: 'sit', next: null, hold: 'think' });
  w.sim.setRects([a]);
  assert.strictEqual(pet.P.state, 'sit', 'nothing asked meanwhile plays');
  pet.P.dur = 0;
  assert.ok(w.until(() => pet.P.state === HOLD, 600), 'the hold takes when she goes idle');
});
