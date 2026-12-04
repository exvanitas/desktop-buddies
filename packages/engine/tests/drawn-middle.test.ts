/* Off a wall or the ceiling into the air, the move is eased from where her art was drawn: the frame
   she was on, not the middle of her whole pose's box. Art whose frames sit in different parts of
   their pose's box used to jump by the difference on the first tick. */
import assert from 'node:assert';
import { test } from 'vitest';
import type { Surface } from '@buddies/terrain';
import type { BuddyData, Pet } from '../src/index';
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
