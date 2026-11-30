/* Every look, each palette dark and light, reaches WCAG 2.2 AA on every pair its tokens make. A new
   look, or a changed colour, has to pass here before it ships. */
import assert from 'node:assert';
import fs from 'node:fs';
import { test } from 'vitest';
import { LOOKS, overlayOf, pairs, ratio, rgb, tokensOf } from './looks';

const COLOURS = Object.keys(tokensOf(':root')).filter(k => k !== 'world');

test('every look names every colour, so none leaks in from another', () => {
  for (const l of LOOKS) assert.deepStrictEqual(Object.keys(tokensOf(l.selector)).filter(k => k !== 'world').sort(), [...COLOURS].sort(), l.selector);
});

for (const l of LOOKS) {
  test(`${l.palette} ${l.mode} reaches AA everywhere`, () => {
    const bad = pairs(tokensOf(l.selector), overlayOf(l.palette), l.mode)
      .map(([what, fg, bg, need]) => ({ what, got: ratio(fg, bg), need }))
      .filter(p => p.got < p.need)
      .map(p => `${p.what}: ${p.got.toFixed(2)}, needs ${p.need}`);
    assert.deepStrictEqual(bad, []);
  });
}

test('what draws the focus ring and the chosen frame uses --ring, which the pairs above check', () => {
  const peel = fs.readFileSync(new URL('../peel.css', import.meta.url), 'utf8'), maker = fs.readFileSync(new URL('../../maker-view/src/maker-view.css', import.meta.url), 'utf8');
  assert.match(peel, /:focus-visible \{ outline: 2px solid var\(--ring\);/);
  assert.match(peel, /\.menu button:focus-visible \{ outline: 0; box-shadow: inset 0 0 0 2px var\(--ring\); \}/, 'a menu item has the ring, not only the tint');
  assert.match(maker, /\.fs-t\.on \{ box-shadow: 0 0 0 2px var\(--ring\); \}/);
});

test('colours are read as CSS reads them: #fff is white, so white words on the From badge fail', () => {
  assert.deepStrictEqual(rgb('#fff'), [255, 255, 255, 1]);
  assert.deepStrictEqual(rgb('#5d7fa6'), [93, 127, 166, 1]);
  assert.throws(() => rgb('#ffff'));
  assert.ok(ratio('#fff', overlayOf('warm').from!) < 4.5);
});

test("a palette with no desktop block of its own is an error, not Classic's colours", () => {
  const view = fs.readFileSync(new URL('../../view/src/view.css', import.meta.url), 'utf8');
  assert.throws(() => overlayOf('warm', view.replace(':root[data-palette="warm"]', ':root[data-palette="gone"]')), /no :root\[data-palette="warm"\] block/);
});
