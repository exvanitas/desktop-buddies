// @vitest-environment happy-dom
/* A page's look on its own: System follows the computer's setting as it changes, and an overlay wears
   what it last saved at once, then the hub's, palette and mode, from the menu's channel. */
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'vitest';
import type { Said } from '../src/manager-api';
import { followLook } from '../src/overlay-look';
import { createBus } from '../src/wire';

/* the computer's setting, as matchMedia says it, and its change event; set before theme.ts first asks */
let light = false;
const changed = new Set<() => void>();
globalThis.matchMedia = ((q: string) => ({ get matches() { return q.includes('light') && light; }, media: q, addEventListener: (_: string, f: () => void) => { changed.add(f); }, removeEventListener: () => {} })) as never;
const { showLook } = await import('@buddies/peel/theme');
const tick = async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r)); };
const root = () => document.documentElement.dataset;
const memory = (held: Record<string, string> = {}) => ({ held, store: () => ({ getItem: (k: string) => held[k] ?? null, setItem: (k: string, v: string) => { held[k] = v; } }) });

beforeEach(() => { light = false; for (const a of ['data-theme', 'data-palette']) document.documentElement.removeAttribute(a); });

test('System is drawn as the computer is now, and follows it while it changes', () => {
  showLook({ palette: 'warm', mode: 'system' });
  assert.strictEqual(root().theme, 'dark');
  light = true;
  for (const f of changed) f();
  assert.strictEqual(root().theme, 'light');
  showLook({ palette: 'warm', mode: 'dark' });
  light = false; for (const f of changed) f();
  light = true; for (const f of changed) f();
  assert.strictEqual(root().theme, 'dark', 'a chosen mode stays put');
});

test('an overlay wears what it last saved at once, asks, and wears the hub\'s palette and mode', async () => {
  const bus = createBus<Said>(), hub = bus.wire(), asked: Said[] = [], m = memory({ palette: 'warm', theme: 'light' });
  hub.listen(x => asked.push(x));
  followLook(bus.wire(), m.store);
  assert.deepStrictEqual([root().palette, root().theme], ['warm', 'light'], 'before the hub says');
  await tick();
  assert.deepStrictEqual(asked, [{ k: 'look-ask' }]);
  hub.post({ k: 'look', look: { palette: 'classic', mode: 'dark' } });
  await tick();
  assert.deepStrictEqual([root().palette, root().theme], ['classic', 'dark']);
  assert.deepStrictEqual([m.held.palette, m.held.theme], ['classic', 'dark'], 'kept for its next first frame');
  hub.post({ k: 'look', look: { palette: 'purple', mode: 'dark' } } as never);
  await tick();
  assert.strictEqual(root().palette, 'classic', 'nonsense changes nothing');
});

test('the real overlay page follows the look on the menu\'s channel', () => {
  const overlay = fs.readFileSync(path.join(import.meta.dirname, '../src/overlay.ts'), 'utf8');
  assert.match(overlay, /\n {2}followLook\(broadcastWire<Said>\(MENU_CHANNEL\), \(\) => localStorage\);\n/);
  assert.ok(overlay.indexOf('followLook(') > overlay.indexOf("if (boot.mode === 'empty') return;"), 'once it has buddies to show');
});
