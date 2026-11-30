/* DESIGN.md's worked-out contrast, from the tokens the pages really ship, and the same sums for what's new
   in the Maker. The browser check measures rendered text as well. Text needs 4.5, shapes need 3. */
import assert from 'node:assert';
import fs from 'node:fs';
import { test } from 'vitest';
import { LOOKS, ratio, tokensOf } from '../../peel/tests/looks';

const view = fs.readFileSync(new URL('../src/maker-view.css', import.meta.url), 'utf8');
/* Classic's, which DESIGN.md's table is about */
const dark = tokensOf(':root'), light = tokensOf(':root[data-theme="light"]');
const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= .06, `${what}: ${got.toFixed(2)} isn't ${want}`);

test('the ratios in DESIGN.md still hold', () => {
  const table: [string, string, string, number, number][] = [
    ['text on sheet', 'cream', 'sheet', 12.3, 10.3], ['dim on sheet', 'dim', 'sheet', 6.6, 5.7], ['dim on window back', 'dim', 'back', 7.9, 4.8],
    ['faint on window back', 'faint', 'back', 5.7, 4.8], ['status when out', 'out-ink', 'sheet', 8.4, 5.4], ['warn on sheet', 'warn', 'sheet', 7.6, 7.9],
    ['dots on sheet', 'dot', 'sheet', 9.5, 4.6], ['dots on pad', 'dot', 'pad', 3.9, 6.1]
  ];
  for (const [what, fg, bg, d, l] of table) {
    near(ratio(dark[fg]!, dark[bg]!), d, `${what}, dark`);
    near(ratio(light[fg]!, light[bg]!), l, `${what}, light`);
  }
});

test('the Maker\'s own surfaces reach 4.5 in every look', () => {
  for (const { selector: name } of LOOKS) {
    const t = tokensOf(name);
    const pairs: [string, string, string][] = [
      ['title on window back', t.cream!, t.back!], ['dim on window back', t.dim!, t.back!],
      ['word in the tray', t.cream!, t['sheet-2']!], ['dim in the tray', t.dim!, t['sheet-2']!],
      ['chip in the tray', t.cream!, t.chip!], ['chip on hover', t.cream!, t['edge-2']!],
      ['on a Go button', t.ink!, t.sun!], ['on a Go button, hover', t.ink!, t['sun-up']!],
      ['paper ink', t['paper-ink']!, t.paper!], ['paper dim', t['paper-dim']!, t.paper!],
      ['failed save, on its sheet', t.warn!, t.sheet!], ['its why and fix', t.dim!, t.sheet!],
      ['first step, on the pad', t.cream!, t.pad!], ['tip on the first sheet', t.dim!, t.sheet!],
      ['a toast', t.back!, t.cream!], ['a menu', t.cream!, t['sheet-2']!], ['a bad button in a confirm', t.warn!, t['sheet-2']!]
    ];
    for (const [what, fg, bg] of pairs) assert.ok(ratio(fg, bg) >= 4.5, `${what}, ${name}: ${ratio(fg, bg).toFixed(2)}`);
  }
});

test('the dark backing is the look\'s, and reads in every look', () => {
  assert.match(view, /\.mk\[data-back="dark"\] \{ --bk: var\(--bk-dark\); --bk-ink: var\(--bk-dark-ink\); --bk-dim: var\(--bk-dark-dim\); \}/);
  assert.doesNotMatch(view, /#b9acd0|#2e2856/, 'no Classic colour written into the Maker\'s own sheet');
  for (const { selector } of LOOKS) {
    const t = tokensOf(selector);
    assert.ok(ratio(t['bk-dark-ink']!, t['bk-dark']!) >= 4.5, selector);
    assert.ok(ratio(t['bk-dark-dim']!, t['bk-dark']!) >= 4.5, selector);
  }
});

test('a bubble and a white field read on any backing', () => {
  assert.ok(ratio('#2a2040', '#ffffff') >= 4.5);
  assert.ok(ratio('#6a5f80', '#ffffff') >= 4.5);
});
