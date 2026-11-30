/* The first-run choice of look, walked over every case: what settings.json is, whether the library has
   anyone, what theme a 1.0.0 window saved, what Windows says, and whether the step is tried again. The
   expected outcome of each row comes from SPEC below, written from the owner's words, not from the
   code: a fresh install gets Mural following Windows; anyone who was here keeps what they had. A
   wrong rule swapped into the hub has to fail the walk. */
import assert from 'node:assert';
import fs from 'node:fs';
import { read } from '@buddies/buddy-file';
import { test } from 'vitest';
import { createHub, startLook } from '../src/hub-core';
import { createLibrary } from '../src/library';
import type { Said } from '../src/manager-api';
import { createManagerClient } from '../src/manager-client';
import { text, type Monitor } from '../src/shell';
import { createFakeExe, type FakeExe } from '../src/shell-fake';
import { createBus } from '../src/wire';
import { write } from '@buddies/buddy-file';
import { small } from './maker-harness';

const SAMPLE = fs.readFileSync(new URL('../../../packages/test-support/fixtures/sample.json', import.meta.url), 'utf8');
const SAMPLE_ID = read(SAMPLE).character!;
const monitor: Monitor = { i: 0, name: 'A', primary: true, scale: 1, x: 0, y: 0, w: 1920, h: 1040, full: { x: 0, y: 0, w: 1920, h: 1080 } };

type Theme = 'dark' | 'light';
/* What happens around the choice:
   none: nothing.
   before: reading the folder fails once, so the choice waits for the retry.
   after: the library's listing fails once, after the choice and any seeding.
   import: reading the folder fails once, and a .buddy file is opened before the retry.
   write: the first settings write that carries a look fails, then the person turns Walk on windows
     off (and calls her, if she's there) before the retry.
   pending: a buddy half-moved by a crash can't be moved back this once, so the look isn't known yet
     when the person turns Walk on windows off; then the retry. */
type Event = 'none' | 'before' | 'after' | 'import' | 'write' | 'pending';
interface Case { file: 'none' | 'look' | 'plain' | 'damaged' | 'cased'; library: boolean; page: Theme | null; windows: Theme; event: Event }
/* What's on disk for each kind of file: its name, its text, and what in it is the person's */
const SAVED_LOOK = { palette: 'warm', mode: 'light' };
const FILES = {
  none: null,
  look: { name: 'settings.json', body: { out: [], names: false, look: SAVED_LOOK } },
  plain: { name: 'settings.json', body: { out: [], names: false, talk: false, quiet: [SAMPLE_ID] } },
  damaged: { name: 'settings.json', body: { out: 5, names: false, quiet: [SAMPLE_ID] } },
  cased: { name: 'Settings.json', body: { out: [], talk: false } }
} as const;
const OPENED = write(small('cnew', 'New'));
const GHOST = 'cghost';

/* The spec, one line per rule. */
const SPEC = {
  /* a file with a look in it: that look, and the file isn't told another */
  kept: (c: Case) => c.file === 'look',
  /* someone was in the library before this run: a buddy, or one half-moved by a crash */
  someone: (c: Case) => c.library || c.event === 'pending',
  /* settings.json is read by its exact name, as 1.0.0 did: Settings.json isn't seen, and on Windows
     the first save replaces it, as 1.0.0's would */
  unseen: (c: Case) => c.file === 'none' || c.file === 'cased',
  /* fresh: nothing says anyone was here; what this run itself adds doesn't count */
  fresh(c: Case) { return this.unseen(c) && !this.someone(c) && c.page === null; },
  outcome(c: Case) {
    if (this.kept(c)) return { look: SAVED_LOOK, decisions: 0 };
    if (this.fresh(c)) return { look: { palette: 'warm', mode: 'system' }, decisions: 1 };
    return { look: { palette: 'classic', mode: c.page ?? 'dark' }, decisions: 1 };
  },
  /* what the window shows: System is Windows */
  drawn: (mode: string, c: Case) => mode === 'system' ? c.windows : mode
};

const cases: Case[] = [];
for (const file of ['none', 'look', 'plain', 'damaged', 'cased'] as const)
  for (const library of [false, true])
    for (const page of [null, 'dark', 'light'] as const)
      for (const windows of ['dark', 'light'] as const)
        for (const event of ['none', 'before', 'after', 'import', 'write', 'pending'] as const) cases.push({ file, library, page, windows, event });

async function runCase(c: Case, rule = startLook) {
  const exe: FakeExe = createFakeExe({ monitors: [monitor], args: ['--no-manager'] });
  const f = FILES[c.file];
  if (f) await exe.shell.dataWrite(f.name, JSON.stringify(f.body));
  if (c.library) await createLibrary(exe.shell, () => {}).add(SAMPLE);
  if (c.event === 'pending') { await createLibrary(exe.shell, () => {}).add(write(small(GHOST, 'Ghost'))); await exe.shell.dataMove(`library/${GHOST}`, `library/.outgoing/${GHOST}`); }
  /* each write of settings.json that worked, as text, in order */
  const written: string[] = [], put = exe.shell.dataWrite.bind(exe.shell);
  exe.shell.dataWrite = async (path, bytes) => { await put(path, bytes); if (path.toLowerCase() === 'settings.json') written.push(typeof bytes === 'string' ? bytes : text(bytes)); };
  let failsLeft = c.event === 'none' ? 0 : 1;
  const once = () => failsLeft > 0 && failsLeft-- > 0;
  if (c.event === 'before' || c.event === 'import') exe.failUntil('data_list', 'busy', (a: { dir: string }) => a.dir === '' && once());
  if (c.event === 'after') exe.failUntil('data_list', 'busy', (a: { dir: string }) => a.dir === 'library' && once());
  if (c.event === 'write') exe.failUntil('data_write', 'busy', (bytes: Uint8Array) => text(bytes).includes('"look"') && once());
  if (c.event === 'pending') exe.failUntil('data_move', 'busy', () => once());
  const bus = createBus<Said>(), timers: (() => void)[] = [];
  const hub = createHub({ shell: exe.shell, send: () => {}, seed: async () => SAMPLE, after: (_, go) => { timers.push(go); }, wire: bus.wire(), pageTheme: () => c.page, firstLook: rule });
  await hub.start();
  const done = async () => { for (let i = 0; i < 6; i++) { await new Promise(r => setTimeout(r)); await hub.settled; } };
  await done();
  const client = createManagerClient({ wire: bus.wire(), session: 'w', after: () => () => {}, shimeji: async () => null, closeWindow: async () => {} });
  await done();
  let walkOff = false, called = false;
  if (c.event === 'import') { exe.emit('open-file', { name: 'new.buddy', content: OPENED }); await done(); }
  if (c.event === 'write' || c.event === 'pending') {
    walkOff = (await client.setWalk(false)).ok;
    if (c.library && walkOff) called = (await client.call(SAMPLE_ID)).ok;
    await done();
  }
  for (let i = 0; i < 4 && timers.length; i++) { timers.shift()!(); await done(); }
  await done();
  const name = 'settings.json';
  return { exe, look: client.state!.look, written, walkOff, called, file: exe.files.has(name) ? JSON.parse(text(exe.files.get(name)!)) as Record<string, unknown> : null, names: [...exe.files.keys()] };
}

/* Every rule for one case; the first that breaks, or null. */
async function check(c: Case, rule = startLook): Promise<string | null> {
  const r = await runCase(c, rule), want = SPEC.outcome(c), row = JSON.stringify(c);
  const fail = (why: string) => `${row}: ${why}`;
  if (JSON.stringify(r.look) !== JSON.stringify(want.look)) return fail(`look ${JSON.stringify(r.look)}, wanted ${JSON.stringify(want.look)}`);
  if (JSON.stringify(r.file?.look) !== JSON.stringify(want.look)) return fail(`the file says ${JSON.stringify(r.file?.look)}`);
  /* decided once: the look in the file changes at most once, and never for a file that had one */
  let was = JSON.stringify(SPEC.unseen(c) ? undefined : (FILES[c.file]?.body as { look?: unknown } | undefined)?.look), decisions = 0;
  for (const w of r.written) { const now = JSON.stringify((JSON.parse(w) as { look?: unknown }).look); if (now !== was) { decisions++; was = now; } }
  if (decisions !== want.decisions) return fail(`the look written ${decisions} times, wanted ${want.decisions}`);
  if (r.look!.palette === 'warm' && !SPEC.kept(c) && !SPEC.fresh(c)) return fail('Mural where something says the install is old');
  if (SPEC.fresh(c) && SPEC.drawn(r.look!.mode, c) !== c.windows) return fail('a fresh install doesn\'t follow Windows');
  if (!SPEC.fresh(c) && !SPEC.kept(c) && SPEC.drawn(r.look!.mode, c) !== (c.page ?? 'dark')) return fail('an old install doesn\'t look as it did');
  /* nothing of the person's is lost */
  const f = SPEC.unseen(c) ? null : FILES[c.file];
  if (f) {
    const body = f.body as Record<string, unknown>;
    for (const k of ['names', 'talk', 'quiet'] as const) if (k in body && JSON.stringify(r.file![k]) !== JSON.stringify(body[k])) return fail(`${k} lost: ${JSON.stringify(r.file)}`);
    if (c.file === 'damaged' && text(r.exe.files.get('settings.damaged.json') ?? new Uint8Array()) !== JSON.stringify(body)) return fail('the damaged file wasn\'t kept aside');
    if (Array.isArray(body.out) && !r.called && JSON.stringify(r.file!.out) !== JSON.stringify(body.out)) return fail(`who's out changed: ${JSON.stringify(r.file)}`);
  }
  if (r.walkOff && r.file!.walk !== false) return fail(`Walk on windows off was lost: ${JSON.stringify(r.file)}`);
  if (r.called && !(r.file!.out as string[] | undefined)?.includes(SAMPLE_ID)) return fail(`calling her was lost: ${JSON.stringify(r.file)}`);
  if (c.library && !r.names.includes(`library/${SAMPLE_ID}/buddy.json`)) return fail('her buddy is gone');
  if (c.event === 'import' && !r.names.includes('library/cnew/buddy.json')) return fail('the opened buddy is gone');
  return null;
}

test(`the first-run choice holds in all ${cases.length} cases`, async () => {
  const bad: string[] = [];
  for (const c of cases) { const b = await check(c); if (b) bad.push(b); }
  assert.deepStrictEqual(bad, []);
}, 300000);

test('the walk catches a wrong rule: one that ignores the library, or the page theme, or keeps old installs following Windows', async () => {
  const wrong: [string, typeof startLook][] = [
    ['ignores the library', (r, _existing, page) => startLook(r, false, page)],
    ['ignores the page theme', (r, existing) => startLook(r, existing, null)],
    ['old installs follow Windows', (r, existing, page) => { const l = startLook(r, existing, page); return l.palette === 'classic' && page === null ? { ...l, mode: 'system' } : l; }]
  ];
  for (const [what, rule] of wrong) {
    let caught = 0;
    for (const c of cases) if (await check(c, rule)) caught++;
    assert.ok(caught > 0, `a rule that ${what} passed every case`);
  }
}, 600000);
