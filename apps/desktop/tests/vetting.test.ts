/* Format 3 poses play once a page has played their bytes, and bytes that never finished decoding are
   turned off until the person asks to try again: two sets, failed and passed, and the markers decoders
   leave (vetting.ts, gate.ts). First the logic alone, then the hub with the fake exe and a fake overlay. */
import assert from 'node:assert';
import fs from 'node:fs';
import { read, unpack, write, type Buddy } from '@buddies/buddy-file';
import { test } from 'vitest';
import type { Message } from '../src/host';
import { createHub, type OverlayBoot } from '../src/hub-core';
import { createManagerClient } from '../src/manager-client';
import type { Said } from '../src/manager-api';
import type { Monitor } from '../src/shell';
import { createFakeExe, type FakeExe } from '../src/shell-fake';
import { REREAD_MS, VETTING_FILE, avifName, createVetting, markerOf } from '../src/vetting';
import { createBus } from '../src/wire';

/* ---- the logic alone, through the hub's driver, with decoders as the gate is ---- */

const A = 'library/c/' + 'a'.repeat(32) + '.avif', B = 'library/c/' + 'b'.repeat(32) + '.avif', NA = avifName(A), NB = avifName(B);
function harness(text: string | null = null, o: { failReads?: number; failWrites?: number; failRemoves?: number; run?: string; markers?: Record<string, string> } = {}) {
  const disk = { text, markers: { ...o.markers } }, asked: { page: number; src: string; run: string; ask: string }[] = [], timers: { ms: number; f: () => void }[] = [], notes: string[] = [], dead: number[] = [];
  let failReads = o.failReads ?? 0, failWrites = o.failWrites ?? 0, failRemoves = o.failRemoves ?? 0, changes = 0;
  const v = createVetting({
    read: async () => { if (failReads-- > 0) throw new Error('disk busy'); return { text: disk.text, markers: Object.entries(disk.markers).map(([file, name]) => ({ file, name })) }; },
    write: async t => { if (failWrites-- > 0) throw new Error('read-only'); disk.text = t; },
    remove: async f => { if (failRemoves-- > 0) throw new Error('in use'); delete disk.markers[f]; },
    /* a decoder: its marker on disk while it decodes */
    ask: (page, src, run, ask) => { disk.markers[markerOf(page)] = avifName(src); asked.push({ page, src, run, ask }); },
    after: (ms, f) => { timers.push({ ms, f }); }, note: l => { notes.push(l); }, changed: () => { changes++; }, dead: n => { dead.push(n); }
  }, o.run ?? 'r1');
  const tick = async () => { for (let i = 0; i < 6; i++) { await v.settled; await new Promise(r => setTimeout(r)); } };
  return { v, disk, asked, timers, notes, dead, tick, get changes() { return changes; } };
}
type H = ReturnType<typeof harness>;
/* the last question answered, the gate's marker gone first, naming the hash of the bytes it read */
const answer = (h: H, ok: boolean, why?: string) => { const a = h.asked.at(-1)!; delete h.disk.markers[markerOf(a.page)]; h.v.heard({ ...a, ok, hash: avifName(a.src), ...(why ? { why } : {}) }); };
const onDisk = (h: H) => JSON.parse(h.disk.text!);
async function begin(h: H, pages = [1]) { h.v.load(); h.v.pages(pages); await h.tick(); }
/* the run ends: whatever was decoding leaves its marker, and a new hub starts on the same disk */
const restart = (h: H, run: string, o: Parameters<typeof harness>[1] = {}) => harness(h.disk.text, { run, markers: h.disk.markers, ...o });

test('a pose plays once a page has played it; the pass is kept, and the next run plays her at once', async () => {
  let h = harness();
  await begin(h);
  h.v.want([A, B, A]); await h.tick();
  assert.deepStrictEqual(h.asked.map(x => x.src), [A]);
  assert.ok(!h.v.allowed(A));
  answer(h, true); await h.tick();
  assert.ok(h.v.allowed(A));
  answer(h, false, 'took more than 2000 ms'); await h.tick();
  assert.ok(!h.v.allowed(B));
  assert.deepStrictEqual(onDisk(h), { failed: [], passed: [NA] }, 'a plain failure is for this run only');
  h = restart(h, 'r2'); await begin(h);
  assert.ok(h.v.allowed(A), 'played before: at once');
  h.v.want([A, B]); await h.tick();
  assert.deepStrictEqual(h.asked.map(x => x.src), [B], 'only B, which didn\'t play, is asked again');
});

test('a read that fails is tried again by itself, and when it comes it tells the world what plays', async () => {
  const h = harness(JSON.stringify({ failed: [], passed: [NA] }), { failReads: 1 });
  h.v.load(); h.v.pages([1]); h.v.want([A]); await h.tick();
  assert.ok(!h.v.allowed(A));
  h.timers.find(t => t.ms === REREAD_MS)!.f(); await h.tick();
  assert.ok(h.v.allowed(A));
  assert.ok(h.changes > 0, 'changed, so the world gets her pose');
});

test('a marker left is turned off: written, then the marker deleted; a stop between does it again, once', async () => {
  let h = harness();
  await begin(h); h.v.want([A]); await h.tick();
  /* the run ends mid-decode; the next start writes the failure but the marker can't be deleted */
  h = restart(h, 'r2', { failRemoves: 1 }); await begin(h);
  assert.deepStrictEqual(onDisk(h), { failed: [NA], passed: [] });
  assert.deepStrictEqual(Object.keys(h.disk.markers), [markerOf(1)], 'the marker is still there');
  /* and again: a set can't count twice, and nothing else changes */
  h = restart(h, 'r3'); await begin(h);
  assert.deepStrictEqual(onDisk(h), { failed: [NA], passed: [] });
  assert.deepStrictEqual(h.disk.markers, {});
  h.v.want([A, B]); await h.tick();
  assert.deepStrictEqual(h.asked.map(x => x.src), [B], 'A never decoded again');
  assert.ok(h.v.turnedOff(A));
});

test('Try again takes them out of failed, and they\'re asked again', async () => {
  const h = harness(JSON.stringify({ failed: [NA], passed: [] }));
  await begin(h); h.v.want([A]); await h.tick();
  assert.strictEqual(h.asked.length, 0);
  h.v.retry([A]); h.v.want([A]); await h.tick(); /* the hub sends her poses again */
  assert.deepStrictEqual(h.asked.map(x => x.src), [A]);
  assert.deepStrictEqual(onDisk(h).failed, []);
});

test('quitting while a question waits for a page, or after the answer, turns nothing off', async () => {
  let h = harness();
  await begin(h, []);
  h.v.want([A]); await h.tick();
  h = restart(h, 'r2'); await begin(h);
  assert.strictEqual(h.disk.text, null);
  h.v.want([A]); await h.tick(); answer(h, true);
  h = restart(h, 'r3'); await begin(h);
  assert.ok(!h.v.turnedOff(A), 'the gate cleared its marker before it answered');
});

test('the start\'s failures that can\'t be written: the markers stay, and nothing is decoded this run', async () => {
  const h = harness(null, { failWrites: 1, markers: { [markerOf(7)]: NA } });
  await begin(h);
  h.v.want([B]); await h.tick();
  assert.strictEqual(h.asked.length, 0);
  assert.deepStrictEqual(h.disk.markers, { [markerOf(7)]: NA });
});

test('an answer counts only for its own run, page, AVIF and question, and for the bytes it names', async () => {
  const h = harness(null, { run: 'r2' });
  await begin(h, [1, 2]);
  h.v.want([A]); await h.tick();
  const a = h.asked[0]!;
  for (const wrong of [{ run: 'r1' }, { page: 2 }, { src: B }, { ask: 'v999' }]) {
    h.v.heard({ ...a, ok: true, hash: NA, ...wrong }); await h.tick();
    assert.ok(!h.v.allowed(A) && !h.v.allowed(B), JSON.stringify(wrong));
  }
  /* bytes that aren't what their name says never play */
  h.v.heard({ ...a, ok: true, hash: NB }); await h.tick();
  assert.ok(!h.v.allowed(A) && !h.v.allowed(B));
});

test('a page the hub closes takes its question and its marker with it, and another page is asked', async () => {
  const h = harness();
  await begin(h, [1, 2]);
  h.v.want([A]); await h.tick();
  h.v.closed(1); await h.tick();
  assert.deepStrictEqual(h.asked.map(x => [x.page, x.src]), [[1, A], [2, A]]);
  assert.ok(!(markerOf(1) in h.disk.markers));
  answer(h, true); await h.tick();
  assert.ok(h.v.allowed(A));
});

test('a page that never answers is taken for dead, also by the hub, and the rest go to another page', async () => {
  const h = harness();
  await begin(h, [1, 2]);
  h.v.want([A, B]); await h.tick();
  h.timers.at(-1)!.f(); await h.tick();
  assert.deepStrictEqual(h.dead, [1], 'the hub forgets it can decode, whatever monitors come');
  assert.deepStrictEqual(h.asked.map(x => [x.page, x.src]), [[1, A], [2, B]]);
  answer(h, true); await h.tick();
  assert.ok(h.v.allowed(B) && !h.v.allowed(A));
});

test('a page that can\'t draw a played pose after all: out for the run, still passed', async () => {
  const h = harness();
  await begin(h); h.v.want([A]); await h.tick(); answer(h, true); await h.tick();
  h.v.broken(A); await h.tick();
  assert.ok(!h.v.allowed(A));
  assert.deepStrictEqual(onDisk(h).passed, [NA]);
});

test('the start\'s sweep drops passes no buddy uses; failures stay, so bytes that crashed stay off if they come back', async () => {
  const h = harness(JSON.stringify({ failed: [NB, 'gone.avif'], passed: [NA, 'old.avif'] }));
  h.v.prune([A]);
  await begin(h);
  assert.deepStrictEqual(onDisk(h), { failed: [NB, 'gone.avif'], passed: [NA] });
});

/* ---- the hub, the fake exe, and a fake overlay ---- */

const RAMP = fs.readFileSync(new URL('../../../packages/test-support/fixtures/ramp.avif', import.meta.url));
const box = { x0: 0, y0: 0, x1: 1, y1: 1 };
const ID = 'c3ramp';
/* her Walk is an AVIF of 8 pictures; Stand is a picture */
const RAMPY: Buddy = read(JSON.stringify({ app: 'desktop-buddies', version: 3, buddy: {
  character: ID, name: 'Ramp', base: { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=', bb: box },
  poses: { stand: { frames: [{ src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=', bb: box }] }, walk: { frames: [{ at: 0, bb: box }, { at: 5, bb: box }], fps: 8, anim: { src: 'data:image/avif;base64,' + RAMP.toString('base64'), n: 8 } } }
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

/* A run of the hub on `disk`'s data folder, in an exe of its own. The overlay answers as `overlay`
   says: played, didn't, or never (its renderer died). */
async function run(disk: FakeExe, overlay: 'plays' | 'fails' | 'dies') {
  const exe = createFakeExe({ monitors: [monitor(0, 0)], args: ['--no-manager'] });
  for (const [path, bytes] of disk.files) await exe.shell.dataWrite(path, bytes);
  const bus = createBus<Said>(), sent: Message[] = [], timers: { ms: number; f: () => void }[] = [], asks: Extract<Said, { k: 'vet-ask' }>[] = [];
  const page = bus.wire();
  const hub = createHub({ shell: exe.shell, send: m => sent.push(m), seed: async () => null, after: (ms, f) => { timers.push({ ms, f }); }, wire: bus.wire() });
  page.listen(m => {
    if (m.k !== 'vet-ask') return;
    asks.push(m);
    /* as overlay.ts does: its marker, the decode, the marker gone, the answer; a dying one leaves it */
    if (overlay === 'dies') void exe.shell.dataWrite(markerOf(m.n), avifName(m.src));
    else page.post({ k: 'vet-said', run: m.run, n: m.n, src: m.src, ask: m.ask, ok: overlay === 'plays', hash: avifName(m.src), ...(overlay === 'fails' ? { why: 'took more than 2000 ms' } : {}) });
  });
  await hub.start();
  const settle = async () => { for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r, 1)); await hub.settled; } };
  await settle();
  const n = (exe.windows.get('overlay0')!.boot as OverlayBoot).n;
  page.post({ k: 'vet-ready', n });
  await settle();
  const walk = () => { const p = [...sent].reverse().find(m => m.k === 'pets' || m.k === 'start') as Extract<Message, { k: 'pets' | 'start' }>; return !!p.pets.find(x => x.id.startsWith(ID))?.poses.walk; };
  const marks = () => exe.files.has(VETTING_FILE) ? JSON.parse(new TextDecoder().decode(exe.files.get(VETTING_FILE))) : null;
  async function manager() {
    const client = createManagerClient({ wire: bus.wire(), session: `m${Math.random()}`, after: () => () => {}, shimeji: async () => null, closeWindow: async () => {} });
    await settle();
    return { client, row: () => client.state!.buddies.find(b => b.id === ID)! };
  }
  return { exe, hub, sent, asks, walk, marks, settle, manager, timeout: async () => { timers.filter(t => t.ms >= 10000).forEach(t => t.f()); await settle(); }, n };
}
const fresh = async () => { const exe = createFakeExe({ monitors: [monitor(0, 0)], args: ['--no-manager'] }); const src = await shelved(exe); return { exe, src }; };

test('the hub keeps her AVIF pose from the world until the first overlay has played it', async () => {
  const { exe, src } = await fresh();
  const r = await run(exe, 'plays');
  assert.deepStrictEqual(r.asks.map(a => [a.src, a.n]), [[src, r.n]]);
  assert.ok(r.walk(), 'Walk reaches the world once played');
  const start = r.sent.find(m => m.k === 'start') as Extract<Message, { k: 'start' }>;
  assert.ok(start.pets[0] && !start.pets[0].poses.walk && start.pets[0].poses.stand, 'at the start she has Stand, and an empty Walk');
  assert.deepStrictEqual(r.marks(), { failed: [], passed: [avifName(src)] });
  /* the next run: she has her Walk at once, and no overlay is asked */
  const again = await run(r.exe, 'plays');
  assert.deepStrictEqual(again.asks, []);
  assert.ok((again.sent.find(m => m.k === 'start') as Extract<Message, { k: 'start' }>).pets[0]!.poses.walk, 'from the start');
});

test('an AVIF that doesn\'t play stays out for the run, and is tried again next run', async () => {
  const { exe } = await fresh();
  const a = await run(exe, 'fails');
  assert.ok(!a.walk());
  assert.ok(a.exe.logs.some(l => /didn't play: took more than 2000 ms/.test(l)), a.exe.logs.join('\n'));
  const b = await run(a.exe, 'plays');
  assert.strictEqual(b.asks.length, 1);
  assert.ok(b.walk());
});

test('a renderer that dies decoding her: turned off at the next start, never decoded again, and Try again brings her back', async () => {
  const { exe, src } = await fresh(), name = avifName(src);
  const markers = (e: FakeExe) => [...e.files.keys()].filter(k => k.startsWith('decoding/'));
  /* run 1: the overlay writes its marker and dies; the hub waits out its answer */
  const one = await run(exe, 'dies');
  assert.strictEqual(markers(one.exe).length, 1, 'the overlay\'s marker is on disk');
  await one.timeout();
  assert.ok(!one.walk());
  /* run 2: the marker turns her Walk off, and nobody is asked */
  const two = await run(one.exe, 'plays');
  assert.strictEqual(two.asks.length, 0);
  assert.ok(!two.walk());
  assert.deepStrictEqual(two.marks(), { failed: [name], passed: [] });
  assert.deepStrictEqual(markers(two.exe), []);
  /* she's still out, with her other poses */
  const p = [...two.sent].reverse().find(m => m.k === 'pets' || m.k === 'start') as Extract<Message, { k: 'pets' }>;
  assert.ok(p.pets.find(x => x.id.startsWith(ID))?.poses.stand);
  /* the Manager says so, and Try again asks an overlay once more */
  const m = await two.manager();
  assert.strictEqual(m.row().off, true);
  assert.ok(m.client.state!.failures.some(f => f.id === `off:${ID}` && f.title === 'Some poses of Ramp are turned off' && f.again === 'Try again'));
  assert.ok((await m.client.retryPoses(ID)).ok);
  await two.settle();
  assert.deepStrictEqual(two.asks.map(a => a.src), [src]);
  assert.ok(two.walk(), 'played this time');
  assert.deepStrictEqual(two.marks(), { failed: [], passed: [name] });
});

test('a format 2 buddy asks nothing and writes no marks', async () => {
  const exe = createFakeExe({ monitors: [monitor(0, 0)], args: ['--no-manager'] });
  const plain = { ...RAMPY, poses: { stand: RAMPY.poses.stand } } as Buddy;
  const u = unpack(plain);
  for (const f of u.images) await exe.shell.dataWrite(`library/${ID}/${f.name}`, f.bytes);
  await exe.shell.dataWrite(`library/${ID}/buddy.json`, u.manifest);
  await exe.shell.dataWrite('settings.json', JSON.stringify({ out: [ID] }));
  const r = await run(exe, 'plays');
  assert.deepStrictEqual(r.asks, []);
  assert.strictEqual(JSON.parse(write(plain)).version, 2);
  assert.ok(!r.exe.files.has(VETTING_FILE));
});
