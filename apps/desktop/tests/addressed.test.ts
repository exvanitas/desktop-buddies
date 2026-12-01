/* Library AVIFs are read only as the bytes their names say: by the overlay, which then leaves the
   pose out, and by packed (the Maker's open and every export), which then refuses. */
import assert from 'node:assert';
import fs from 'node:fs';
import { read, write, type Buddy } from '@buddies/buddy-file';
import { test } from 'vitest';
import { addressed } from '../src/addressed';
import { createLibrary } from '../src/library';
import { createFakeExe } from '../src/shell-fake';

const RAMP = fs.readFileSync(new URL('../../../packages/test-support/fixtures/ramp.avif', import.meta.url));
const box = { x0: 0, y0: 0, x1: 1, y1: 1 };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=';
const MOCHI: Buddy = read(JSON.stringify({ app: 'desktop-buddies', version: 3, buddy: {
  character: 'cavif', name: 'Mochi', base: { src: PNG, bb: box },
  poses: { walk: { frames: [{ at: 0, bb: box }, { at: 7, bb: box }], fps: 10, anim: { src: 'data:image/avif;base64,' + RAMP.toString('base64'), n: 8 } } }
} }));

async function shelved() {
  const exe = createFakeExe(), lib = createLibrary(exe.shell, () => {});
  await lib.add(write(MOCHI));
  const avif = [...exe.files.keys()].find(k => k.endsWith('.avif'))!;
  return { exe, lib, avif };
}

test('the bytes its name says are read as they are', async () => {
  const { exe, avif } = await shelved();
  assert.deepStrictEqual(Buffer.from(await addressed(p => exe.shell.dataRead(p), avif)), RAMP);
});

test('other bytes under an AVIF\'s name are refused, whatever they are', async () => {
  const { exe, avif } = await shelved();
  /* a valid AVIF too, just not this one */
  const other = Buffer.from(RAMP); other[other.length - 1] ^= 1;
  exe.files.set(avif, new Uint8Array(other));
  await assert.rejects(addressed(p => exe.shell.dataRead(p), avif), /isn't the bytes its name says/);
});

test('packed refuses a buddy whose AVIF changed on disk, so the Maker and exports never carry other bytes', async () => {
  const { exe, lib, avif } = await shelved();
  read(await lib.packed('cavif'));
  const other = Buffer.from(RAMP); other[other.length - 1] ^= 1;
  exe.files.set(avif, new Uint8Array(other));
  await assert.rejects(lib.packed('cavif'), /isn't the bytes its name says/);
});

test('an AVIF damaged in place, at the same size, isn\'t up to date, and storing her again repairs it', async () => {
  const { exe, lib, avif } = await shelved();
  const p = lib.prepare(write(MOCHI));
  assert.ok(await lib.same(p), 'whole, she is up to date');
  const other = Buffer.from(RAMP); other[other.length - 1] ^= 1;
  exe.files.set(avif, new Uint8Array(other));
  assert.ok(!await lib.same(p), 'the same size, other bytes: not up to date');
  /* Replace, or a reimport of the original: the file is written again, whatever its size */
  await lib.store(p);
  assert.deepStrictEqual(Buffer.from(exe.files.get(avif)!), RAMP);
  read(await lib.packed('cavif'));
  assert.ok(await lib.same(p));
});

test('a store with every AVIF whole writes none of them again', async () => {
  const { exe, lib, avif } = await shelved();
  const before = exe.calls.filter(c => c.cmd === 'data_write' && c.path === avif).length;
  await lib.store(lib.prepare(write(MOCHI)));
  assert.strictEqual(exe.calls.filter(c => c.cmd === 'data_write' && c.path === avif).length, before);
});
