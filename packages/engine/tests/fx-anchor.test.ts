/* Effects start from the picture on show: Sleep's z over her head where she lies, not over the top
   of a clip that starts standing, and from the picture drawn on the tick it starts, not the one before.
   Upright, from the top of the picture by her standing height, so art that only reaches higher or lower
   below her face doesn't move them. Only what she does lying down can be lying. Tears from a tall
   figure's eyes, near the top of her art; round art keeps the old guess. Tall, narrow art (a rabbit's
   ears) gets the same guess, so its tears can start above its eyes: the box can't tell ears from hair. */
import assert from 'node:assert';
import { test } from 'vitest';
import type { ContentBox } from '@buddies/buddy-file';
import type { Particle, Pet } from '../src/index';
import { BUDDY, screen, world, type TestWorld } from './support';

const frame = (n: string, bb: ContentBox) => ({ src: `data:image/png;base64,${n}`, bb });
const STAND = { x0: .35, y0: 0, x1: .65, y1: 1 };
/* sitting with her legs out: as low, but only 1.2 times as wide as tall */
const SITS = { x0: .3, y0: .6, x1: .78, y1: 1 };
/* lying low across the picture, her head toward the left as drawn (she faces left) */
const LIE = { x0: 0, y0: .6, x1: .7, y1: 1 };

interface Start { kind: string; text?: string; x: number; y: number; src: string; was: string }
function on(poses: Parameters<typeof BUDDY>[1]) {
  const w = world([screen('s', 0, 0, 1600, 900)], { seed: 3 }), pet = w.add(BUDDY('a', { size: 150, faces: 'left', ...poses }));
  pet.bring({ x: 800, y: 900 }); w.run(120);
  /* each effect where it starts, from where she's drawn (the turn line on the floor), once the tick
     it starts in has drawn her and before it moves; with the picture drawn then and the one before */
  const started: Start[] = [], fresh: Particle[] = [], spawn = w.sim.world.spawn, tick = pet.tick;
  const src = () => pet.frame({ x: 0, y: 0, scale: 1 }).src!;
  w.sim.world.spawn = (kind, x, y, o) => { const p = spawn(kind, x, y, o); fresh.push(p); return p; };
  pet.tick = dt => {
    const was = src(); tick(dt);
    const f = pet.frame({ x: 0, y: 0, scale: 1 }), b = f.box;
    for (const p of fresh.splice(0)) started.push({ kind: p.kind, text: p.text, x: p.x - b.l - b.ox, y: b.t + b.oy - p.y, src: f.src!, was });
  };
  return { w, pet, started };
}
const play = (w: TestWorld, pet: Pet, name: string, dir: number, n = 60 * 30) => { pet.P.dir = dir; pet.act(name); pet.P.dur = 1e9; pet.P.dir = dir; w.run(n); };
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < .5, `${what}: ${a.toFixed(1)}, not ${b.toFixed(1)}`);

test('Sleep: the z starts over her head where she lies, on the side she faces, not over a clip that starts standing', () => {
  for (const dir of [-1, 1]) {
    const { w, pet, started } = on({ poses: { stand: { frames: [frame('S', STAND)] }, sleep: { fps: 6, frames: [frame('A', STAND), ...Array.from({ length: 9 }, (_, i) => frame('B' + i, SITS)), ...Array.from({ length: 30 }, (_, i) => frame('L' + i, LIE))] } } });
    play(w, pet, 'sleep', dir);
    const z = (p: string) => started.filter(s => s.kind === 'text' && s.src.includes('base64,' + p)), zs = z('L'), up = z('A'), sits = z('B');
    assert.ok(zs.length >= 3, `${zs.length} z`);
    /* while she still stands, over her standing head */
    for (const s of up) near(s.y, 142.5, 'z up while standing');
    /* sitting, upright: from the top of the picture (60 px up), 0.05 of her standing height (150) down */
    assert.ok(sits.length >= 1, `${sits.length} z sitting`);
    for (const s of sits) { near(s.y, 52.5, 'z up while sitting'); near(s.x * dir, 30, 'z out while sitting'); }
    /* the lying picture: 60 px tall and 105 wide; her head the 60 px square at the end she faces, its
       middle 45 px out from the turn line, and the z 30 px further out and 57 up */
    for (const s of zs) { near(s.y, 57, 'z up lying (the clip\'s top is at 150)'); near(s.x * dir, 75, 'z out on the side she faces'); }
  }
});

test('Sleep: a z that starts on the tick her picture changes starts from the new picture, lying to sitting up and back', () => {
  /* 12 fps: a picture every 5 ticks, so the z every 55 starts on a change. 11 lying, then 11 upright: the
     first z on the 12th picture (upright, the one before lying), the next on the 1st (lying, the one
     before upright). */
  const UP = { x0: .35, y0: .2, x1: .65, y1: 1 };
  const { w, pet, started } = on({ poses: { stand: { frames: [frame('S', STAND)] }, sleep: { fps: 12, frames: [...Array.from({ length: 11 }, (_, i) => frame('L' + i, LIE)), ...Array.from({ length: 11 }, (_, i) => frame('U' + i, UP))] } } });
  play(w, pet, 'sleep', -1, 60 * 20);
  const zs = started.filter(s => s.kind === 'text' && s.text === 'z');
  const toUp = zs.filter(s => s.src.includes(',U') && s.was.includes(',L')), toLie = zs.filter(s => s.src.includes(',L') && s.was.includes(',U'));
  assert.ok(toUp.length >= 2 && toLie.length >= 2, `${toUp.length} z lying to upright, ${toLie.length} back`);
  /* upright, 120 px tall: from its top, 0.05 of 150 down, 30 px out; lying as in the test above */
  for (const s of toUp) { near(s.y, 112.5, 'z up, sitting up'); near(-s.x, 30, 'z out, sitting up'); }
  for (const s of toLie) { near(s.y, 57, 'z up, lying'); near(-s.x, 75, 'z out, lying'); }
});

test('Shy: the blush stays on her face when her legs tuck and only the bottom of her art moves', () => {
  /* the same top, her art ending 60 px higher in the second picture */
  const TUCK = { x0: .35, y0: 0, x1: .65, y1: .6 };
  const { w, pet } = on({ poses: { stand: { frames: [frame('S', STAND)] }, shy: { fps: 6, frames: [frame('F', STAND), frame('T', TUCK)] } } });
  pet.P.dir = -1; pet.act('shy'); pet.P.dur = 1e9;
  const ys = new Map<string, number[]>();
  for (let i = 0; i < 120; i++) {
    w.frame();
    const f = pet.frame({ x: 0, y: 0, scale: 1 }), b = f.box, blush = w.sim.world.fx.find(p => p.text === '///');
    if (blush && blush.life > 1) ys.set(f.src!, [...(ys.get(f.src!) || []), b.t + b.oy - blush.y]);
  }
  assert.equal(ys.size, 2, 'both pictures shown with the blush');
  /* 0.15 of her standing height above the old middle, as on her standing art: 0.35 of 150 below her top */
  for (const [src, v] of ys) for (const y of v) near(y, 97.5, `blush up on ${src.slice(-1)}`);
});

test('Only what she does lying down can be lying: a low, wide picture of Cry is upright, the same in Sleep lies', () => {
  /* 120 x 60 at 150, her feet spread, her head in the middle */
  const SPREAD = { x0: .1, y0: .6, x1: .9, y1: 1 };
  const { w, pet, started } = on({ poses: { stand: { frames: [frame('S', STAND)] }, cry: { frames: [frame('C', SPREAD)] }, sleep: { frames: [frame('Z', SPREAD)] } } });
  play(w, pet, 'cry', -1, 60 * 10);
  const t = started.filter(s => s.kind === 'tear');
  assert.ok(t.length > 5, `${t.length} tears`);
  /* upright: her eyes half a head (0.55 of her standing width, 45) below the top (60 px up), 0.17 of
     that width each side */
  for (const s of t) { near(s.y, 60 - .55 * 45, 'tears up'); near(Math.abs(s.x), 45 * .17, 'tears out'); }
  started.length = 0;
  play(w, pet, 'sleep', -1, 60 * 10);
  const zs = started.filter(s => s.kind === 'text' && s.text === 'z');
  assert.ok(zs.length >= 2, `${zs.length} z`);
  /* lying: the 60 px square at the end she faces, its middle 30 px from the turn line */
  for (const s of zs) { near(s.y, 30 + 27, 'z up'); near(-s.x, 30 + 30, 'z out'); }
});

test('Cry: a tall figure\'s tears start at her eyes near the top; round art keeps the old guess', () => {
  const eyes = (bb: ContentBox) => {
    const { w, pet, started } = on({ poses: { stand: { frames: [frame('S', bb)] }, cry: { frames: [frame('C', bb)] } } });
    play(w, pet, 'cry', -1);
    const t = started.filter(s => s.kind === 'tear');
    assert.ok(t.length > 5, `${t.length} tears`);
    return t.map(s => s.y / 150);
  };
  /* 0.6 wide, 1 tall: half a head width (0.55 of 0.6) down from the top */
  for (const h of eyes({ x0: .2, y0: 0, x1: .8, y1: 1 })) assert.ok(Math.abs(h - (1 - .55 * .6)) < .01, `tall: ${h.toFixed(3)} of her height`);
  /* 0.36 wide, 1 tall (a tall figure): half a head down too */
  for (const h of eyes({ x0: .32, y0: 0, x1: .68, y1: 1 })) assert.ok(Math.abs(h - (1 - .55 * .36)) < .01, `figure: ${h.toFixed(3)} of her height`);
  /* 0.3 wide, 1 tall: half a head down too, a thin figure's eyes or above a rabbit's */
  for (const h of eyes(STAND)) assert.ok(Math.abs(h - (1 - .55 * .3)) < .01, `narrow: ${h.toFixed(3)} of her height`);
  /* 0.8 wide, 0.9 tall: the middle and 0.12 of it, as before */
  for (const h of eyes({ x0: .1, y0: .1, x1: .9, y1: 1 })) assert.ok(Math.abs(h - .9 * .62) < .01, `round: ${h.toFixed(3)} of her height`);
});
