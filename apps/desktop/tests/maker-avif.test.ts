/* Format 3 through the app's whole Maker save path: the real hub on the fake exe, the real page logic,
   maker-core, and the page's real gate (gate.ts) on the fake data folder, every route alike. The decode
   behind the gate is a stand-in that names each picture for its place. */
import assert from 'node:assert';
import fs from 'node:fs';
import { read, write, type Buddy } from '@buddies/buddy-file';
import { createPreviews } from '@buddies/maker-core';
import { avifHash, createGate } from '@buddies/view/gate';
import { test } from 'vitest';
import { dataGateStore } from '../src/gate-store';
import type { Said } from '../src/manager-api';
import { VETTING_FILE } from '../src/vetting';
import { changes, createDisk, hubOn, makerOn, manifestOf, png, type HubRun } from './maker-harness';
import { chunk, png as walkable } from '../../../packages/validate-buddy/tests/make';

/* real PNGs, each its own: a format 3 buddy's pictures are walked as she comes in */
const still = (seed: string) => ({ src: 'data:image/png;base64,' + Buffer.from(walkable(4, 4, { extra: [chunk('tEXt', [...Buffer.from('n\\0' + seed)])] })).toString('base64'), bb: { x0: .1, y0: .1, x1: .9, y1: 1 } });
const RAMP = fs.readFileSync(new URL('../../../packages/test-support/fixtures/ramp.avif', import.meta.url));
const AVIF = 'data:image/avif;base64,' + RAMP.toString('base64');
const box = (y1 = 1) => ({ x0: 0, y0: 0, x1: 1, y1 });
const MOCHI: Buddy = read(JSON.stringify({ app: 'desktop-buddies', version: 3, buddy: {
  character: 'cavif', name: 'Mochi', base: still('cavif-base'),
  poses: { stand: { frames: [still('cavif-stand')], fps: 6, scale: 1 }, walk: { frames: [{ at: 0, bb: box() }, { at: 5, bb: box() }, { at: 7, bb: box() }], fps: 10, anim: { src: AVIF, n: 8 } } }
} }));

/* The Maker page's previews, as maker-env.ts makes them, through a real gate on the fake data folder */
function previews(r: HubRun, decoded: string[]) {
  const wire = r.bus.wire();
  const gate = createGate(dataGateStore(r.exe.shell, 'maker-test', hash => wire.post({ k: 'vet-passed', hash } satisfies Said)), {
    decode: (async (b: Uint8Array) => { decoded.push(await avifHash(b)); return Array.from({ length: 8 }, () => ({ close() {} })); }) as never
  });
  return createPreviews(async (bytes, passedOnly) => (await (passedOnly ? gate.passedOnly : gate.decode)(bytes)).map((_, i) => png(`ramp-${i}`)));
}
async function holding(b: Buddy, before: (r: HubRun) => Promise<void> = async () => {}) {
  const exe = createDisk(), r = await hubOn(exe, write(b)), decoded: string[] = [];
  await before(r);
  const page = await makerOn(r, b.character, { previews: previews(r, decoded) });
  for (let i = 0; i < 6; i++) await r.done();
  return { exe, r, page, decoded };
}
const onDisk = (exe: ReturnType<typeof createDisk>) => JSON.parse(manifestOf(exe, 'cavif'));
const avifFiles = (exe: ReturnType<typeof createDisk>) => [...exe.files.keys()].filter(k => k.startsWith('library/cavif/') && k.endsWith('.avif'));
const vetted = (exe: ReturnType<typeof createDisk>) => exe.files.has(VETTING_FILE) ? JSON.parse(new TextDecoder().decode(exe.files.get(VETTING_FILE))) : null;
const turnOff = (hash: string) => async (r: HubRun) => { await r.exe.shell.dataWrite(VETTING_FILE, JSON.stringify({ failed: [hash], passed: [] })); };

test('opened in the Maker her AVIF frames show, through the gate; the pass goes to the hub; untouched, nothing is written', async () => {
  const { exe, page, decoded } = await holding(MOCHI);
  const hash = await avifHash(RAMP);
  assert.deepStrictEqual(decoded, [hash]);
  assert.deepStrictEqual(page.maker.current()!.poses.walk!.frames.map(f => [f.at, f.src]), [[0, png('ramp-0')], [5, png('ramp-5')], [7, png('ramp-7')]]);
  assert.deepStrictEqual(vetted(exe)?.passed, [hash], 'the hub wrote down the pass the Maker\'s gate reported');
  assert.ok(![...exe.files.keys()].some(k => k.startsWith('decoding/')), 'its marker cleared');
  const before = changes(exe).filter(c => !c.path?.startsWith?.('vetting')).length;
  page.maker.saveNow(); await page.pass(1000);
  assert.strictEqual(changes(exe).filter(c => !c.path?.startsWith?.('vetting')).length, before, 'the same her: no write');
});

test('bytes turned off are never decoded by the Maker, on Edit or by its own import; the pose is kept as it was', async () => {
  const hash = await avifHash(RAMP);
  const { exe, page, decoded } = await holding(MOCHI, turnOff(hash));
  assert.deepStrictEqual(decoded, [], 'not on Edit');
  assert.ok(page.maker.current()!.poses.walk!.frames.every(f => f.src === ''), 'not shown');
  assert.ok(page.toasts.some(t => /can't be shown here, so it's kept as it was\. .*turned off/.test(t)), page.toasts.join('\n'));
  /* her own import, in the Maker, of a file holding the same bytes */
  const other = { ...MOCHI, character: 'cother', name: 'Other' };
  await page.maker.importBuddy({ name: 'other.buddy', type: 'application/octet-stream', text: async () => write(other) });
  for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r));
  assert.deepStrictEqual(decoded, [], 'not on import either');
  /* an edit elsewhere: she's saved with her Walk as it was */
  page.maker.current()!.size = 130;
  page.maker.select(page.maker.state.pets.find(p => p.character === 'cavif')!.id);
  page.maker.current()!.size = 130; page.maker.saveNow(); await page.pass(1000);
  const m = onDisk(exe);
  assert.strictEqual(m.buddy.size, 130);
  assert.deepStrictEqual({ ...m.buddy.poses.walk, anim: { n: m.buddy.poses.walk.anim.n } }, { ...JSON.parse(write(MOCHI)).buddy.poses.walk, anim: { n: 8 } });
  assert.deepStrictEqual(Buffer.from(exe.files.get(avifFiles(exe)[0]!)!), RAMP, 'and its AVIF bytes as they were');
});

test('a box and the order changed: saved with her AVIF, its bytes the same, one file', async () => {
  const { exe, page } = await holding(MOCHI);
  const f = page.maker.current()!.poses.walk!.frames;
  f.reverse(); f[0] = { ...f[0]!, bb: box(.8) };
  page.maker.saveNow(); await page.pass(1000);
  const m = onDisk(exe);
  assert.deepStrictEqual(m.buddy.poses.walk.frames, [{ at: 7, bb: box(.8) }, { at: 5, bb: box() }, { at: 0, bb: box() }]);
  assert.deepStrictEqual(avifFiles(exe), [`library/cavif/${m.buddy.poses.walk.anim.src}`]);
  assert.deepStrictEqual(Buffer.from(exe.files.get(avifFiles(exe)[0]!)!), RAMP);
});

test('a new picture in Walk is a frame of its own beside her AVIF\'s: still one AVIF file, nothing re-encoded', async () => {
  const { exe, page } = await holding(MOCHI);
  page.maker.current()!.poses.walk!.frames.push(still('new'));
  page.maker.saveNow(); await page.pass(1000);
  const m = onDisk(exe);
  assert.strictEqual(m.version, 3);
  assert.strictEqual(m.buddy.poses.walk.frames.length, 4);
  assert.deepStrictEqual(m.buddy.poses.walk.frames.slice(0, 3).map((x: { at: number }) => x.at), [0, 5, 7]);
  assert.deepStrictEqual(Buffer.from(exe.files.get(avifFiles(exe)[0]!)!), RAMP);
});

test('Keep as new carries her AVIF pose whole', async () => {
  const { page } = await holding(MOCHI);
  const p = page.maker.current()!;
  const copy = { ...structuredClone(p), character: 'cnew' };
  assert.deepStrictEqual(JSON.parse(write(copy)).buddy.poses.walk, JSON.parse(write(MOCHI)).buddy.poses.walk);
});
