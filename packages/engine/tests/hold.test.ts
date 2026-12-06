/* Another app's hold on a buddy (the local API, version 2): a looping pose she keeps coming back to,
   her own wandering stopped, ended by the app or by the person; and what she tells whoever runs the
   world about what the person does to her. */
import assert from 'node:assert';
import { test } from 'vitest';
import { HOLD, type BuddyData, type Pet, type Told } from '../src/index';
import { BUDDY, screen, world } from './support';

const BB = { x0: 0, y0: 0, x1: 1, y1: 1 };
const frames = (key: string, n = 2) => ({ fps: 6, frames: Array.from({ length: n }, (_, i) => ({ src: `data:image/png;base64,${key}${i}`, bb: BB })) });
const VP = { x: 0, y: 0, scale: 1 };
const POSES: BuddyData['poses'] = { think: frames('think'), sit: frames('sit'), wave: frames('wave') };

function onFloor(seed = 1) {
  const w = world([screen('s', 0, 0, 1600, 900)], { seed }), told: { id: string; what: Told }[] = [];
  w.sim.world.heard = (id, what) => told.push({ id, what });
  const pet = w.add(BUDDY('a', { poses: POSES }));
  assert.ok(w.until(() => pet.P.surf === 'floor' && pet.P.state !== 'land', 2000));
  return { w, pet, told };
}
const showing = (pet: Pet) => pet.frame(VP).src ?? '';

test('a hold shows the pose, loops it, and stays: her own wandering stops', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const { w, pet } = onFloor(seed);
    w.sim.hold('a', 'think');
    w.run(30);
    assert.strictEqual(pet.P.state, HOLD, `seed ${seed}`);
    /* a minute and a half of world time: she never picks anything of her own */
    const seen = new Set<string>(), states = new Set<string>(), x = pet.P.x;
    for (let i = 0; i < 5400; i++) { w.frame(); seen.add(showing(pet)); states.add(pet.P.state); }
    assert.deepStrictEqual([...states], [HOLD], `seed ${seed}: only the hold`);
    assert.ok([...seen].every(s => s.includes('think')), `seed ${seed}: only her think art, ${[...seen].join(' ')}`);
    assert.ok(seen.size > 1, `seed ${seed}: and it loops through its frames`);
    assert.strictEqual(pet.P.x, x, `seed ${seed}: she doesn't walk off`);
  }
});

test('a new pose takes over the hold at once, and release sends her back to her own life', () => {
  const { w, pet } = onFloor();
  w.sim.hold('a', 'think'); w.run(10);
  w.sim.hold('a', 'sit'); w.frame();
  assert.ok(showing(pet).includes('sit'), showing(pet));
  w.sim.hold('a', null); w.frame();
  assert.strictEqual(pet.P.hold, null);
  assert.notStrictEqual(pet.P.state, HOLD);
  assert.ok(w.until(() => pet.P.state !== 'idle', 60 * 60), 'and she picks something of her own again');
});

test('a click gets her usual reaction, then she goes back to the hold', () => {
  const { w, pet, told } = onFloor();
  w.sim.hold('a', 'think'); w.run(10);
  w.sim.input.down('a', pet.P.x, pet.P.y); w.sim.input.up('a'); w.frame();
  assert.deepStrictEqual(told.map(t => t.what), ['clicked']);
  assert.notStrictEqual(pet.P.state, HOLD, 'she reacts');
  assert.ok(w.until(() => pet.P.state === HOLD, 60 * 30), 'and comes back to it');
  assert.strictEqual(pet.P.hold, 'think');
});

test('the person wins: picking her up ends the hold, and she says where she came down', () => {
  const { w, pet, told } = onFloor();
  w.sim.hold('a', 'think'); w.run(10);
  w.sim.input.down('a', pet.P.x, pet.P.y); w.sim.input.move('a', 600, 300); w.sim.input.move('a', 600, 300); w.frame();
  assert.strictEqual(pet.P.state, 'held');
  assert.strictEqual(pet.P.hold, null, 'the hold is gone at once');
  assert.deepStrictEqual(told.map(t => t.what), ['picked-up', 'hold-ended']);
  w.sim.input.up('a');
  assert.ok(w.until(() => told.some(t => t.what === 'landed'), 2000));
  assert.deepStrictEqual(told.map(t => t.what), ['picked-up', 'hold-ended', 'thrown', 'landed']);
  assert.ok(w.until(() => pet.P.surf === 'floor' && pet.P.state === 'idle', 2000));
  assert.ok(w.until(() => pet.P.state !== 'idle', 60 * 60), 'nothing brings the hold back');
  assert.notStrictEqual(pet.P.state, HOLD);
});

test('a hold asked for while she\'s in the person\'s hand ends as it starts', () => {
  const { w, pet, told } = onFloor();
  w.sim.input.down('a', pet.P.x, pet.P.y); w.sim.input.move('a', 600, 300); w.sim.input.move('a', 600, 300); w.frame();
  told.length = 0;
  w.sim.hold('a', 'think');
  assert.strictEqual(pet.P.hold, null);
  assert.deepStrictEqual(told.map(t => t.what), ['hold-ended']);
  w.sim.input.up('a');
  assert.ok(w.until(() => pet.P.surf === 'floor' && pet.P.state === 'idle', 2000));
  w.run(600);
  assert.notStrictEqual(pet.P.state, HOLD);
});

test('in the air, a hold waits till she lands', () => {
  const w = world([screen('s', 0, 0, 1600, 900)]);
  const pet = w.add(BUDDY('a', { poses: POSES }));
  assert.strictEqual(pet.P.surf, 'air');
  w.sim.hold('a', 'sit');
  assert.ok(w.until(() => pet.P.state === HOLD, 2000));
  assert.ok(showing(pet).includes('sit'));
});

test('nothing asked for by name can leave her in the hold with no pose', () => {
  const { w, pet } = onFloor();
  pet.act(HOLD); w.frame();
  assert.notStrictEqual(pet.P.state, HOLD);
  /* and a hold whose pose is cleared behind its back lets her go on the next tick */
  w.sim.hold('a', 'think'); w.run(5);
  pet.P.hold = null; w.frame();
  assert.notStrictEqual(pet.P.state, HOLD);
});

test('an app line: in place by its bubble id, for the time asked, badge or none, and taken back', () => {
  const { w, pet } = onFloor();
  const bubble = () => pet.frame(VP).bubble;
  w.sim.say('a', 'Setting a timer', 'Clock', { key: 'timer', ms: 4000 }); w.frame();
  const pop = bubble().pop;
  assert.strictEqual(bubble().text, 'Setting a timer');
  assert.strictEqual(bubble().from, 'Clock');
  w.sim.say('a', 'Timer set', 'Clock', { key: 'timer', ms: 4000 }); w.frame();
  assert.strictEqual(bubble().text, 'Timer set');
  assert.strictEqual(bubble().pop, pop, 'replaced in place: no new pop');
  w.sim.say('a', 'Another', 'Clock', { key: 'other', ms: 4000 }); w.frame();
  assert.strictEqual(bubble().pop, pop + 1, 'another id is a new line');
  w.sim.say('a', 'Again', 'Other app', { key: 'other', ms: 4000 }); w.frame();
  assert.strictEqual(bubble().pop, pop + 2, 'and so is another app\'s, whatever its id');
  /* its time */
  w.sim.say('a', 'Short', 'Clock', { ms: 2000 });
  w.run(Math.ceil(1900 / 16.667));
  assert.strictEqual(bubble().hidden, false);
  w.run(10);
  assert.strictEqual(bubble().hidden, true);
  /* no badge */
  w.sim.say('a', 'Quiet', 'Clock', { badge: false }); w.frame();
  assert.strictEqual(bubble().text, 'Quiet');
  assert.strictEqual(bubble().from, undefined);
  /* her own line still waits for an app's, badge or not */
  pet.say('Her own'); w.frame();
  assert.strictEqual(bubble().text, 'Quiet');
  /* taken back: only by its app, and only with its id when one is given */
  assert.strictEqual(w.sim.unsay('a', 'Other app'), false);
  w.sim.say('a', 'Keyed', 'Clock', { key: 'k' }); w.frame();
  assert.strictEqual(w.sim.unsay('a', 'Clock', 'nope'), false);
  assert.strictEqual(bubble().hidden, false);
  assert.strictEqual(w.sim.unsay('a', 'Clock', 'k'), true);
  w.frame();
  assert.strictEqual(bubble().hidden, true);
});
