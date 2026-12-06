/* The look: which palette, and System, dark or light. The hub decides it once, on the first run of a
   version with palettes, writes it into settings.json at once, and tells every window. The real hub
   and client on the fake exe. */
import assert from 'node:assert';
import fs from 'node:fs';
import { read } from '@buddies/buddy-file';
import { test } from 'vitest';
import { createHub, readSettings, startLook, type HubIO } from '../src/hub-core';
import { createLibrary } from '../src/library';
import type { Said } from '../src/manager-api';
import { createManagerClient } from '../src/manager-client';
import { text, type Monitor } from '../src/shell';
import { createFakeExe, type FakeExe } from '../src/shell-fake';
import { createBus } from '../src/wire';
import { write } from '@buddies/buddy-file';
import { createDisk, hubOn, makerOn, small } from './maker-harness';

const SAMPLE = fs.readFileSync(new URL('../../../packages/test-support/fixtures/sample.json', import.meta.url), 'utf8');
const SAMPLE_ID = read(SAMPLE).character!;
const MANIFEST = `library/${SAMPLE_ID}/buddy.json`;
const monitor: Monitor = { i: 0, name: 'A', primary: true, scale: 1, x: 0, y: 0, w: 1920, h: 1040, full: { x: 0, y: 0, w: 1920, h: 1080 } };
const MURAL = { palette: 'warm', mode: 'system' }, CLASSIC = { palette: 'classic', mode: 'dark' };

/* A hub run on this exe's files; run twice on one exe for a restart. */
async function run(exe: FakeExe, more: Partial<HubIO> = {}) {
  const bus = createBus<Said>(), menu = createBus<Said>(), heard: Said[] = [], timers: (() => void)[] = [];
  const overlay = menu.wire();
  overlay.listen(m => heard.push(m));
  const hub = createHub({ shell: exe.shell, send: () => {}, seed: async () => SAMPLE, after: (_, f) => { timers.push(f); }, wire: bus.wire(), menuWire: menu.wire(), ...more });
  await hub.start();
  const done = async () => { for (let i = 0; i < 5; i++) { await new Promise(r => setTimeout(r)); await hub.settled; } };
  await done();
  const client = createManagerClient({ wire: bus.wire(), session: 'w', after: () => () => {}, shimeji: async () => null, closeWindow: async () => {} });
  await done();
  const file = (name = 'settings.json') => exe.files.has(name) ? JSON.parse(text(exe.files.get(name)!)) as Record<string, unknown> : null;
  const retry = async () => { const f = timers.shift(); assert.ok(f, 'a retry is waiting'); f(); await done(); };
  return { client, done, settings: () => file(), file, heard, overlay, retry, state: () => client.state! };
}
const fresh = () => createFakeExe({ monitors: [monitor], args: ['--no-manager'] });
const stored = async (body: string, name = 'settings.json') => { const e = fresh(); await e.shell.dataWrite(name, body); return e; };
/* What 1.0.0 leaves when it only ever ran: its first buddy in the library, and no settings.json. */
const upgraded = async () => { const e = fresh(); await createLibrary(e.shell, () => {}).add(SAMPLE); return e; };
const writes = (exe: FakeExe) => exe.calls.filter(c => c.cmd === 'data_write' && c.path?.toLowerCase() === 'settings.json').length;

test('startLook: fresh is Mural following Windows; a buddy or a saved page theme means Classic, in that mode, else dark; a file\'s look stands', () => {
  assert.deepStrictEqual(startLook('none', false, null), MURAL);
  assert.deepStrictEqual(startLook('none', true, null), CLASSIC);
  assert.deepStrictEqual(startLook('none', false, 'light'), { palette: 'classic', mode: 'light' });
  assert.deepStrictEqual(startLook('none', true, 'dark'), { palette: 'classic', mode: 'dark' });
  assert.deepStrictEqual(startLook('old', false, 'light'), { palette: 'classic', mode: 'light' });
  assert.deepStrictEqual(startLook('old', false, null), CLASSIC);
  assert.deepStrictEqual(startLook({ palette: 'warm', mode: 'light' }, true, 'dark'), { palette: 'warm', mode: 'light' });
});

test('an empty data folder is a fresh install: Mural following Windows, saved by the first ordinary save, and its own first buddy doesn\'t count', async () => {
  const exe = fresh(), s = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(s.state().look, MURAL);
  assert.deepStrictEqual(s.settings(), { out: [SAMPLE_ID], look: MURAL });
  const again = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(again.state().look, MURAL);
});

test('1.0.0 that only ever ran, its first buddy and no settings.json: Classic, dark as it was', async () => {
  const exe = await upgraded(), s = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(s.state().look, CLASSIC);
  assert.deepStrictEqual(s.settings(), { out: [SAMPLE_ID], look: CLASSIC });
});

test('1.0.0 with no buddy and no settings.json, but a theme its windows saved: Classic in that mode', async () => {
  const s = await run(fresh(), { pageTheme: () => 'light' });
  assert.deepStrictEqual(s.state().look, { palette: 'classic', mode: 'light' });
  assert.deepStrictEqual(s.settings()!.look, { palette: 'classic', mode: 'light' });
});

test('1.0.0 with its first buddy and Light saved by its windows stays Classic Light, whatever Windows says', async () => {
  const s = await run(await upgraded(), { pageTheme: () => 'light' });
  assert.deepStrictEqual(s.state().look, { palette: 'classic', mode: 'light' });
});

test('the look waits for who\'s out to be restored, and is chosen once: a retry with a buddy seeded by then keeps it', async () => {
  const exe = fresh();
  let failing = true;
  exe.failUntil('data_list', 'busy', (a: { dir: string }) => failing && a.dir === 'library');
  const s = await run(exe, { pageTheme: () => null });
  assert.ok(exe.files.has(MANIFEST), 'seeded, and the step failed after');
  assert.strictEqual(s.state().look, null, 'not restored yet');
  failing = false;
  await s.retry();
  assert.deepStrictEqual(s.state().look, MURAL);
  assert.deepStrictEqual(s.settings(), { out: [SAMPLE_ID], look: MURAL });
});

test('an install from before palettes keeps Classic, light as its windows were, and the rest of its file', async () => {
  const s = await run(await stored(JSON.stringify({ out: [], names: false, talk: false, quiet: [SAMPLE_ID] })), { pageTheme: () => 'light' });
  assert.deepStrictEqual(s.state().look, { palette: 'classic', mode: 'light' });
  assert.deepStrictEqual(s.settings(), { out: [], names: false, talk: false, quiet: [SAMPLE_ID], look: { palette: 'classic', mode: 'light' } });
});

test('one whose windows never saved a theme keeps Classic, dark as it was', async () => {
  const s = await run(await stored(JSON.stringify({ out: [] })), { pageTheme: () => null });
  assert.deepStrictEqual(s.settings()!.look, CLASSIC);
});

test('a roster this run\'s shelf pruned isn\'t saved for the choice: it waits, and is the same next time', async () => {
  const exe = await stored(JSON.stringify({ out: [SAMPLE_ID] }));
  await createLibrary(exe.shell, () => {}).add(SAMPLE);
  let failing = true;
  exe.failUntil('data_read', 'busy', (a: { path: string }) => failing && a.path === MANIFEST);
  const s = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(s.state().look, CLASSIC, 'chosen for this run');
  assert.deepStrictEqual(s.settings(), { out: [SAMPLE_ID] }, 'and nothing saved over who\'s out');
  failing = false;
  const again = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(again.state().look, CLASSIC);
  assert.deepStrictEqual(again.state().buddies.find(b => b.id === SAMPLE_ID)?.status, 'out', 'she comes back out');
  assert.deepStrictEqual(again.settings(), { out: [SAMPLE_ID], look: CLASSIC });
});

test('1.0.0 with its first buddy, no settings.json, and her read failing once at the upgrade: nothing saved, and she comes out next time', async () => {
  const exe = await upgraded();
  let failing = true;
  exe.failUntil('data_read', 'busy', (a: { path: string }) => failing && a.path === MANIFEST);
  const s = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(s.state().look, CLASSIC, 'chosen for this run');
  assert.strictEqual(s.settings(), null, 'no settings.json written with nobody out');
  failing = false;
  const again = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(again.state().buddies.find(b => b.id === SAMPLE_ID)?.status, 'out', 'as 1.0.0 would, she comes out');
  assert.deepStrictEqual(again.settings(), { out: [SAMPLE_ID], look: CLASSIC });
});

test('a damaged file is copied aside once, what still reads in it is kept, and it seeds nothing', async () => {
  const body = JSON.stringify({ out: 5, names: false, talk: false, quiet: [SAMPLE_ID] });
  const exe = await stored(body), s = await run(exe, { pageTheme: () => 'dark' });
  assert.strictEqual(text(exe.files.get('settings.damaged.json')!), body);
  assert.deepStrictEqual([s.state().names, s.state().talk], [false, false]);
  assert.deepStrictEqual(s.state().look, { palette: 'classic', mode: 'dark' });
  assert.deepStrictEqual(s.settings(), { out: [], noSeed: true, names: false, talk: false, quiet: [SAMPLE_ID], look: { palette: 'classic', mode: 'dark' } });
  assert.deepStrictEqual(s.state().buddies, [], 'as 1.0.0: a damaged file seeds nothing');
  await exe.shell.dataWrite('settings.json', '{ not json');
  await run(exe, { pageTheme: () => null });
  assert.strictEqual(text(exe.files.get('settings.damaged.json')!), body, 'one copy: never written over');
});

test('a damaged file that can\'t be copied aside is only noted', async () => {
  const exe = await stored('{ not json');
  exe.failUntil('data_write', 'full', (bytes: Uint8Array) => text(bytes) === '{ not json');
  const s = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(s.state().look, CLASSIC);
  assert.ok(!exe.files.has('settings.damaged.json'));
  assert.ok(exe.logs.some(l => l.includes("couldn't keep the damaged file aside")), exe.logs.join('\n'));
});

test('settings.json is read by its name, as 1.0.0 did', async () => {
  const exe = await stored(JSON.stringify({ out: [], talk: false }), 'Settings.json');
  await exe.shell.dataWrite('settings.json', JSON.stringify({ out: [], names: false, look: { palette: 'warm', mode: 'light' } }));
  const s = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(s.state().look, { palette: 'warm', mode: 'light' });
  assert.deepStrictEqual([s.state().names, s.state().talk], [false, true]);
});

test('a theme a page saved, any value, says someone was here: Classic, in it if it\'s a mode', async () => {
  for (const [saved, mode] of [['system', 'system'], ['light', 'light'], ['purple', 'dark']] as const) {
    const s = await run(fresh(), { pageTheme: () => saved });
    assert.deepStrictEqual(s.state().look, { palette: 'classic', mode }, saved);
  }
});

test('a look the file has is the look as soon as who\'s out is restored, and a change then keeps it', async () => {
  const exe = await stored(JSON.stringify({ out: [], look: { palette: 'warm', mode: 'system' } }));
  await exe.shell.dataWrite('library/.outgoing/cghost/buddy.json', 'x');
  let stuck = true;
  exe.failUntil('data_move', 'busy', () => stuck);
  const s = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(s.state().look, { palette: 'warm', mode: 'system' }, 'restored though the recovery waits');
  assert.ok((await s.client.setWalk(false)).ok);
  /* Local API round 3, rule 2: written once start-up is complete, not before */
  assert.deepStrictEqual(s.settings(), { out: [], look: { palette: 'warm', mode: 'system' } });
  stuck = false;
  await s.retry();
  assert.deepStrictEqual(s.settings(), { out: [], walk: false, look: { palette: 'warm', mode: 'system' } });
  assert.deepStrictEqual(s.state().look, { palette: 'warm', mode: 'system' });
});

/* The three ways the read-before-write of deecd3b failed, and 1.0.0's save path */

test('deleting the last buddy needs no read of settings.json: a read that would fail doesn\'t refuse it', async () => {
  const exe = await upgraded(), s = await run(exe, { pageTheme: () => null });
  const reading = exe.failUntil('data_read', 'busy', (a: { path: string }) => a.path === 'settings.json');
  const a = await s.client.deleteBuddy(SAMPLE_ID, s.state().buddies.find(b => b.id === SAMPLE_ID)!.rev);
  reading();
  assert.ok(a.ok, JSON.stringify(a));
  assert.deepStrictEqual(s.state().buddies, []);
  assert.strictEqual(s.settings()!.noSeed, true);
});

test('a change that says ok is on disk: a read of settings.json that would fail can\'t hold it back', async () => {
  const exe = await stored(JSON.stringify({ out: [] })), s = await run(exe, { pageTheme: () => null });
  const reading = exe.failUntil('data_read', 'busy', (a: { path: string }) => a.path === 'settings.json');
  assert.ok((await s.client.setNames(false)).ok);
  reading();
  assert.strictEqual(s.settings()!.names, false, 'there before any retry');
});

test('a .buddy file opened at start while the library can\'t be listed once still comes out', async () => {
  const exe = await stored(JSON.stringify({ out: [] }));
  await createLibrary(exe.shell, () => {}).add(SAMPLE);
  let left = 1;
  exe.failUntil('data_list', 'busy', (a: { dir: string }) => a.dir === 'library' && left-- > 0);
  const bus = createBus<Said>(), timers: (() => void)[] = [];
  const hub = createHub({ shell: exe.shell, send: () => {}, seed: async () => SAMPLE, after: (_, go) => { timers.push(go); }, wire: bus.wire(), pageTheme: () => null });
  await hub.start();
  const done = async () => { for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r)); await hub.settled; } };
  await done();
  exe.emit('open-file', { name: 'new.buddy', content: write(small('cnew', 'New')) });
  await done();
  for (let i = 0; i < 4 && timers.length; i++) { timers.shift()!(); await done(); }
  assert.ok(exe.files.has('library/cnew/buddy.json'));
  assert.ok((JSON.parse(text(exe.files.get('settings.json')!)) as { out: string[] }).out.includes('cnew'), text(exe.files.get('settings.json')!));
});

test('an ordinary save is 1.0.0\'s: one write of settings.json, nothing read or listed first, the same text plus the look', async () => {
  const exe = await stored(JSON.stringify({ out: [], look: CLASSIC })), s = await run(exe, { pageTheme: () => null });
  const from = exe.calls.length;
  assert.ok((await s.client.setWalk(false)).ok);
  await s.done();
  const io = exe.calls.slice(from).filter(c => c.cmd.startsWith('data_'));
  assert.deepStrictEqual(io.map(c => [c.cmd, c.path]), [['data_write', 'settings.json']]);
  assert.strictEqual(text(exe.files.get('settings.json')!), '{"out":[],"walk":false,"look":{"palette":"classic","mode":"dark"}}');
});

test('an empty settings.json, as a cut-off write can leave, is damaged: kept aside, Classic', async () => {
  const exe = await stored(''), s = await run(exe, { pageTheme: () => null });
  assert.strictEqual(text(exe.files.get('settings.damaged.json')!), '');
  assert.deepStrictEqual(s.state().look, CLASSIC);
});

test('readSettings keeps each field that reads, drops one that doesn\'t, and says damaged when the file or who\'s out makes no sense', () => {
  assert.deepStrictEqual(readSettings(JSON.stringify({ out: ['a'], walk: 'no', names: false, noSeed: false })), { s: { out: ['a'], noSeed: false, names: false, exclude: [], api: false, apiApps: [], apiBound: [], quiet: [] }, damaged: false });
  assert.deepStrictEqual(readSettings(JSON.stringify({ out: 5, talk: false })).damaged, true);
  for (const body of ['[]', 'null', '', '{']) assert.deepStrictEqual(readSettings(body), { s: {}, damaged: true }, body);
});

test('a look that makes no sense counts as none: Classic', async () => {
  const s = await run(await stored(JSON.stringify({ out: [], look: { palette: 'purple', mode: 'dark' } })), { pageTheme: () => null });
  assert.deepStrictEqual(s.settings()!.look, CLASSIC);
});

test('once saved it never changes on its own, and the file isn\'t written at all', async () => {
  const exe = await stored(JSON.stringify({ out: [SAMPLE_ID], look: { palette: 'classic', mode: 'light' } }));
  await createLibrary(exe.shell, () => {}).add(SAMPLE);
  const s = await run(exe, { pageTheme: () => 'dark' });
  assert.deepStrictEqual(s.state().look, { palette: 'classic', mode: 'light' });
  assert.strictEqual(writes(exe), 1, 'only the write that set the test up');
});

test('a pick is saved and kept over a restart, and the first choice isn\'t made again', async () => {
  const exe = fresh();
  const first = await run(exe, { pageTheme: () => null });
  assert.ok((await first.client.setLook({ palette: 'classic', mode: 'light' })).ok);
  assert.deepStrictEqual(first.state().look, { palette: 'classic', mode: 'light' });
  assert.deepStrictEqual(first.settings()!.look, { palette: 'classic', mode: 'light' });
  const again = await run(exe, { pageTheme: () => null });
  assert.deepStrictEqual(again.state().look, { palette: 'classic', mode: 'light' });
});

test('a pick sends what it changed: a Theme pick and a Mode pick from two windows both stand', async () => {
  const s = await run(fresh(), { pageTheme: () => null });
  const [a, b] = await Promise.all([s.client.setLook({ palette: 'classic' }), s.client.setLook({ mode: 'light' })]);
  assert.ok(a.ok && b.ok);
  assert.deepStrictEqual(s.state().look, { palette: 'classic', mode: 'light' });
  assert.deepStrictEqual(s.settings()!.look, { palette: 'classic', mode: 'light' });
});

test('a pick that makes no sense is ignored, whole', async () => {
  const s = await run(fresh(), { pageTheme: () => null });
  assert.ok((await s.client.setLook({ palette: 'purple', mode: 'dark' } as never)).ok);
  assert.ok((await s.client.setLook({} as never)).ok);
  assert.deepStrictEqual(s.settings()!.look, MURAL);
});

test('the overlays and the menu page hear it at start, when they ask, and when it changes', async () => {
  const s = await run(fresh(), { pageTheme: () => null });
  const looks = () => s.heard.flatMap(m => m.k === 'look' ? [m.look] : []);
  assert.deepStrictEqual(looks(), [MURAL]);
  s.overlay.post({ k: 'look-ask' });
  await s.done();
  assert.deepStrictEqual(looks().length, 2);
  await s.client.setLook({ mode: 'light' });
  assert.deepStrictEqual(looks().at(-1), { palette: 'warm', mode: 'light' });
  await s.client.setLook({ mode: 'light' });
  assert.strictEqual(looks().length, 3, 'the same look again says nothing');
});

test('a window that asks before the hub knows its look hears it once it does', async () => {
  const exe = await stored(JSON.stringify({ out: [] }));
  let stuck = true;
  exe.failUntil('data_list', 'busy', () => stuck);
  const s = await run(exe, { pageTheme: () => null });
  s.overlay.post({ k: 'look-ask' });
  await s.done();
  assert.deepStrictEqual(s.heard.filter(m => m.k === 'look'), []);
  stuck = false;
  await s.retry();
  assert.deepStrictEqual(s.heard.flatMap(m => m.k === 'look' ? [m.look] : []), [CLASSIC]);
});

test("before who's out is restored, a pick is refused and nothing is saved over the list", async () => {
  const exe = await stored(JSON.stringify({ out: [SAMPLE_ID] }));
  let stuck = true;
  exe.failUntil('data_list', 'busy', () => stuck);
  const s = await run(exe, { pageTheme: () => null });
  assert.strictEqual((await s.client.setLook({ palette: 'warm' })).ok, false);
  assert.deepStrictEqual(s.settings(), { out: [SAMPLE_ID] });
  stuck = false;
  await s.retry();
  assert.deepStrictEqual(s.settings()!.look, CLASSIC);
});

test('the Maker window asks for it, hears every change, and its picks reach the hub as what changed', async () => {
  const exe = createDisk(), r = await hubOn(exe), page = await makerOn(r);
  const look = page.host.look!;
  assert.deepStrictEqual(look.get(), MURAL);
  const heard: unknown[] = [];
  look.on(l => heard.push(l));
  const m = await r.manager();
  await m.client.setLook({ palette: 'classic' });
  await r.done();
  assert.deepStrictEqual(heard, [{ palette: 'classic', mode: 'system' }]);
  look.set({ mode: 'light' });
  await r.done();
  assert.deepStrictEqual(m.s().look, { palette: 'classic', mode: 'light' });
  assert.deepStrictEqual((JSON.parse(text(exe.files.get('settings.json')!)) as { look: unknown }).look, { palette: 'classic', mode: 'light' });
  assert.deepStrictEqual(heard, [{ palette: 'classic', mode: 'system' }], 'its own pick isn\'t told back to it');
});
