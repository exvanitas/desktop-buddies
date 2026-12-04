/* The local API, version 2, on the real hub and the fake exe: a request is a second launch with
   `--api`, the reply is a file in its slot, and each app's events are a file of their own. Bindings
   only the person makes, poses, holds under a lease, lines with a bubble id, the person always
   winning, and version 1 carrying on beside it unchanged. */
import assert from 'node:assert';
import { read } from '@buddies/buddy-file';
import { test } from 'vitest';
import { REPLIES, replyPath } from '../src/api-replies';
import { EVENT_KEYS, eventsPath, type EventsFile } from '../src/api2/events';
import { LIMITS, MESSAGES, REPLY_KEYS, type Reply2 } from '../src/api2/schema';
import type { Message } from '../src/host';
import { text } from '../src/shell';
import { SAMPLE, SAMPLE_ID, box, errorOf, lasting, manifest, managerOpens, setup, type Run } from './api-harness';

const OLIVE = SAMPLE_ID;
const frames = (k: string) => ({ frames: [{ src: `${k}.png`, bb: box }] });
/* Olive out, with her own art for waving, thinking and sitting; Pip at home with none. */
const library = async (e: Run['exe']) => {
  await e.shell.dataWrite(`library/${OLIVE}/buddy.json`, JSON.stringify({ app: 'desktop-buddies', version: 2, buddy: { ...read(SAMPLE), base: { src: 'base.png', bb: box }, poses: { wave: frames('w'), think: frames('t'), sit: frames('s') } } }));
  await e.shell.dataWrite('library/pip/buddy.json', manifest('pip', 'Pip'));
  await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE] }));
};

let rid = 0;
/* A hub with the API on and these apps allowed. */
async function on(apps = ['Familiar'], prepare = library) {
  const s = await setup({}, prepare);
  await s.command({ k: 'api', on: true });
  for (const app of apps) {
    await s.launch({ v: 1, id: `allow-${++rid}-xx`, app, do: 'list' });
    await s.command({ k: 'api-answer', app, allow: true });
  }
  return s;
}
const reply = (s: Run, id: string): Reply2 | undefined => { const f = s.exe.files.get(replyPath(id)); const r = f && JSON.parse(text(f)) as Reply2; return r && r.id === id ? r : undefined; };
/* One version 2 request, and its reply. A list waits on the world for where she is: `where` answers
   for it, as the world would, or it waits out its half second. */
async function ask(s: Run, body: object, app = 'Familiar', where?: (ids: string[]) => { id: string; doing: string; monitor: number; x: number; y: number; w: number; h: number }[]) {
  const id = `v2-request-${++rid}`;
  const before = s.sent.length;
  s.exe.emit('second-launch', { args: ['--api', JSON.stringify({ v: 2, id, app, ...body })] });
  await s.done();
  const asked = s.sent.slice(before).find((m): m is Extract<Message, { k: 'where' }> => m.k === 'where');
  if (asked) s.hub.world({ k: 'where', n: asked.n, list: where ? where(asked.ids) : [] });
  for (let i = 0; i < 5 && !reply(s, id); i++) await s.done();
  if (!reply(s, id) && asked) await new Promise(r => setTimeout(r, 600));
  await s.done();
  return reply(s, id);
}
const events = (s: Run, app = 'Familiar') => { const f = s.exe.files.get(eventsPath(app)); return f ? JSON.parse(text(f)) as EventsFile : undefined; };
const said = (s: Run, app = 'Familiar') => (events(s, app)?.events ?? []).map(e => [e.e, e.buddy, e.why ?? e.label ?? e.copy].filter(x => x !== undefined).join(' '));
/* The person binds this buddy for the label, in the Manager. */
async function bind(s: Run, label = 'Antares', buddy = OLIVE, app = 'Familiar') {
  assert.deepStrictEqual((await ask(s, { do: 'bind', label }, app))?.ok, true);
  assert.ok(s.state.api.binds.some(a => a.label === label), 'the question waits in the Manager');
  assert.ok((await s.command({ k: 'api-bind', app, label, buddy })).ok);
}
const holds = (s: Run) => s.sent.filter((m): m is Extract<Message, { k: 'hold' }> => m.k === 'hold');
/* Timers the hub set from here on, to run when the test says time has passed. */
const timersFrom = (s: Run) => { const n = s.timers.length; return async () => { for (const t of s.timers.splice(n)) t.f(); await s.done(); }; };

test('off, waiting and not allowed are version 1\'s, said as version 2', async () => {
  const s = await setup({}, library);
  assert.deepStrictEqual(await ask(s, { do: 'hello' }), { v: 2, id: `v2-request-${rid}`, ok: false, error: 'off', message: MESSAGES.off });
  await s.command({ k: 'api', on: true });
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'waiting');
  assert.deepStrictEqual(s.state.api.asking, ['Familiar']);
  assert.strictEqual(managerOpens(s.exe), 1);
  await s.command({ k: 'api-answer', app: 'Familiar', allow: false });
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'not-allowed');
});

test('hello: the version, phase A, what it may ask for, its bindings, and where its events are', async () => {
  const s = await on();
  const r = await ask(s, { do: 'hello' });
  assert.deepStrictEqual(r, {
    v: 2, id: r!.id, ok: true, api: 2, phase: 'a', can: ['hello', 'list', 'bind', 'unbind', 'pose', 'hold', 'release', 'say', 'clear'],
    bindings: [], events: 'api/events/66616d696c696172.json', poses: r!.ok ? r!.poses : []
  });
  await s.command({ k: 'api-scope', app: 'Familiar', scope: 'talk', on: false });
  await s.command({ k: 'api-scope', app: 'Familiar', scope: 'bind', on: false });
  const r2 = await ask(s, { do: 'hello' });
  assert.deepStrictEqual(r2!.ok && r2!.can, ['hello', 'list', 'unbind', 'pose', 'hold', 'release'], 'what the person turned off is gone from it');
});

test('bind: the person picks in the Manager, the app hears, it lasts, and hello and list say so', async () => {
  const s = await on();
  const raised = () => s.exe.calls.filter(c => (c.cmd === 'window_open' || c.cmd === 'window_focus') && JSON.stringify(c.args).includes('manager')).length;
  const before = raised();
  const r = await ask(s, { do: 'bind', label: 'Antares', buddy: OLIVE });
  assert.deepStrictEqual(r && r.ok && r.asked, true);
  assert.deepStrictEqual(s.state.api.binds, [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }]);
  assert.strictEqual(raised(), before + 1, 'the Manager comes forward to ask');
  assert.strictEqual((await ask(s, { do: 'bind', label: 'antares' }))!.ok, true, 'asking again is the same question');
  assert.strictEqual(s.state.api.binds.length, 1);
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' }) as never), 'not-bound', 'nothing yet');
  await s.command({ k: 'api-bind', app: 'Familiar', label: 'Antares', buddy: OLIVE });
  assert.deepStrictEqual(s.state.api.binds, []);
  assert.deepStrictEqual(s.state.api.bindings, [{ app: 'Familiar', label: 'Antares', buddy: OLIVE, badge: true }]);
  assert.deepStrictEqual(said(s), ['bound ' + OLIVE + ' Antares']);
  assert.deepStrictEqual(JSON.parse(text(s.exe.files.get('settings.json')!)).apiBound, [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }]);
  /* asking for the label it has is answered with her */
  assert.deepStrictEqual((await ask(s, { do: 'bind', label: 'Antares' }) as Extract<Reply2, { ok: true }>).bound, { buddy: OLIVE, label: 'Antares' });
  const h = await ask(s, { do: 'hello' });
  assert.deepStrictEqual(h!.ok && h!.bindings, [{ buddy: OLIVE, label: 'Antares' }]);
  /* list: her own art's poses, and where each copy is */
  const l = await ask(s, { do: 'list' }, 'Familiar', ids => ids.map(id => ({ id, doing: 'idle', monitor: 0, x: 10, y: 20, w: 120, h: 120 })));
  assert.ok(l && l.ok);
  assert.deepStrictEqual(l.buddies, [
    { id: OLIVE, name: 'Olive', out: true, copies: 1, can: ['wave'], bound: true, label: 'Antares', poses: ['wave', 'sit', 'think'], where: [{ copy: 0, doing: 'idle', monitor: 0, x: 10, y: 20, w: 120, h: 120 }] },
    { id: 'pip', name: 'Pip', out: false, copies: 0, can: ['wave'] }
  ]);
  /* another app sees her as anyone's: no label, no poses, no where */
  await s.launch({ v: 1, id: 'allow-other-xx', app: 'Other', do: 'list' });
  await s.command({ k: 'api-answer', app: 'Other', allow: true });
  const o = await ask(s, { do: 'list' }, 'Other');
  assert.deepStrictEqual(o && o.ok && o.buddies![0], { id: OLIVE, name: 'Olive', out: true, copies: 1, can: ['wave'] });
});

test('bindings last across a restart, and a second app gets bound-elsewhere, never which app', async () => {
  const s = await on(['Familiar', 'Other']);
  await bind(s);
  for (const body of [{ do: 'pose', buddy: OLIVE, pose: 'think' }, { do: 'hold', buddy: OLIVE, pose: 'think' }, { do: 'release', buddy: OLIVE }]) {
    const r = await ask(s, body, 'Other');
    assert.strictEqual(errorOf(r as never), 'bound-elsewhere', JSON.stringify(body));
    assert.ok(!JSON.stringify(r).includes('Familiar'));
  }
  assert.strictEqual(errorOf(await ask(s, { do: 'unbind', buddy: OLIVE }, 'Other') as never), 'not-bound');
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'wave' }, 'Other') as never), 'ok', 'a wave is anyone\'s, as in version 1');
  assert.strictEqual(errorOf(await ask(s, { do: 'say', buddy: OLIVE, text: 'Hi' }, 'Other') as never), 'ok', 'and so is a line');
  const settings = text(s.exe.files.get('settings.json')!);
  /* a new run, from what was saved */
  const t = await setup({}, async e => { await library(e); await e.shell.dataWrite('settings.json', settings); });
  assert.deepStrictEqual(t.state.api.bindings, [{ app: 'Familiar', label: 'Antares', buddy: OLIVE, badge: true }]);
  assert.strictEqual(errorOf(await ask(t, { do: 'hold', buddy: OLIVE, pose: 'think' }) as never), 'ok');
  assert.deepStrictEqual(said(t).slice(0, 1), ['app-started'], 'and it heard the app start again');
});

test('the person moves her to another app: the first loses her and is told', async () => {
  const s = await on(['Familiar', 'Other']);
  await bind(s);
  assert.strictEqual(errorOf(await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' }) as never), 'ok');
  await bind(s, 'Helper', OLIVE, 'Other');
  assert.deepStrictEqual(s.state.api.bindings.map(b => b.app), ['Other']);
  assert.deepStrictEqual(said(s), [`bound ${OLIVE} Antares`, `hold-ended ${OLIVE} person`, `unbound ${OLIVE} Antares`]);
  assert.deepStrictEqual(said(s, 'Other'), [`bound ${OLIVE} Helper`]);
  assert.strictEqual(errorOf(await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' }) as never), 'bound-elsewhere');
});

test('Not now, and an app past its twelve', async () => {
  const s = await on();
  await ask(s, { do: 'bind', label: 'Antares' });
  await s.command({ k: 'api-bind', app: 'Familiar', label: 'Antares', buddy: null });
  assert.deepStrictEqual(s.state.api.bindings, []);
  assert.deepStrictEqual(said(s), ['bind-declined Antares']);
  assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'Antares' }) as never), 'declined', 'not asked again this run');
  assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'A', buddy: 'nobody' }) as never), 'no-buddy');
  s.clock.t += 600_000;
  /* three at most wait */
  for (const l of ['A', 'B', 'C']) assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: l }) as never), 'ok');
  assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'D' }) as never), 'busy');
  /* asking again doesn't bring the Manager forward again, and new questions do only so often */
  const raised = () => s.exe.calls.filter(c => (c.cmd === 'window_open' || c.cmd === 'window_focus') && JSON.stringify(c.args).includes('manager')).length;
  const before = raised();
  for (let i = 0; i < 5; i++) assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'A' }) as never), 'ok');
  assert.strictEqual(raised(), before);
  await s.command({ k: 'api-bind', app: 'Familiar', label: 'A', buddy: null });
  assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'E' }) as never), 'rate-limited', 'three new questions in ten minutes');
  s.clock.t += 600_000;
  assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'E' }) as never), 'ok');
  /* bind off: refused, and its questions go */
  await s.command({ k: 'api-scope', app: 'Familiar', scope: 'bind', on: false });
  assert.deepStrictEqual(s.state.api.binds, []);
  assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'A' }) as never), 'bind-off');
});

test('pose: once, only her own art, only on her own buddy, and a wave on anyone as in version 1', async () => {
  const s = await on();
  s.sent.length = 0;
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'wave' }) as never), 'ok');
  assert.deepStrictEqual(s.sent.filter(m => m.k === 'act'), [{ k: 'act', id: OLIVE, a: 'wave' }]);
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' }) as never), 'not-bound');
  await bind(s);
  s.sent.length = 0;
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' }) as never), 'ok');
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'dance' }) as never), 'cant-do', 'she\'d only borrow it');
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'happy' }) as never), 'cant-do');
  assert.deepStrictEqual(s.sent.filter(m => m.k === 'act'), [{ k: 'act', id: OLIVE, a: 'think' }]);
  await bind(s, 'Vega', 'pip');
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: 'pip', pose: 'think' }) as never), 'not-out');
  await s.command({ k: 'hide', on: true });
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' }) as never), 'hidden');
});

test('hold: every copy, under a lease that any request of the app renews, and that ends by itself', async () => {
  const s = await on();
  await bind(s);
  await s.command({ k: 'another', id: OLIVE });
  s.sent.length = 0;
  const fire = timersFrom(s);
  const r = await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think', lease: 20 });
  assert.deepStrictEqual(r && r.ok && r.lease, 20);
  assert.deepStrictEqual(holds(s), [{ k: 'hold', id: OLIVE, pose: 'think' }, { k: 'hold', id: `${OLIVE}~1`, pose: 'think' }]);
  s.clock.t += 15_000;
  assert.strictEqual(errorOf(await ask(s, { do: 'say', buddy: OLIVE, text: 'Thinking' }) as never), 'ok', 'a line renews it');
  s.clock.t += 15_000;
  await fire();
  assert.strictEqual(holds(s).length, 2, 'still held, 30 s in, on a 20 s lease');
  s.clock.t += 5_001;
  await fire();
  assert.deepStrictEqual(holds(s).slice(2), [{ k: 'hold', id: OLIVE, pose: null }, { k: 'hold', id: `${OLIVE}~1`, pose: null }]);
  assert.deepStrictEqual(said(s).slice(1), [`hold-ended ${OLIVE} lease`]);
});

test('hold again: a new pose takes over at once; the same one only renews, free once in ten seconds', async () => {
  const s = await on();
  await bind(s);
  await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' });
  s.sent.length = 0;
  await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' });
  assert.deepStrictEqual(holds(s), [], 'a renewal sends the world nothing');
  await ask(s, { do: 'hold', buddy: OLIVE, pose: 'sit' });
  assert.deepStrictEqual(holds(s), [{ k: 'hold', id: OLIVE, pose: 'sit' }]);
  assert.strictEqual(errorOf(await ask(s, { do: 'hold', buddy: OLIVE, pose: 'dance' }) as never), 'cant-do');
  /* renewals at one every ten seconds cost nothing: a minute of them leaves the whole limit */
  for (let i = 0; i < 12; i++) { s.clock.t += 10_000; assert.strictEqual(errorOf(await ask(s, { do: 'hold', buddy: OLIVE, pose: 'sit' }) as never), 'ok'); }
  for (let i = 0; i < LIMITS.perBuddy; i++) assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'wave' }) as never), 'ok', `request ${i}`);
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'wave' }) as never), 'rate-limited');
  /* release */
  s.clock.t += 60_000;
  s.sent.length = 0;
  assert.strictEqual(errorOf(await ask(s, { do: 'release', buddy: OLIVE }) as never), 'ok');
  assert.deepStrictEqual(holds(s), [{ k: 'hold', id: OLIVE, pose: null }]);
  assert.deepStrictEqual(said(s).at(-1), `hold-ended ${OLIVE} released`);
  assert.strictEqual(errorOf(await ask(s, { do: 'release', buddy: OLIVE }) as never), 'ok', 'nothing held is fine');
  assert.strictEqual(holds(s).length, 1);
});

test('the person wins: picking her up, sending her home, hiding or pausing ends a hold, and the app hears', async () => {
  const s = await on();
  await bind(s);
  const hold = () => ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' });
  await hold();
  s.hub.world({ k: 'heard', id: OLIVE, what: 'picked-up' }); await s.done();
  s.hub.world({ k: 'heard', id: OLIVE, what: 'hold-ended' }); await s.done();
  assert.deepStrictEqual(said(s).slice(1), ['picked-up ' + OLIVE + ' 0', `hold-ended ${OLIVE} person`]);
  await hold();
  await s.command({ k: 'dismiss', id: OLIVE });
  assert.deepStrictEqual(said(s).slice(3), [`hold-ended ${OLIVE} person`, `sent-home ${OLIVE}`]);
  assert.strictEqual(errorOf(await hold() as never), 'not-out', 'and nothing calls her back');
  await s.command({ k: 'call', id: OLIVE });
  assert.deepStrictEqual(said(s).slice(5), [`called-out ${OLIVE}`]);
  await hold();
  await s.command({ k: 'hide', on: true });
  assert.deepStrictEqual(said(s).slice(6), [`hold-ended ${OLIVE} person`, 'hidden']);
  await s.command({ k: 'hide', on: false });
  await hold();
  await s.command({ k: 'pause', on: true });
  assert.deepStrictEqual(said(s).slice(8), ['shown', `hold-ended ${OLIVE} person`, 'paused']);
  assert.strictEqual(errorOf(await hold() as never), 'paused');
  await s.command({ k: 'pause', on: false });
  assert.deepStrictEqual(said(s).at(-1), 'resumed');
  /* unbinding her in Settings ends it too */
  await hold();
  await s.command({ k: 'api-unbind', buddy: OLIVE });
  assert.deepStrictEqual(said(s).slice(-2), [`hold-ended ${OLIVE} person`, `unbound ${OLIVE} Antares`]);
  assert.deepStrictEqual(holds(s).at(-1), { k: 'hold', id: OLIVE, pose: null });
});

test('events: clicks, a double-click, a throw and where she came down, each only to her app', async () => {
  const s = await on(['Familiar', 'Other']);
  await bind(s);
  await ask(s, { do: 'hello' }, 'Other');
  s.hub.world({ k: 'heard', id: OLIVE, what: 'clicked' }); await s.done();
  s.clock.t += 300;
  s.hub.world({ k: 'heard', id: OLIVE, what: 'clicked' }); await s.done();
  s.clock.t += 1000;
  s.hub.world({ k: 'heard', id: OLIVE, what: 'clicked' }); await s.done();
  s.hub.world({ k: 'heard', id: OLIVE, what: 'thrown' }); await s.done();
  s.hub.world({ k: 'heard', id: OLIVE, what: 'landed', where: { doing: 'land', monitor: 0, x: 5, y: 6, w: 120, h: 120 } }); await s.done();
  s.hub.world({ k: 'heard', id: 'pip', what: 'clicked' }); await s.done();
  assert.deepStrictEqual(said(s).slice(1), [`clicked ${OLIVE} 0`, `clicked ${OLIVE} 0`, `double-clicked ${OLIVE} 0`, `clicked ${OLIVE} 0`, `thrown ${OLIVE} 0`, `landed ${OLIVE} 0`]);
  assert.deepStrictEqual(events(s)!.events.at(-1)!.where, { copy: 0, doing: 'land', monitor: 0, x: 5, y: 6, w: 120, h: 120 });
  assert.strictEqual(events(s, 'Other'), undefined, 'the other app hears nothing of her');
  await s.command({ k: 'pause', on: true });
  assert.deepStrictEqual(said(s, 'Other'), ['paused'], 'but it hears what\'s said to every app');
  /* numbered, with times, and nothing but harmless keys */
  const f = events(s)!;
  assert.deepStrictEqual(f.events.map(e => e.n), f.events.map((_, i) => i + 1));
  assert.strictEqual(f.first, 1); assert.strictEqual(f.last, f.events.length);
  const keys = new Set<string>(EVENT_KEYS);
  const walk = (v: unknown) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (!Array.isArray(v)) assert.ok(keys.has(k), `event key ${k}`); walk(x); } };
  walk(f);
  assert.ok(!/Other|settings|library\/|\.png/.test(JSON.stringify(f)));
});

test('events off: the app hears nothing, and gets nothing in its file', async () => {
  const s = await on();
  await bind(s);
  await s.command({ k: 'api-scope', app: 'Familiar', scope: 'events', on: false });
  const before = JSON.stringify(events(s));
  s.hub.world({ k: 'heard', id: OLIVE, what: 'clicked' }); await s.done();
  assert.strictEqual(JSON.stringify(events(s)), before);
});

test('say: a bubble id replaces in place and costs no line; seconds, the badge, and clear', async () => {
  const s = await on(['Familiar', 'Other']);
  await bind(s);
  s.sent.length = 0;
  const say = (body: object, app = 'Familiar') => ask(s, { do: 'say', buddy: OLIVE, ...body }, app);
  assert.strictEqual(errorOf(await say({ text: 'Setting a timer', bubble: 'timer', seconds: 10 }) as never), 'ok');
  for (let i = 0; i < 10; i++) assert.strictEqual(errorOf(await say({ text: `Timer ${i}`, bubble: 'timer', seconds: 10 }) as never), 'ok', 'in place, again and again');
  for (let i = 1; i < LIMITS.lines; i++) assert.strictEqual(errorOf(await say({ text: `Line ${i}` }) as never), 'ok');
  assert.strictEqual(errorOf(await say({ text: 'One too many' }) as never), 'rate-limited', 'four new lines a minute');
  const lines = s.sent.filter((m): m is Extract<Message, { k: 'say' }> => m.k === 'say');
  assert.deepStrictEqual(lines[0], { k: 'say', id: OLIVE, text: 'Setting a timer', from: 'Familiar', o: { ms: 10_000, badge: true, key: 'timer' } });
  /* the person turns the badge off: only on her own buddy */
  await s.command({ k: 'api-badge', buddy: OLIVE, on: false });
  s.clock.t += 60_000; s.sent.length = 0;
  await say({ text: 'Quiet' });
  await say({ text: 'From another' }, 'Other');
  assert.deepStrictEqual(s.sent.filter(m => m.k === 'say').map(m => (m as { o: { badge: boolean } }).o.badge), [false, true]);
  /* clear: only its own line */
  s.sent.length = 0;
  const c1 = await ask(s, { do: 'clear', buddy: OLIVE }, 'Familiar');
  assert.deepStrictEqual(c1 && c1.ok && c1.cleared, false, 'Other\'s line is up, not its');
  const c2 = await ask(s, { do: 'clear', buddy: OLIVE }, 'Other');
  assert.deepStrictEqual(c2 && c2.ok && c2.cleared, true);
  assert.deepStrictEqual(s.sent.filter(m => m.k === 'unsay'), [{ k: 'unsay', id: OLIVE, from: 'Other' }]);
  /* talk off: no lines, no waves, from either version */
  await s.command({ k: 'api-scope', app: 'Other', scope: 'talk', on: false });
  assert.strictEqual(errorOf(await say({ text: 'Hi' }, 'Other') as never), 'talk-off');
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'wave' }, 'Other') as never), 'talk-off');
  assert.strictEqual(errorOf(await s.ask({ do: 'say', buddy: OLIVE, text: 'Hi' }, 'Other')), 'not-allowed');
});

test('limits: per app, growing with its buddies, and everyone together at the door', async () => {
  const s = await on();
  for (let i = 0; i < LIMITS.perApp; i++) assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'ok');
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'rate-limited');
  s.clock.t += 60_000;
  await bind(s);
  for (let i = 1; i < LIMITS.perApp * 2; i++) assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'ok', `request ${i}`);
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'rate-limited');
  /* made-up names cost only the door */
  s.clock.t += 60_000;
  for (let i = 0; i < LIMITS.all; i++) await s.launch(JSON.stringify({ v: 2, id: `door-${i}-xxxx`, app: `Made up ${i % 50}`, do: 'hello' }));
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'rate-limited', 'past everyone\'s');
});

test('Remove: holds end, bindings go, and its events file is deleted', async () => {
  const s = await on();
  await bind(s);
  await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' });
  assert.ok(events(s));
  s.sent.length = 0;
  await s.command({ k: 'api-forget', app: 'Familiar' });
  await new Promise(r => setTimeout(r, 10)); await s.done();
  assert.deepStrictEqual(holds(s), [{ k: 'hold', id: OLIVE, pose: null }]);
  assert.deepStrictEqual(s.state.api.bindings, []);
  assert.strictEqual(events(s), undefined);
  assert.strictEqual(JSON.parse(text(s.exe.files.get('settings.json')!)).apiBound, undefined);
});

test('the API off ends every hold and drops every question; bindings stay for when it\'s on again', async () => {
  const s = await on();
  await bind(s);
  await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' });
  await ask(s, { do: 'bind', label: 'Later' });
  s.sent.length = 0;
  await s.command({ k: 'api', on: false });
  assert.deepStrictEqual(holds(s), [{ k: 'hold', id: OLIVE, pose: null }]);
  assert.deepStrictEqual(s.state.api.binds, []);
  assert.strictEqual(s.state.api.bindings.length, 1);
});

test('deleting her: her app hears she\'s gone, and loses her', async () => {
  const s = await on();
  await bind(s, 'Vega', 'pip');
  const rev = s.state.buddies.find(b => b.id === 'pip')!.rev;
  await s.command({ k: 'delete', id: 'pip', rev });
  assert.deepStrictEqual(said(s).slice(1), ['library-changed pip', 'unbound pip Vega']);
  assert.deepStrictEqual(s.state.api.bindings, []);
});

test('nothing a version 2 request says changes a buddy, the library or settings', async () => {
  const s = await on();
  await bind(s);
  const before = lasting(s);
  for (const body of [{ do: 'hello' }, { do: 'list' }, { do: 'pose', buddy: OLIVE, pose: 'think' }, { do: 'hold', buddy: OLIVE, pose: 'sit' }, { do: 'say', buddy: OLIVE, text: 'Hi', bubble: 'a' },
    { do: 'clear', buddy: OLIVE }, { do: 'release', buddy: OLIVE }, { do: 'bind', label: 'Second' }, { do: 'pose', buddy: 'pip', pose: 'think' }]) await ask(s, body);
  assert.strictEqual(lasting(s), before);
});

test('a reply holds only allowed fields, and names no other app and no path', async () => {
  const s = await on(['Familiar', 'Other']);
  await bind(s);
  for (const body of [{ do: 'hello' }, { do: 'list' }, { do: 'bind', label: 'Antares' }, { do: 'hold', buddy: OLIVE, pose: 'think' }, { do: 'clear', buddy: OLIVE }, { do: 'move' }]) await ask(s, body);
  for (const body of [{ do: 'hello' }, { do: 'list' }, { do: 'hold', buddy: OLIVE, pose: 'think' }]) await ask(s, body, 'Other');
  const replies = [...s.exe.files].filter(([p]) => p.startsWith(`${REPLIES}/`)).map(([, b]) => JSON.parse(text(b)) as Record<string, unknown>).filter(r => r.v === 2);
  assert.ok(replies.length >= 8);
  const keys = new Set<string>(REPLY_KEYS);
  const walk = (v: unknown) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (!Array.isArray(v)) assert.ok(keys.has(k), `reply key ${k}`); walk(x); } };
  for (const r of replies) {
    walk(r);
    const flat = JSON.stringify(r);
    assert.ok(!/library\/|\.png|settings|C:\\\\/.test(flat), flat);
    if (flat.includes('"Other"')) assert.fail(flat);
  }
});

test('version 1 carries on beside it, unchanged, and a cold start answers each in its own version', async () => {
  const s = await on();
  await bind(s);
  const r = await s.ask({ do: 'list' }, 'Familiar');
  assert.ok(r && r.ok);
  assert.deepStrictEqual(Object.keys(r.buddies![0]!), ['id', 'name', 'out', 'copies', 'can'], 'version 1\'s list knows nothing of bindings');
  /* a cold start */
  for (const [v, raw] of [[1, { v: 1, id: 'cold-start-1', app: 'A', do: 'list' }], [2, { v: 2, id: 'cold-start-2', app: 'A', do: 'hello' }]] as const) {
    const c = await setup({ args: ['--api', JSON.stringify(raw)] }, library);
    const f = c.exe.files.get(replyPath(raw.id));
    assert.deepStrictEqual(JSON.parse(text(f!)), { v, id: raw.id, ok: false, error: 'not-running', message: MESSAGES['not-running'] });
  }
});

test('app-quitting goes to every app listening, and the hub never holds the quit for it', async () => {
  const s = await on();
  await bind(s);
  await s.exe.shell.quit();
  await s.done(); await new Promise(r => setTimeout(r, 10)); await s.done();
  assert.deepStrictEqual(said(s).at(-1), 'app-quitting');
  assert.ok(!s.exe.calls.some(c => c.cmd === 'quit_wait' || c.cmd === 'quit_ready'));
});
