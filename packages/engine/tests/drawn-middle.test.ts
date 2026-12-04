/* Off a wall or the ceiling into the air, the move is eased from where her art was drawn: the frame
   she was on, not the middle of her whole pose's box. Art whose frames sit in different parts of
   their pose's box used to jump by the difference on the first tick. */
import assert from 'node:assert';
import { test } from 'vitest';
import type { Surface } from '@buddies/terrain';
import { lively, type BuddyData, type Pet } from '../src/index';
import { drawn, type Box } from './drawn';
import { BUDDY, screen, world, type TestWorld } from './support';

const BOX = new Map<string, Box>();
/* a frame per box, each named by its pose and number */
const art = (name: string, bbs: Box[]) => ({ fps: 6, frames: bbs.map((bb, i) => { const src = `data:image/png;base64,${name}${i}`; BOX.set(src, bb); return { src, bb }; }) });
/* two frames, one in the top of the picture and one in the bottom, each as big as the air art */
const HIGH = { x0: .3, y0: .05, x1: .7, y1: .45 }, LOW = { x0: .3, y0: .55, x1: .7, y1: .95 }, AIR = { x0: .3, y0: .3, x1: .7, y1: .7 };
const POSES: BuddyData['poses'] = { climb: art('climb', [HIGH, LOW]), crawl: art('crawl', [HIGH, LOW]), jump: art('jump', [AIR]), fall: art('fall', [AIR]) };

const VP = { x: 0, y: 0, scale: 1 };
/* the middle of her art as drawn */
function art0(pet: Pet) { const f = pet.frame(VP), b = drawn(f, BOX.get(f.src!)); return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }; }
function stand(w: TestWorld, pet: Pet, s: Surface, t: number) {
  pet.P.on = { surface: s, t }; const p = w.terrain.pointOn(s, t); pet.P.x = p.x; pet.P.y = p.y; pet.P.vx = pet.P.vy = 0;
}
const surface = (w: TestWorld, kind: string, normal?: number) => w.terrain.surfaces().find(s => s.kind === kind && (normal === undefined || s.normal.x === normal))!;

/* On `s` in `state` for a while, then `act`: how far her art's middle moved on the tick she left.
   Where she is moves at once; the drawing is eased from where it was. */
function leave(state: 'climb' | 'crawl', kind: string, normal: number | undefined, act: string) {
  const w = world([screen('s', 0, 0, 1600, 900)]), pet = w.add(BUDDY('a', { poses: POSES }));
  w.run(5);
  stand(w, pet, surface(w, kind, normal), 400); pet.go(state, { dir: -1 }); w.frame();
  for (let i = 0; i < 25; i++) { pet.P.dur = 1e9; pet.P.dir = -1; w.frame(); }
  assert.strictEqual(pet.P.state, state);
  const before = art0(pet);
  pet.act(act); w.frame();
  assert.strictEqual(pet.P.state, 'air');
  const after = art0(pet);
  return Math.hypot(after.x - before.x, after.y - before.y);
}

test('letting go of a wall, her art doesn\'t jump on the first tick', () => {
  const jump = leave('climb', 'wall', -1, 'drop');
  assert.ok(jump < 4, `her art jumped ${jump.toFixed(1)} px`);
});

test('letting go of the ceiling, her art doesn\'t jump on the first tick', () => {
  const jump = leave('crawl', 'ceil', undefined, 'drop');
  assert.ok(jump < 4, `her art jumped ${jump.toFixed(1)} px`);
});

/* Climb is narrow and Jump wide: leaping off the wall, the move is kept clear of the wall by her box as it's drawn
   at each point of the move, the narrow one at the start, so the wide one doesn't push her out at once. */
const NARROW = { x0: .38, y0: .1, x1: .62, y1: .9 }, WIDE = { x0: .1, y0: .3, x1: .9, y1: .7 };
const LEAPER: BuddyData['poses'] = { climb: art('climbN', [NARROW]), wall: art('wallN', [NARROW]), jump: art('jumpW', [WIDE]), fall: art('fallW', [WIDE]) };

test('leaping off a wall into a wider pose, her art doesn\'t jump out from the wall on the first tick', () => {
  const pace = { ...lively, weights: { ...lively.weights, climbUp: 0, climbDown: 0 } };
  const w = world([screen('s', 0, 0, 1600, 900)], { pace }), pet = w.add(BUDDY('a', { poses: LEAPER }));
  w.run(5);
  stand(w, pet, surface(w, 'wall', -1), 400); pet.go('wall'); w.frame();
  pet.P.dur = 1;
  let before = art0(pet);
  /* the wall's time is up and the pick leaps: the tick she leaves */
  for (let i = 0; i < 600 && pet.P.state !== 'air'; i++) { before = art0(pet); w.frame(); }
  assert.strictEqual(pet.P.state, 'air', 'she leapt');
  const after = art0(pet), jump = Math.hypot(after.x - before.x, after.y - before.y);
  assert.ok(jump < 4, `her art jumped ${jump.toFixed(1)} px`);
});
