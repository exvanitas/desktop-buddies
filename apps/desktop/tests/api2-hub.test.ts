/* The local API, version 2, on the real hub and the fake exe: a request is a second launch with
   `--api`, the reply is a file in its slot, and each app's events are a file of their own. Bindings
   only the person makes, poses, holds under a lease, lines with a bubble id, the person always
   winning, and version 1 carrying on beside it unchanged. */
import assert from 'node:assert';
import { read, write } from '@buddies/buddy-file';
import { test } from 'vitest';
import { REPLIES, replyPath } from '../src/api-replies';
import { EVENT_KEYS, eventsPath, type EventsFile } from '../src/api2/events';
import { LIMITS, MESSAGES, REPLY_KEYS, type Reply2 } from '../src/api2/schema';
import { LOG_OUT } from '../src/log-gate';
import type { Message } from '../src/host';
import type { Command } from '../src/manager-api';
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
  assert.ok((await answer(s, app, label, buddy)).ok);
}
/* The person answers the bind question waiting for this app and label, by its own id. */
const answer = (s: Run, app: string, label: string, buddy: string | null) => {
  const q = s.state.api.binds.find(a => a.app.toLowerCase() === app.toLowerCase() && a.label === label);
  assert.ok(q, `no question for ${app} ${label}`);
  return s.command({ k: 'api-bind', ask: q.ask, buddy });
};
const holds = (s: Run) => s.sent.filter((m): m is Extract<Message, { k: 'hold' }> => m.k === 'hold');
/* Poses sent to the world, without the generation each carries (checked on its own). */
const poses = (s: Run) => s.sent.filter((m): m is Extract<Message, { k: 'pose' }> => m.k === 'pose').map(({ gen, ...m }) => { assert.strictEqual(typeof gen, 'number'); return m; });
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
  assert.deepStrictEqual(s.state.api.binds.map(({ ask: _, ...q }) => q), [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }]);
  assert.strictEqual(raised(), before + 1, 'the Manager comes forward to ask');
  assert.strictEqual((await ask(s, { do: 'bind', label: 'antares' }))!.ok, true, 'asking again is the same question');
  assert.strictEqual(s.state.api.binds.length, 1);
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' }) as never), 'not-bound', 'nothing yet');
  await answer(s, 'Familiar', 'Antares', OLIVE);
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

test('Not now, three questions at most, and new ones paced', async () => {
  const s = await on();
  await ask(s, { do: 'bind', label: 'Antares' });
  await answer(s, 'Familiar', 'Antares', null);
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
  await answer(s, 'Familiar', 'A', null);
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
  assert.deepStrictEqual(poses(s), [{ k: 'pose', id: OLIVE, a: 'wave' }]);
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' }) as never), 'not-bound');
  await bind(s);
  s.sent.length = 0;
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' }) as never), 'ok');
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'dance' }) as never), 'cant-do', 'she\'d only borrow it');
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'happy' }) as never), 'cant-do');
  assert.deepStrictEqual(poses(s), [{ k: 'pose', id: OLIVE, a: 'think' }]);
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
  assert.deepStrictEqual(holds(s), [{ k: 'hold', id: OLIVE, pose: 'think' }], 'by her id: the world holds every copy');
  s.clock.t += 15_000;
  assert.strictEqual(errorOf(await ask(s, { do: 'say', buddy: OLIVE, text: 'Thinking' }) as never), 'ok', 'a line renews it');
  s.clock.t += 15_000;
  await fire();
  assert.strictEqual(holds(s).length, 1, 'still held, 30 s in, on a 20 s lease');
  s.clock.t += 5_001;
  await fire();
  assert.deepStrictEqual(holds(s).slice(1), [{ k: 'hold', id: OLIVE, pose: null }]);
  assert.deepStrictEqual(said(s).slice(1), [`hold-ended ${OLIVE} lease`]);
});

test('a lease whose time is up stays ended: a request that comes before the timer can\'t bring it back', async () => {
  const s = await on();
  await bind(s);
  await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think', lease: 5 });
  s.clock.t += 6_000; /* no timer has run */
  s.sent.length = 0;
  assert.strictEqual(errorOf(await ask(s, { do: 'say', buddy: OLIVE, text: 'Still here?' }) as never), 'ok');
  assert.deepStrictEqual(holds(s), [{ k: 'hold', id: OLIVE, pose: null }]);
  assert.deepStrictEqual(said(s).at(-1), `hold-ended ${OLIVE} lease`);
});

test('a refused request doesn\'t renew a lease', async () => {
  const s = await on();
  await bind(s);
  const fire = timersFrom(s);
  await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think', lease: 10 });
  s.clock.t += 8_000;
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'dance' }) as never), 'cant-do');
  s.clock.t += 2_001;
  await fire();
  assert.deepStrictEqual(said(s).at(-1), `hold-ended ${OLIVE} lease`, 'ended on its own time');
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
  /* release, a minute on: the lease ran out meanwhile, so hold again first */
  s.clock.t += 60_000;
  assert.strictEqual(errorOf(await ask(s, { do: 'hold', buddy: OLIVE, pose: 'sit' }) as never), 'ok');
  assert.deepStrictEqual(said(s).at(-1), `hold-ended ${OLIVE} lease`);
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
  assert.deepStrictEqual((events(s, 'Other')?.events ?? []).filter(e => e.buddy !== undefined), [], 'the other app hears nothing of her');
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
  /* made-up names share the door, and filling it never shuts out an app the person allowed */
  s.clock.t += 60_000;
  for (let i = 0; i < LIMITS.door; i++) await s.launch(JSON.stringify({ v: 2, id: `door-${i}-xxxx`, app: `Made up ${i % 50}`, do: 'hello' }));
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }, 'Made up 51') as never), 'rate-limited', 'past everyone\'s');
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'ok', 'an allowed app still gets through');
});

test('a flood past the limits is counted, not logged a line each', async () => {
  const s = await on();
  const logged = () => s.exe.calls.filter(c => c.cmd === 'log_line').length;
  for (let i = 0; i < LIMITS.door; i++) await s.launch(JSON.stringify({ v: 2, id: `door-${i}-xxxx`, app: 'Made up', do: 'hello' }));
  const before = logged();
  for (let i = 0; i < 60; i++) await s.launch(JSON.stringify({ v: 2, id: `flood-${i}-xxxx`, app: 'Made up', do: 'hello' }));
  assert.ok(logged() - before <= 1, `${logged() - before} log lines for 60 refused`);
  await ask(s, { do: 'hello' });
  assert.ok(s.exe.calls.some(c => c.cmd === 'log_line' && /api 2: 59 more refused rate-limited/.test(JSON.stringify(c.args))), 'then how many, once');
});

test('one name for an app everywhere: a line, its bubble id and clear, whatever case a request spells it in', async () => {
  const s = await on();
  await bind(s);
  s.sent.length = 0;
  for (let i = 0; i < 8; i++) assert.strictEqual(errorOf(await ask(s, { do: 'say', buddy: OLIVE, text: `Timer ${i}`, bubble: 'timer' }, i % 2 ? 'FAMILIAR' : 'familiar') as never), 'ok');
  const lines = s.sent.filter((m): m is Extract<Message, { k: 'say' }> => m.k === 'say');
  assert.deepStrictEqual([...new Set(lines.map(m => m.from))], ['Familiar'], 'the badge says the name the person allowed');
  const c = await ask(s, { do: 'clear', buddy: OLIVE, bubble: 'timer' }, 'fAmIlIaR');
  assert.deepStrictEqual(c && c.ok && c.cleared, true);
  assert.deepStrictEqual(s.sent.filter(m => m.k === 'unsay'), [{ k: 'unsay', id: OLIVE, from: 'Familiar', key: 'timer' }]);
});

test('a version 1 line over an app\'s: the next with its bubble id is a new line, not a free one', async () => {
  const s = await on(['Familiar', 'Other v1', 'Other v2']);
  await bind(s);
  /* each version 2 line goes up over a version 1 line, so each is new: four a minute */
  for (let i = 0; i < LIMITS.lines; i++) {
    assert.strictEqual(errorOf(await s.ask({ do: 'say', buddy: OLIVE, text: `From version 1, ${i}` }, 'Other v1')), 'ok');
    assert.strictEqual(errorOf(await ask(s, { do: 'say', buddy: OLIVE, text: `Timer ${i}`, bubble: 'timer' }) as never), 'ok');
  }
  assert.strictEqual(errorOf(await ask(s, { do: 'say', buddy: OLIVE, text: 'In place', bubble: 'timer' }) as never), 'ok', 'in place, with nothing over it: free');
  assert.strictEqual(errorOf(await s.ask({ do: 'say', buddy: OLIVE, text: 'From version 1, again' }, 'Other v2')), 'ok');
  assert.strictEqual(errorOf(await ask(s, { do: 'say', buddy: OLIVE, text: 'Timer 5', bubble: 'timer' }) as never), 'rate-limited', 'a fifth new line this minute');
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

test('nothing a version 2 request says changes a buddy, the library or settings, but unbind, which only gives her back', async () => {
  const s = await on();
  await bind(s);
  const before = lasting(s);
  for (const body of [{ do: 'hello' }, { do: 'list' }, { do: 'pose', buddy: OLIVE, pose: 'think' }, { do: 'hold', buddy: OLIVE, pose: 'sit' }, { do: 'say', buddy: OLIVE, text: 'Hi', bubble: 'a' },
    { do: 'clear', buddy: OLIVE }, { do: 'release', buddy: OLIVE }, { do: 'bind', label: 'Second' }, { do: 'pose', buddy: 'pip', pose: 'think' }]) await ask(s, body);
  assert.strictEqual(lasting(s), before);
  assert.strictEqual(errorOf(await ask(s, { do: 'unbind', buddy: OLIVE }) as never), 'ok');
  await new Promise(r => setTimeout(r, 5)); await s.done();
  const settings = (l: string) => JSON.parse(l) as [string, string][];
  const was = settings(before), now = settings(lasting(s));
  assert.deepStrictEqual(now.filter(([p]) => p !== 'settings.json'), was.filter(([p]) => p !== 'settings.json'), 'the library as it was');
  const { apiBound, ...rest } = JSON.parse(was.find(([p]) => p === 'settings.json')![1]);
  assert.ok(apiBound);
  assert.deepStrictEqual(JSON.parse(now.find(([p]) => p === 'settings.json')![1]), rest, 'settings as they were, less her binding');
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

test('quitting: nothing more is written to any app\'s events, so nothing can hold up a save, and the hub never holds the quit', async () => {
  const s = await on(['Familiar', 'Other', 'Third']);
  await bind(s);
  await bind(s, 'Vega', 'pip', 'Other');
  await ask(s, { do: 'hello' }, 'Third');
  await s.done(); await new Promise(r => setTimeout(r, 10)); await s.done();
  const writes = () => s.exe.calls.filter(c => (c.cmd === 'data_write' || c.cmd === 'data_delete') && (c.path ?? JSON.stringify(c.args)).includes('api/events')).length;
  const before = writes();
  assert.ok(before > 0, 'events were written before');
  await s.exe.shell.quit();
  s.hub.world({ k: 'heard', id: OLIVE, what: 'clicked' });
  await s.command({ k: 'pause', on: true });
  await s.done(); await new Promise(r => setTimeout(r, 10)); await s.done();
  assert.strictEqual(writes(), before);
  assert.ok(!said(s).includes('app-quitting'));
  assert.ok(!s.exe.calls.some(c => c.cmd === 'quit_wait' || c.cmd === 'quit_ready'));
});

/* Round 1 of review: each of these failed before its fix. */

/* Desktop Buddies started again on what's on disk now: a quit at this moment. */
async function restarted(s: Run) {
  const files = [...s.exe.files];
  const r = await setup({}, async e => { for (const [p, b] of files) await e.shell.dataWrite(p, b); });
  await new Promise(x => setTimeout(x, 5)); await r.done();
  return r;
}

test('an app\'s unbind is ok only once it\'s on disk, so a quit right after can\'t bring her binding back', async () => {
  const s = await on();
  await bind(s);
  const go = s.exe.hold('data_write');
  void s.command({ k: 'walk', on: false }); /* any change, whose write waits, without the unbind in it */
  await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(s.exe.calls.at(-1)!.path, 'settings.json', 'the write out is the settings');
  s.exe.emit('second-launch', { args: ['--api', JSON.stringify({ v: 2, id: 'unbind-in-flight', app: 'Familiar', do: 'unbind', buddy: OLIVE })] });
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(reply(s, 'unbind-in-flight'), undefined, 'not ok while it isn\'t on disk');
  const sent = s.sent.length;
  s.exe.emit('second-launch', { args: ['--api', JSON.stringify({ v: 2, id: 'pose-in-flight', app: 'Familiar', do: 'pose', buddy: OLIVE, pose: 'think' })] });
  await new Promise(r => setTimeout(r, 20));
  assert.ok(!s.sent.slice(sent).some(m => m.k === 'pose'), 'though she\'s free at once');
  assert.strictEqual(s.state.api.bindings.length, 1, 'and the Manager shows her bound until it\'s saved');
  go();
  for (let i = 0; i < 10 && !reply(s, 'unbind-in-flight'); i++) { await new Promise(r => setTimeout(r, 2)); await s.done(); }
  assert.strictEqual(reply(s, 'unbind-in-flight')?.ok, true);
  assert.strictEqual(errorOf(reply(s, 'pose-in-flight') as never), 'not-bound');
  assert.deepStrictEqual(s.state.api.bindings, []);
  await s.exe.shell.quit();
  const again = await restarted(s);
  assert.deepStrictEqual(again.state.api.bindings, [], 'gone after the restart');
});

test('the Manager shows Unbind, Allow and Remove done only once they\'re on disk', async () => {
  const s = await on(['Familiar', 'Other']);
  await bind(s);
  for (const cmd of [{ k: 'api-unbind', buddy: OLIVE }, { k: 'api-forget', app: 'Other' }] as Command[]) {
    const go = s.exe.hold('data_write', ((b: Uint8Array) => text(b).includes('"out"')) as never);
    let answered = false;
    const a = s.command(cmd).then(x => { answered = true; return x; });
    await new Promise(r => setTimeout(r, 20));
    assert.strictEqual(answered, false, `${cmd.k} not done while its write is out`);
    go();
    assert.ok((await a).ok);
    await s.exe.shell.quit();
    const again = await restarted(s);
    assert.deepStrictEqual(again.state.api.bindings, []);
    if (cmd.k === 'api-forget') assert.ok(!again.state.api.apps.some(x => x.name === 'Other'));
  }
  /* Allow: a new app's answer */
  await s.launch({ v: 1, id: 'allow-late-xx', app: 'Third', do: 'list' });
  const go = s.exe.hold('data_write', ((b: Uint8Array) => text(b).includes('"out"')) as never);
  let answered = false;
  const a = s.command({ k: 'api-answer', app: 'Third', allow: true }).then(x => { answered = true; return x; });
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(answered, false);
  go();
  assert.ok((await a).ok);
  assert.ok((await restarted(s)).state.api.apps.some(x => x.name === 'Third' && x.allow));
});

test('a stale Bind click can\'t answer the question asked again since: answers name their own question', async () => {
  const s = await on();
  await ask(s, { do: 'bind', label: 'Antares' });
  const first = s.state.api.binds[0]!.ask;
  assert.ok((await s.command({ k: 'api-bind', ask: first, buddy: OLIVE })).ok);
  assert.strictEqual(errorOf(await ask(s, { do: 'unbind', buddy: OLIVE }) as never), 'ok');
  s.clock.t += 1;
  await ask(s, { do: 'bind', label: 'Antares' });
  const second = s.state.api.binds[0]!.ask;
  assert.notStrictEqual(second, first);
  await s.command({ k: 'api-bind', ask: first, buddy: OLIVE }); /* the double click, late */
  assert.deepStrictEqual(s.state.api.bindings, [], 'nothing bound without its own answer');
  assert.strictEqual(s.state.api.binds.length, 1, 'the new question still waits');
});

test('bind naming a buddy of its own counts against her limit', async () => {
  const s = await on();
  await bind(s);
  for (let i = 0; i < LIMITS.perBuddy; i++) assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'Antares', buddy: OLIVE }) as never), 'ok');
  assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'Antares', buddy: OLIVE }) as never), 'rate-limited');
});

test('Lines and waves off: no wave even on its own buddy', async () => {
  const s = await on();
  await bind(s);
  await s.command({ k: 'api-scope', app: 'Familiar', scope: 'talk', on: false });
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'wave' }) as never), 'talk-off');
  assert.strictEqual(errorOf(await ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' }) as never), 'ok', 'her other poses aren\'t lines or waves');
});

test('her art for a held pose goes: the hold ends, and the app hears why', async () => {
  const think = { frames: [{ at: 0, bb: box }], fps: 8, anim: { src: 'think.avif', n: 1 } };
  const s = await on(['Familiar'], async e => {
    await library(e);
    const m = JSON.parse(text(e.files.get(`library/${OLIVE}/buddy.json`)!));
    m.version = 3; m.buddy.poses.think = think;
    await e.shell.dataWrite(`library/${OLIVE}/buddy.json`, JSON.stringify(m));
  });
  await bind(s);
  assert.strictEqual(errorOf(await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' }) as never), 'ok');
  s.sent.length = 0;
  s.wire().post({ k: 'avif-broken', src: `library/${OLIVE}/think.avif` }); await s.done();
  assert.deepStrictEqual(holds(s), [{ k: 'hold', id: OLIVE, pose: null }]);
  assert.deepStrictEqual(said(s).at(-1), `hold-ended ${OLIVE} art`);
  assert.strictEqual(errorOf(await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' }) as never), 'cant-do');
});

test('revoked: with the API off nothing is heard and every events file goes; events off deletes that app\'s', async () => {
  const s = await on(['Familiar', 'Other']);
  await bind(s);
  await ask(s, { do: 'hello' }, 'Other');
  await s.command({ k: 'hide', on: true }); await s.command({ k: 'hide', on: false });
  assert.ok(events(s) && events(s, 'Other'));
  await s.command({ k: 'api-scope', app: 'Other', scope: 'events', on: false });
  await new Promise(r => setTimeout(r, 5)); await s.done();
  assert.strictEqual(events(s, 'Other'), undefined, 'its file goes with its events');
  assert.ok(events(s));
  await s.command({ k: 'api', on: false });
  await new Promise(r => setTimeout(r, 5)); await s.done();
  assert.strictEqual(events(s), undefined);
  const writes = s.exe.calls.length;
  s.hub.world({ k: 'heard', id: OLIVE, what: 'clicked' }); await s.done();
  assert.ok(!s.exe.calls.slice(writes).some(c => c.cmd === 'data_write' && (c.path ?? '').includes('api/events')), 'nothing heard while off');
  /* on again: numbering starts again, under a new run */
  await s.command({ k: 'api', on: true });
  s.clock.t += 1000;
  s.hub.world({ k: 'heard', id: OLIVE, what: 'clicked' }); await s.done();
  assert.deepStrictEqual(events(s)!.events.map(e => [e.n, e.e]), [[1, 'clicked']]);
});

test('every events file a run before left goes when Desktop Buddies starts: only this run\'s stay', async () => {
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], api: true, apiApps: [{ name: 'Familiar', allow: true }, { name: 'Bound', allow: true }, { name: 'Quiet', allow: true, events: false }], apiBound: [{ app: 'Bound', label: 'Antares', buddy: OLIVE }] }));
    for (const app of ['Familiar', 'Bound', 'Quiet', 'Removed long ago']) await e.shell.dataWrite(eventsPath(app), '{}');
  });
  await new Promise(r => setTimeout(r, 5)); await s.done();
  assert.ok(!s.exe.files.has(eventsPath('Familiar')), 'allowed, but nothing of this run yet');
  assert.ok(!s.exe.files.has(eventsPath('Quiet')));
  assert.ok(!s.exe.files.has(eventsPath('Removed long ago')));
  assert.deepStrictEqual(said(s, 'Bound'), ['app-started'], 'a bound app\'s file is this run\'s');
});

test('an app with twelve buddies bound gets too-many, and the Manager is never asked', async () => {
  const ids = Array.from({ length: 13 }, (_, i) => `bud${i}`);
  const s = await on(['Familiar'], async e => {
    for (const id of ids) await e.shell.dataWrite(`library/${id}/buddy.json`, manifest(id, id.toUpperCase()));
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [], apiBound: ids.slice(0, 12).map((buddy, i) => ({ app: 'Familiar', label: `L${i}`, buddy })) }));
  });
  assert.strictEqual(s.state.api.bindings.length, LIMITS.bindings);
  assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'Thirteen' }) as never), 'too-many');
  assert.deepStrictEqual(s.state.api.binds, []);
  assert.strictEqual(errorOf(await ask(s, { do: 'bind', label: 'L3' }) as never), 'ok', 'one it has is answered with her');
});

/* Round 1b of review. */

test('a binding to a buddy who isn\'t in the library when it starts goes, before a first buddy is seeded under her id', async () => {
  const s = await setup({}, async e => {
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }, { app: 'Familiar', label: 'Gone', buddy: 'deleted' }] }));
  });
  await new Promise(r => setTimeout(r, 5)); await s.done();
  assert.ok(s.state.buddies.some(b => b.id === OLIVE), 'she was seeded');
  assert.deepStrictEqual(s.state.api.bindings, []);
  assert.strictEqual(JSON.parse(text(s.exe.files.get('settings.json')!)).apiBound, undefined, 'and that is saved');
  assert.strictEqual(errorOf(await ask(s, { do: 'release', buddy: OLIVE }) as never), 'not-bound');
  assert.deepStrictEqual(said(s).filter(e => e.startsWith('unbound')).sort(), [`unbound ${OLIVE} Antares`, 'unbound deleted Gone'], 'the app is told');
});

test('the API off, before a restart and after it: nothing heard, nothing held, nothing said', async () => {
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }] }));
  });
  await new Promise(r => setTimeout(r, 5)); await s.done();
  assert.strictEqual(s.state.api.bindings.length, 1, 'kept for when it\'s on');
  s.hub.world({ k: 'heard', id: OLIVE, what: 'clicked' });
  s.hub.world({ k: 'heard', id: OLIVE, what: 'picked-up' });
  await s.done();
  assert.ok(!s.exe.calls.some(c => (c.path ?? '').includes('api/events')), 'no events file written');
  s.sent.length = 0;
  for (const body of [{ do: 'hold', buddy: OLIVE, pose: 'think' }, { do: 'say', buddy: OLIVE, text: 'Hi' }, { do: 'pose', buddy: OLIVE, pose: 'wave' }]) assert.strictEqual(errorOf(await ask(s, body) as never), 'off');
  assert.deepStrictEqual(s.sent.filter(m => ['hold', 'pose', 'say'].includes(m.k)), []);
});

test('the API turned off lets go of what any app asked for, a pose still waiting too', async () => {
  const s = await on();
  await bind(s);
  await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' });
  s.sent.length = 0;
  await s.command({ k: 'api', on: false });
  assert.deepStrictEqual(s.sent.filter(m => m.k === 'hold' || m.k === 'drop').map(m => m.k).sort(), ['drop', 'drop', 'hold'], 'her hold, and every buddy\'s waiting pose');
});

test('with --buddies, whose copies all share the first buddy\'s art under ids of their own, version 2 drives nobody and hears nothing', async () => {
  const s = await setup({ args: ['--buddies', '3'] }, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Antares', buddy: 'b0' }] }));
    await e.shell.dataWrite('library/b0/buddy.json', manifest('b0', 'Bee'));
  });
  await new Promise(r => setTimeout(r, 5)); await s.done();
  s.sent.length = 0;
  assert.strictEqual(errorOf(await ask(s, { do: 'hold', buddy: 'b0', pose: 'think' }) as never), 'not-ready');
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'not-ready');
  s.hub.world({ k: 'heard', id: 'b0', what: 'clicked' }); await s.done();
  assert.ok(!said(s).includes('clicked b0 0'), 'a click on the first buddy\'s copy b0 is never told as Bee\'s');
  assert.deepStrictEqual(s.sent.filter(m => m.k === 'hold'), []);
});

test('turning off Asks for buddies only stops new questions: a hold goes on', async () => {
  const s = await on();
  await bind(s);
  await ask(s, { do: 'bind', label: 'Second' });
  assert.strictEqual(s.state.api.binds.length, 1);
  await ask(s, { do: 'hold', buddy: OLIVE, pose: 'think' });
  s.sent.length = 0;
  await s.command({ k: 'api-scope', app: 'Familiar', scope: 'bind', on: false });
  assert.deepStrictEqual(s.state.api.binds, [], 'its question goes');
  assert.deepStrictEqual(holds(s), []);
  assert.ok(!said(s).some(e => e.startsWith('hold-ended')));
  assert.strictEqual(errorOf(await ask(s, { do: 'release', buddy: OLIVE }) as never), 'ok');
});

test('an app\'s file is this run\'s from its first request, never one a run before left', async () => {
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], api: true, apiApps: [{ name: 'Familiar', allow: true }] }));
    await e.shell.dataWrite(eventsPath('Familiar'), JSON.stringify({ v: 2, run: 'before', first: 1, last: 1, events: [{ n: 1, t: 1, e: 'app-started' }] }));
  });
  await new Promise(r => setTimeout(r, 5)); await s.done();
  const h = await ask(s, { do: 'hello' });
  assert.strictEqual(errorOf(h as never), 'ok');
  await s.done();
  const f = events(s)!;
  assert.notStrictEqual(f.run, 'before');
  assert.deepStrictEqual([f.events, f.first, f.last], [[], 1, 0]);
});

test('a list waiting on the world says what\'s bound when it answers: her, unbound meanwhile, isn\'t described', async () => {
  const s = await on();
  await bind(s);
  const before = s.sent.length;
  s.exe.emit('second-launch', { args: ['--api', JSON.stringify({ v: 2, id: 'list-in-flight', app: 'Familiar', do: 'list' })] });
  await s.done();
  const asked = s.sent.slice(before).find((m): m is Extract<Message, { k: 'where' }> => m.k === 'where');
  assert.ok(asked, 'the world is asked');
  await s.command({ k: 'api-unbind', buddy: OLIVE });
  s.hub.world({ k: 'where', n: asked.n, list: [{ id: OLIVE, doing: 'idle', monitor: 0, x: 1, y: 2, w: 3, h: 4 }] });
  for (let i = 0; i < 5 && !reply(s, 'list-in-flight'); i++) await s.done();
  const r = reply(s, 'list-in-flight');
  assert.ok(r && r.ok && r.buddies);
  const her = r.buddies.find(b => b.id === OLIVE)!;
  assert.strictEqual(her.bound, undefined);
  assert.strictEqual(her.where, undefined);
});

/* Round 3: each class of round 2's findings behind one rule every path goes through. Each test here
   names the finding it reproduces. */

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
/* The answer to a command, or 'hung' if none comes in `ms`. */
const within = <T>(p: Promise<T>, ms = 300) => Promise.race([p, wait(ms).then(() => 'hung' as const)]);
const settingsNow = (s: Run) => JSON.parse(text(s.exe.files.get('settings.json')!)) as { out?: string[]; api?: boolean; apiBound?: { buddy: string }[] };

/* Rule 1, nothing visible before it's saved. Round 2 (Sol, Astra): Unbind looked done before it was durable. */
test('rule 1: the person\'s Unbind changes the Manager and tells the app only once it\'s on disk; a quit before keeps her bound', async () => {
  const s = await on();
  await bind(s);
  const go = s.exe.hold('data_write', ((b: Uint8Array) => text(b).includes('"out"')) as never);
  const a = s.command({ k: 'api-unbind', buddy: OLIVE });
  await wait(20);
  assert.strictEqual(s.state.api.bindings.length, 1, 'the row stays while the write is out');
  assert.ok(!said(s).some(e => e.startsWith('unbound')), 'and the app hears nothing yet');
  /* she's no longer the app's to drive, though */
  const before = s.sent.length;
  s.exe.emit('second-launch', { args: ['--api', JSON.stringify({ v: 2, id: 'pose-unbinding', app: 'Familiar', do: 'pose', buddy: OLIVE, pose: 'think' })] });
  await wait(20);
  assert.ok(!s.sent.slice(before).some(m => m.k === 'pose'));
  /* a quit now: the write never lands */
  await s.exe.shell.quit();
  const again = await restarted(s);
  assert.deepStrictEqual(again.state.api.bindings.map(b => b.buddy), [OLIVE], 'what the Manager showed is what came back');
  go();
  void a;
});

test('rule 1: the row changes, the app hears, and the Manager hears done, in that order, once the write lands', async () => {
  const s = await on();
  await bind(s);
  const go = s.exe.hold('data_write', ((b: Uint8Array) => text(b).includes('"out"')) as never);
  let answered = false;
  const a = s.command({ k: 'api-unbind', buddy: OLIVE }).then(x => { answered = true; return x; });
  await wait(20);
  assert.strictEqual(answered, false);
  go();
  assert.ok((await a).ok);
  assert.deepStrictEqual(s.state.api.bindings, []);
  assert.ok(said(s).includes(`unbound ${OLIVE} Antares`));
});

/* Round 2 (Astra): while settings writes kept failing, each Manager toggle kept a waiter for good. */
test('rule 1: every wait for the disk ends: a write that fails answers each change with a failure, and the change is still saved later', async () => {
  const s = await on();
  await bind(s);
  const heal = s.exe.failUntil('data_write', 'disk full', ((b: Uint8Array) => text(b).includes('"out"')) as never);
  for (let i = 0; i < 5; i++) {
    const r = await within(s.command({ k: 'api-scope', app: 'Familiar', scope: 'talk', on: i % 2 === 1 }));
    assert.notStrictEqual(r, 'hung', `toggle ${i} answered`);
    assert.strictEqual((r as { ok: boolean }).ok, false, 'as not saved');
  }
  const u = await within(s.command({ k: 'api-unbind', buddy: OLIVE }));
  assert.notStrictEqual(u, 'hung');
  assert.strictEqual((u as { ok: boolean }).ok, false);
  assert.strictEqual(s.state.api.bindings.length, 1, 'not shown done');
  heal();
  /* the retry timer: the change was never dropped */
  for (let i = 0; i < 5 && s.state.api.bindings.length; i++) { for (const t of s.timers.splice(0)) t.f(); await s.done(); }
  assert.deepStrictEqual(s.state.api.bindings, []);
  assert.deepStrictEqual(settingsNow(s).apiBound, undefined);
});

/* Rule 2, startup writes nothing until it has everything. Round 2 (Sol, Astra): pruning dirtied
   settings before the roster was restored, and a failed listing then saved an empty roster. */
test('rule 2: a listing that fails after the recovery leaves the saved roster and bindings alone; the next try prunes', async () => {
  let lists = 0, prepared = 0;
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE, 'pip'], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }, { app: 'Familiar', label: 'Gone', buddy: 'deleted' }] }));
    e.failUntil('data_list', 'disk busy', ((a: { dir?: string }) => a.dir === 'library' && ++lists >= 2) as never);
    prepared = e.calls.length;
  });
  await wait(5); await s.done();
  const saved = settingsNow(s);
  assert.deepStrictEqual(saved.out, [OLIVE, 'pip'], 'the roster is as it was');
  assert.deepStrictEqual(saved.apiBound!.map(b => b.buddy), [OLIVE, 'deleted'], 'and so are the bindings');
  assert.ok(!s.exe.calls.slice(prepared).some(c => c.cmd === 'data_write' && c.path === 'settings.json'), 'nothing was written');
  lists = -1000; /* the disk is back */
  for (let i = 0; i < 5 && !s.state.ready; i++) { for (const t of s.timers.splice(0)) t.f(); await s.done(); }
  await wait(5); await s.done();
  assert.deepStrictEqual(settingsNow(s).out, [OLIVE, 'pip']);
  assert.deepStrictEqual(settingsNow(s).apiBound!.map(b => b.buddy), [OLIVE], 'the binding to a buddy who isn\'t here goes, once everything is read');
});

/* Round 2 (Astra): settings unread at start, a .buddy opened then could take a deleted buddy's id,
   and pruning on the retry saw her and kept the old binding. */
test('rule 2: a file opened before settings are read waits, so a buddy under a deleted one\'s id is never bound', async () => {
  const GONE = 'cgone0seed';
  const file = write({ ...read(SAMPLE), character: GONE, name: 'Newcomer' });
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Old', buddy: GONE }] }));
    e.failNext('data_read', 'disk busy', ((a: { path?: string }) => a.path === 'settings.json') as never);
  });
  await wait(5); await s.done();
  s.exe.emit('open-file', { name: 'newcomer.buddy', content: file });
  await wait(5); await s.done();
  for (let i = 0; i < 10 && !(s.state.ready && s.state.buddies.some(b => b.id === GONE)); i++) { for (const t of s.timers.splice(0)) t.f(); await s.done(); await wait(2); }
  assert.ok(s.state.ready, 'settings read on the retry');
  assert.ok(s.state.buddies.some(b => b.id === GONE), 'she came in');
  assert.deepStrictEqual(s.state.api.bindings, [], 'with no binding');
  const h = await ask(s, { do: 'hello' }) as { ok: boolean; bindings?: unknown[] };
  assert.deepStrictEqual(h.ok && h.bindings, [], 'and the app is told none');
  assert.deepStrictEqual(settingsNow(s).apiBound, undefined);
});

/* Rule 4, one writer for events files, gated at each write. Round 2 (Sol, Astra): a snapshot queued
   behind one in flight was written during the quit. */
test('rule 4: once quitting, a write waiting behind one in flight never starts', async () => {
  const s = await on();
  await bind(s);
  await ask(s, { do: 'hello' });
  const writes = () => s.exe.calls.filter(c => c.cmd === 'data_write' && (c.path ?? '').includes('api/events')).length;
  const go = s.exe.hold('data_write', ((b: Uint8Array) => text(b).includes('"run"')) as never);
  s.hub.world({ k: 'heard', id: OLIVE, what: 'clicked' });
  await wait(5);
  const before = writes();
  s.hub.world({ k: 'heard', id: OLIVE, what: 'thrown' }); /* waits behind the first */
  await wait(5);
  await s.exe.shell.quit();
  go();
  await wait(20); await s.done();
  assert.strictEqual(writes(), before, 'nothing more started');
});

/* Rule 5, everything that grows has an owner and a cap. Round 2 (Sol): with the log stalled, the
   calls out to it grew with every request let in. */
test('rule 5: with the log stalled, only so many calls are out, whatever gets in; the count is logged once it drains', async () => {
  let out = 0, most = 0;
  const stalled: (() => void)[] = [];
  const s = await setup({}, library, e => ({ shell: { ...e.shell, log: (line: string) => { out++; most = Math.max(most, out); return new Promise<void>(r => { stalled.push(() => { out--; r(); void e.shell.log(line); }); }); } } }));
  await s.command({ k: 'api', on: true });
  await s.launch({ v: 1, id: 'allow-log-xx', app: 'Familiar', do: 'list' });
  await s.command({ k: 'api-answer', app: 'Familiar', allow: true });
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < 40; i++) await s.launch({ v: 2, id: `door-${round}-${i}-xxxx`, app: `Made up ${i}`, do: 'hello' });
    for (let i = 0; i < 25; i++) await s.launch({ v: 2, id: `ok-${round}-${i}-xxxx`, app: 'Familiar', do: 'list' });
    s.clock.t += 61_000;
  }
  assert.ok(most <= LOG_OUT, `${most} log calls out at once`);
  while (stalled.length) { stalled.splice(0).forEach(f => f()); await s.done(); }
  assert.ok(s.exe.calls.some(c => c.cmd === 'log_line' && /log: \d+ lines dropped while the log was behind/.test(JSON.stringify(c.args))), 'then how many went, once');
});

/* Rule 6, parse once. Round 2 (Sol): a second `v` steered a version 2 request to version 1, which
   took it. */
test('rule 6: a key given twice is refused before the version is read, in either version', async () => {
  const s = await on();
  s.sent.length = 0;
  s.exe.emit('second-launch', { args: ['--api', `{"v":2,"id":"twice-v-xxxx","app":"Familiar","do":"say","buddy":"${OLIVE}","text":"Hi","v":1}`] });
  s.exe.emit('second-launch', { args: ['--api', `{"v":1,"id":"twice-text-xxxx","app":"Familiar","do":"say","buddy":"${OLIVE}","text":"Hi","text":"Again"}`] });
  await s.done();
  assert.deepStrictEqual(s.sent.filter(m => m.k === 'say'), [], 'nothing said');
  assert.strictEqual(errorOf(s.replyTo('twice-v-xxxx')), 'bad-request');
  assert.strictEqual(errorOf(s.replyTo('twice-text-xxxx')), 'bad-request');
  assert.strictEqual(s.replyTo('twice-text-xxxx')!.v, 1);
});

/* Rule 7, events files by generation. Round 2 (Sol, Astra): a hello whose write failed still said
   ok, and the old run's file stayed. */
test('rule 7: hello is ok only once this run\'s file is written; one that fails says so, and the next tries again', async () => {
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], api: true, apiApps: [{ name: 'Familiar', allow: true }] }));
    await e.shell.dataWrite(eventsPath('Familiar'), JSON.stringify({ v: 2, run: 'before', first: 1, last: 1, events: [] }));
  });
  await wait(5); await s.done();
  s.exe.failNext('data_write', 'disk full', ((b: Uint8Array) => text(b).includes('"run"')) as never);
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'not-saved');
  const h = await ask(s, { do: 'hello' });
  assert.strictEqual(errorOf(h as never), 'ok');
  assert.ok(events(s) && events(s)!.run !== 'before', 'the file is this run\'s');
});

/* Round 2 (Astra): API off then on, queued: the cleanup ran behind both, saw it on, and kept the old
   files. */
test('rule 7: the API off and on again: every file from before the off goes, and only the new generation\'s stays', async () => {
  const s = await on(['Familiar', 'Other']);
  await bind(s);
  await ask(s, { do: 'hello' }, 'Other');
  const runs = { Familiar: events(s)!.run, Other: events(s, 'Other')!.run };
  const off = s.command({ k: 'api', on: false }), on2 = s.command({ k: 'api', on: true });
  await off; await on2; await wait(5); await s.done();
  for (const app of ['Familiar', 'Other'] as const) {
    const f = events(s, app);
    assert.ok(!f || f.run !== runs[app], `${app}: ${f?.run}`);
  }
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }, 'Other') as never), 'ok');
  assert.notStrictEqual(events(s, 'Other')!.run, runs.Other, 'a hello after starts the new generation');
});

/* Rule 9. Round 2 (Astra): with --buddies and a saved binding, pausing told its app. */
test('rule 9: --buddies has the API off entirely: no events, no bindings touched, both versions not ready', async () => {
  const s = await setup({ args: ['--buddies', '3'] }, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }, { app: 'Familiar', label: 'Gone', buddy: 'deleted' }] }));
  });
  await wait(5); await s.done();
  await s.command({ k: 'pause', on: true });
  await s.command({ k: 'pause', on: false });
  await s.command({ k: 'hide', on: true });
  s.hub.world({ k: 'heard', id: 'b0', what: 'clicked' });
  await s.done();
  assert.ok(!s.exe.calls.some(c => (c.path ?? '').includes('api/events')), 'no events file written');
  assert.strictEqual(errorOf(await ask(s, { do: 'hello' }) as never), 'not-ready');
  assert.strictEqual(errorOf(await s.ask({ do: 'list' }, 'Familiar')), 'not-ready');
  await s.command({ k: 'walk', on: false }); /* anything that saves */
  assert.deepStrictEqual(settingsNow(s).apiBound!.map(b => b.buddy), [OLIVE, 'deleted'], 'bindings kept as they were');
  assert.strictEqual(settingsNow(s).api, true);
});

/* Rule 3, app poses checked when they play: the hub's side. */
test('rule 3: every bind, unbind and switch change gives her a new generation, and each pose carries hers', async () => {
  const s = await on();
  const gens = () => s.sent.filter((m): m is Extract<Message, { k: 'drop' }> => m.k === 'drop' && m.id === OLIVE).map(m => m.gen);
  const poseGen = () => (s.sent.filter((m): m is Extract<Message, { k: 'pose' }> => m.k === 'pose').at(-1))!.gen;
  await bind(s);
  const bound = gens().at(-1)!;
  assert.ok(bound > 0, 'bound: a new generation');
  await ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' });
  assert.strictEqual(poseGen(), bound);
  await s.command({ k: 'api-unbind', buddy: OLIVE });
  const unbound = gens().at(-1)!;
  assert.ok(unbound > bound, 'unbound: another');
  await ask(s, { do: 'pose', buddy: OLIVE, pose: 'wave' });
  assert.strictEqual(poseGen(), unbound, 'a wave from an app she isn\'t bound to carries hers too');
  await s.command({ k: 'api', on: false });
  assert.ok(gens().at(-1)! > unbound, 'the switch off: another, for everyone');
  const off = gens().at(-1)!;
  await s.command({ k: 'api', on: true });
  assert.ok(gens().at(-1)! > off, 'and on');
});

/* Round 4: every path through the rule's one place. */

const settingsWrites = (s: Run) => s.exe.calls.filter(c => c.cmd === 'data_write' && c.path === 'settings.json').length;
const retryAll = async (s: Run) => { for (const t of s.timers.splice(0)) t.f(); await s.done(); await wait(2); await s.done(); };

/* Round 3 (Sol, Astra): settings read, then the recovery and the listing failed; a file opened then
   came in under a deleted buddy's id, its unbind stayed pending, and the retry read the binding back
   from disk with her now in the recovery, so pruning kept it. Rule 2: imports wait for the gate. */
test('rule 2: a file opened while the recovery and listing fail waits for both, so it never inherits a deleted buddy\'s binding', async () => {
  const GONE = 'cgone0seed';
  const file = write({ ...read(SAMPLE), character: GONE, name: 'Newcomer' });
  let lists = 0;
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Old', buddy: GONE }] }));
    e.failUntil('data_list', 'disk busy', ((a: { dir?: string }) => a.dir === 'library' && ++lists <= 2) as never);
  });
  s.exe.emit('open-file', { name: 'newcomer.buddy', content: file });
  await wait(5); await s.done();
  assert.ok(!s.exe.files.has(`library/${GONE}/buddy.json`), 'not in before start-up is complete');
  for (let i = 0; i < 5 && !s.state.buddies.some(b => b.id === GONE); i++) await retryAll(s);
  assert.ok(s.state.buddies.some(b => b.id === GONE), 'then she came in');
  assert.deepStrictEqual(s.state.api.bindings, [], 'with no binding');
  const h = await ask(s, { do: 'hello' }) as { ok: boolean; bindings?: unknown[] };
  assert.deepStrictEqual(h.ok && h.bindings, []);
  assert.strictEqual(settingsNow(s).apiBound, undefined);
});

/* Round 3 (Astra): a buddy who's out couldn't be read for a moment; who's out lost her, and pruning
   an unrelated binding saved that. Rule 2: a listing that can't read a folder never shortens who's out. */
test('rule 2: a folder that can\'t be read for a moment at start-up keeps her copies in who\'s out, whatever is saved', async () => {
  let reads = 0;
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE, 'pip', 'pip'], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Old', buddy: 'cgone0seed' }] }));
    e.failUntil('data_read', 'sharing violation', ((a: { path?: string }) => a.path === 'library/pip/buddy.json' && ++reads <= 1) as never);
  });
  await wait(5); await s.done();
  assert.ok(settingsWrites(s) > 0, 'the pruning was saved');
  assert.deepStrictEqual(settingsNow(s).out, [OLIVE, 'pip', 'pip'], 'with Pip still out');
  assert.strictEqual(settingsNow(s).apiBound, undefined);
});

/* Round 3 (Sol, Astra): the recovery failed but the listing worked, so who's out was restored, and a
   dismiss wrote settings before the recovery had. Rule 2: the saver writes nothing before the gate. */
test('rule 2: nothing is written to settings until start-up is complete, a person\'s change included, which waits', async () => {
  let moves = 0;
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('library/.outgoing/pip/buddy.json', manifest('pip', 'Pip'));
    await e.shell.dataDelete('library/pip/buddy.json');
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE, 'pip'] }));
    e.failUntil('data_move', 'locked', (() => ++moves <= 1) as never);
  });
  const before = settingsWrites(s);
  assert.ok((await s.command({ k: 'dismiss', id: OLIVE })).ok);
  assert.strictEqual(settingsWrites(s), before, 'nothing written yet');
  for (let i = 0; i < 5 && settingsWrites(s) === before; i++) await retryAll(s);
  assert.deepStrictEqual(settingsNow(s).out, ['pip'], 'written once it was complete');
});

/* Round 3 (Astra): the first settings read failed, so start-up never tidied events files: one from a
   removed app stayed. Rule 7: the tidy runs once start-up is complete, whenever that is. */
test('rule 7: old events files go once start-up is complete, even when that\'s on a retry', async () => {
  const old = eventsPath('Removed App');
  let reads = 0;
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite(old, '{"v":2}');
    e.failUntil('data_read', 'sharing violation', ((a: { path?: string }) => a.path === 'settings.json' && ++reads <= 1) as never);
  });
  await wait(5); await s.done();
  assert.ok(s.exe.files.has(old), 'not before');
  for (let i = 0; i < 5 && s.exe.files.has(old); i++) await retryAll(s);
  assert.ok(!s.exe.files.has(old));
});

/* Round 3 (Sol, Astra): the quit listener came after start-up, so a quit during it was missed and
   app-started was written during the quit. Rule 4: the listener comes first. */
test('rule 4: a quit while starting up is heard: no events file is written', async () => {
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }] }));
    const readNow = e.shell.dataRead.bind(e.shell);
    let quit = false;
    e.shell.dataRead = async (p: string) => { if (p === 'settings.json' && !quit) { quit = true; e.emit('quitting', null); } return readNow(p); };
  });
  await wait(5); await s.done();
  assert.ok(!s.exe.calls.some(c => c.cmd === 'data_write' && (c.path ?? '').includes('api/events')), 'nothing written after the quit');
});

/* Round 3 (Sol, Astra): version 1's wave queued in the air carried no generation, so the API off
   didn't stop it. Rule 3: it carries hers, and the API off gives her a new one. */
test('rule 3: version 1\'s wave carries her generation, and the API off moves it on', async () => {
  const s = await on(['Claude Code']);
  s.sent.length = 0;
  assert.strictEqual(errorOf(await s.ask({ do: 'act', buddy: OLIVE, action: 'wave' })), 'ok');
  const wave = s.sent.find((m): m is Extract<Message, { k: 'pose' }> => m.k === 'pose' && m.id === OLIVE);
  assert.ok(wave && typeof wave.gen === 'number', JSON.stringify(s.sent));
  await s.command({ k: 'api', on: false });
  const drop = s.sent.filter((m): m is Extract<Message, { k: 'drop' }> => m.k === 'drop' && m.id === OLIVE).at(-1);
  assert.ok(drop && drop.gen > wave.gen);
});

/* Round 3 (Sol, Astra): readRequest took `v` before it looked for keys given twice, so the last `v`
   chose the handler and its bucket, and a cold start answered not-running. Rule 6. */
test('rule 6: a request with a key twice is version 1\'s to refuse, whatever its `v`s say, and a cold start refuses it too', async () => {
  const s = await on();
  for (const raw of ['{"v":1,"id":"dup-one-xxxx","app":"Familiar","do":"hello","v":2}', '{"v":2,"id":"dup-two-xxxx","app":"Familiar","do":"hello","v":1}']) {
    await s.launch(raw);
    const id = /"id":"([^"]+)"/.exec(raw)![1]!;
    const r = reply(s, id) as unknown as { v: number; error: string };
    assert.deepStrictEqual([r.v, r.error], [1, 'bad-request'], raw);
  }
  const cold = await setup({ args: ['--api', '{"v":2,"id":"dup-cold-xxx","app":"Familiar","do":"hello","v":2}'] }, library);
  const r = JSON.parse(text(cold.exe.files.get(replyPath('dup-cold-xxx'))!)) as { v: number; error: string };
  assert.deepStrictEqual([r.v, r.error], [1, 'bad-request']);
});

/* Round 3 (Sol, Astra): with its events off, hello still said where its file was, which could still be
   on disk if its delete failed. Rule 7: a path only to an app that hears. */
test('rule 7: hello names the events file only while the app hears its events', async () => {
  const s = await on();
  const first = await ask(s, { do: 'hello' }) as { events?: string };
  assert.strictEqual(first.events, eventsPath('Familiar'));
  s.exe.failNext('data_delete', 'locked');
  await s.command({ k: 'api-scope', app: 'Familiar', scope: 'events', on: false });
  const h = await ask(s, { do: 'hello' }) as { ok: boolean; events?: string };
  assert.ok(h.ok);
  assert.ok(!('events' in h), JSON.stringify(h));
});

/* Round 3 (Sol, Astra): with the log stalled, the world's own lines went to the exe outside the gate.
   Rule 5: they go through it, like the hub's. */
test('rule 5: the world\'s lines go through the hub\'s one log gate', async () => {
  const s = await on();
  const go = s.exe.hold('log_line');
  const before = s.exe.calls.filter(c => c.cmd === 'log_line').length;
  for (let i = 0; i < 300; i++) s.hub.world({ k: 'note', text: `rate ticks=${i}` });
  await s.done();
  assert.ok(s.exe.calls.filter(c => c.cmd === 'log_line').length - before <= LOG_OUT, 'never more out than the gate lets');
  go();
  await wait(5); await s.done();
  assert.ok(s.exe.logs.some(l => /rate ticks=/.test(l)), 'and they are logged');
});

/* Round 3 (Astra): Remove took the app off the Manager before it was saved, so a write that failed
   brought it back at the next start. Rule 1: it's refused at once, and shown gone once saved. */
test('rule 1: Remove revokes the app at once, and the Manager shows it gone only once that\'s saved', async () => {
  const s = await on();
  await bind(s);
  const go = s.exe.hold('data_write', ((b: Uint8Array) => text(b).includes('"out"')) as never);
  const removed = s.command({ k: 'api-forget', app: 'Familiar' });
  await wait(5);
  assert.deepStrictEqual(s.state.api.apps.map(a => a.name), ['Familiar'], 'still shown while the write is out');
  assert.strictEqual(s.state.api.bindings.length, 1, 'and its buddy');
  assert.notStrictEqual(errorOf(await within(ask(s, { do: 'pose', buddy: OLIVE, pose: 'think' })) as never), 'ok', 'but it can\'t drive her');
  go();
  assert.ok((await removed).ok);
  assert.deepStrictEqual(s.state.api.apps, []);
  assert.deepStrictEqual(s.state.api.bindings, []);
});

/* Round 3 (Sol, Astra): with --buddies, the Manager still offered Unbind, which changed the saved
   binding. Rule 9: the API section isn't shown, and nothing of it changes settings. */
test('rule 9: with --buddies the Manager shows nothing of the API, and nothing it could send changes it', async () => {
  const s = await setup({ args: ['--buddies', '3'] }, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }] }));
  });
  await wait(5); await s.done();
  assert.strictEqual(s.state.api.live, false);
  for (const c of [{ k: 'api-unbind', buddy: OLIVE }, { k: 'api-forget', app: 'Familiar' }, { k: 'api', on: false }, { k: 'api-badge', buddy: OLIVE, on: false }] as Command[]) await s.command(c);
  await s.command({ k: 'walk', on: false });
  const kept = JSON.parse(text(s.exe.files.get('settings.json')!)) as { api?: boolean; apiApps?: unknown[]; apiBound?: { buddy: string; badge?: boolean }[] };
  assert.deepStrictEqual([kept.api, kept.apiApps?.length, kept.apiBound], [true, 1, [{ app: 'Familiar', label: 'Antares', buddy: OLIVE }]]);
});

/* The lead's condition on rule 2's gate: a folder the listing can't read counts as there for pruning,
   so a binding goes only for a buddy who really has no folder, never for a read that failed. */
test('rule 2: a binding to a buddy whose folder can\'t be read at start-up is kept; one to a buddy with no folder goes', async () => {
  const s = await setup({}, async e => {
    await library(e);
    await e.shell.dataWrite('settings.json', JSON.stringify({ out: [OLIVE, 'pip'], api: true, apiApps: [{ name: 'Familiar', allow: true }], apiBound: [{ app: 'Familiar', label: 'Pip', buddy: 'pip' }, { app: 'Familiar', label: 'Old', buddy: 'cgone0seed' }] }));
    e.failUntil('data_read', 'sharing violation', ((a: { path?: string }) => a.path === 'library/pip/buddy.json') as never);
  });
  await wait(5); await s.done();
  assert.ok(s.state.ready, 'start-up completed, with Pip unreadable');
  assert.deepStrictEqual(settingsNow(s).apiBound!.map(b => b.buddy), ['pip']);
  assert.deepStrictEqual(settingsNow(s).out, [OLIVE, 'pip']);
  assert.strictEqual(s.exe.logs.filter(l => /skipped pip/.test(l)).length, 1, 'said once');
});
