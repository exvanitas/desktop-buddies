/* Format 3 in the hub: her AVIF pose goes to the world as any pose does. An overlay that can't draw it
   (a decode that failed or ran out of time, or bytes that aren't what their name says) says so, and the
   hub leaves that pose out for the run, so she falls back as for an empty slot. Nothing about it is
   written anywhere: the next run tries it again. */
import assert from 'node:assert';
import fs from 'node:fs';
import { read, unpack, type Buddy } from '@buddies/buddy-file';
import { test } from 'vitest';
import type { Message } from '../src/host';
import { createHub } from '../src/hub-core';
import type { Said } from '../src/manager-api';
import type { Monitor } from '../src/shell';
import { createFakeExe, type FakeExe } from '../src/shell-fake';
import { createBus } from '../src/wire';

const RAMP = fs.readFileSync(new URL('../../../packages/test-support/fixtures/ramp.avif', import.meta.url));
const box = { x0: 0, y0: 0, x1: 1, y1: 1 };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=';
const ID = 'c3ramp';
/* her Walk is an AVIF of 8 pictures; Stand is a picture */
const RAMPY: Buddy = read(JSON.stringify({ app: 'desktop-buddies', version: 3, buddy: {
  character: ID, name: 'Ramp', base: { src: PNG, bb: box },
  poses: { stand: { frames: [{ src: PNG, bb: box }] }, walk: { frames: [{ at: 0, bb: box }, { at: 5, bb: box }], fps: 8, anim: { src: 'data:image/avif;base64,' + RAMP.toString('base64'), n: 8 } } }
} }));
const monitor = (i: number, x: number): Monitor => ({ i, name: 'M' + i, primary: x === 0, scale: 1, x, y: 0, w: 1920, h: 1040, full: { x, y: 0, w: 1920, h: 1080 } });

/* Her library folder as the hub writes it: images by their bytes, then the manifest. */
async function shelved(e: FakeExe) {
  const u = unpack(RAMPY), names = new Map<string, string>();
  for (const f of u.images) {
    const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', f.bytes as Uint8Array<ArrayBuffer>), 0, 16)].map(x => x.toString(16).padStart(2, '0')).join('');
    const name = hex + f.name.slice(f.name.lastIndexOf('.'));
    names.set(f.name, name);
    await e.shell.dataWrite(`library/${ID}/${name}`, f.bytes);
  }
  const m = JSON.parse(u.manifest);
  m.buddy.base.src = names.get(m.buddy.base.src); m.buddy.poses.stand.frames[0].src = names.get(m.buddy.poses.stand.frames[0].src);
  m.buddy.poses.walk.anim.src = names.get(m.buddy.poses.walk.anim.src);
  await e.shell.dataWrite(`library/${ID}/buddy.json`, JSON.stringify(m));
  await e.shell.dataWrite('settings.json', JSON.stringify({ out: [ID], look: { palette: 'classic', mode: 'dark' } }));
  return `library/${ID}/${m.buddy.poses.walk.anim.src}`;
}

/* A run of the hub on `disk`'s data folder, in an exe of its own, with a page on its wire. */
async function run(disk: FakeExe) {
  const exe = createFakeExe({ monitors: [monitor(0, 0)], args: ['--no-manager'] });
  for (const [path, bytes] of disk.files) await exe.shell.dataWrite(path, bytes);
  const bus = createBus<Said>(), sent: Message[] = [], page = bus.wire();
  const hub = createHub({ shell: exe.shell, send: m => sent.push(m), seed: async () => null, after: () => {}, wire: bus.wire() });
  await hub.start();
  const settle = async () => { for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r, 1)); await hub.settled; } };
  await settle();
  const walk = () => { const p = [...sent].reverse().find(m => m.k === 'pets' || m.k === 'start') as Extract<Message, { k: 'pets' | 'start' }>; return p.pets.find(x => x.id.startsWith(ID))?.poses.walk; };
  return { exe, sent, page, walk, settle };
}
/* every path the data folder holds, outside her library folder and the settings */
const other = (e: FakeExe) => [...e.files.keys()].filter(k => !k.startsWith('library/') && k !== 'settings.json');

test('her AVIF pose reaches the world from the start, by its library path, with nothing written for it', async () => {
  const disk = createFakeExe({ monitors: [monitor(0, 0)], args: ['--no-manager'] }), src = await shelved(disk);
  const r = await run(disk);
  const start = r.sent.find(m => m.k === 'start') as Extract<Message, { k: 'start' }>;
  assert.strictEqual(start.pets[0]!.poses.walk!.anim!.src, src);
  assert.deepStrictEqual(other(r.exe), []);
  assert.ok(!r.exe.calls.some(c => /^data_(write|delete)$/.test(c.cmd) && /vetting|decoding/.test(String(c.path))), 'no vetting file, no markers');
});

test('a pose an overlay can\'t draw is out for the run, said in the log, and tried again the next run', async () => {
  const disk = createFakeExe({ monitors: [monitor(0, 0)], args: ['--no-manager'] }), src = await shelved(disk);
  const a = await run(disk);
  a.page.post({ k: 'avif-broken', src }); await a.settle();
  assert.strictEqual(a.walk(), undefined, 'she falls back as for an empty slot');
  assert.ok(a.exe.logs.some(l => l.includes(`avif ${src} left out for this run`)), a.exe.logs.join('\n'));
  /* said twice, sent once */
  const pets = a.sent.filter(m => m.k === 'pets').length;
  a.page.post({ k: 'avif-broken', src }); await a.settle();
  assert.strictEqual(a.sent.filter(m => m.k === 'pets').length, pets);
  /* another pose's AVIF says nothing about hers */
  a.page.post({ k: 'avif-broken', src: `library/${ID}/${'f'.repeat(32)}.avif` }); await a.settle();
  assert.strictEqual(a.walk(), undefined);
  assert.deepStrictEqual(other(a.exe), [], 'nothing about it kept');
  const b = await run(a.exe);
  assert.ok(b.walk(), 'the next run has her Walk again');
});
