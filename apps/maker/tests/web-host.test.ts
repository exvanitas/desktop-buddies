// @vitest-environment happy-dom
/* The web host's AVIFs: each data URL converted per pose, so a bad one is left out alone, and only
   the AVIFs some buddy still has are held. The decode is a stand-in that never ends. */
import type { BuddyData } from '@buddies/engine';
import assert from 'node:assert';
import { test } from 'vitest';
import { createWorld } from '../src/web-host';

const BOX = { x0: 0, y0: 0, x1: 1, y1: 1 };
const REF = { ow: 100, oh: 100, w: 100, h: 100, cx: 50, by: 100, side: 100 };
const AVIF = (body: string) => 'data:image/avif;base64,' + body;
const GOOD = AVIF(btoa('avif-good')), BAD = AVIF('AAAAA');
const her = (id: string, poses: Record<string, string>): BuddyData => ({
  id, character: 'c' + id, name: id, size: 120, faces: 'right', base: { src: 'data:image/png;base64,AAAA', bb: BOX }, ref: REF,
  poses: Object.fromEntries(Object.entries(poses).map(([k, src]) => [k, { frames: [{ src: '', at: 0, bb: BOX }], fps: 6, anim: { src, n: 1 } }]))
} as unknown as BuddyData);

function world() {
  const root = document.createElement('div'); document.body.replaceChildren(root);
  return createWorld({
    root, bounds: () => ({ w: 800, h: 600 }), decode: (() => new Promise(() => {})) as never,
    env: { random: () => .5, now: () => 0, after: () => 0, cancel: () => {}, frame: () => {}, listen: () => {} }
  });
}

test('an AVIF data URL that won\'t convert leaves out that pose alone, and the world still builds', () => {
  const w = world();
  assert.doesNotThrow(() => w.sync({ pets: [her('a', { walk: BAD, stand: GOOD }), her('b', { stand: GOOD })] }));
  assert.strictEqual(w.pets.size, 2);
  /* both URLs named, only the good one's bytes held */
  assert.deepStrictEqual(w.held(), { names: 2, bytes: 1 });
});

test('a removed buddy\'s AVIFs are let go, and one another buddy still has is kept', () => {
  const w = world(), other = AVIF(btoa('avif-other'));
  w.sync({ pets: [her('a', { walk: GOOD, stand: other }), her('b', { stand: GOOD })] });
  assert.deepStrictEqual(w.held(), { names: 2, bytes: 2 });
  w.sync({ pets: [her('b', { stand: GOOD })] });
  assert.deepStrictEqual(w.held(), { names: 1, bytes: 1 });
  w.sync({ pets: [] });
  assert.deepStrictEqual(w.held(), { names: 0, bytes: 0 });
});
