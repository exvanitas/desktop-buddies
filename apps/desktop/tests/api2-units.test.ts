/* The local API, version 2: its small units, each on its own clock. The lease clock, the limits with
   their fair share, the events' numbering and trimming, and the bindings only the person makes. */
import assert from 'node:assert';
import { test } from 'vitest';
import { bindingsIn, bindingsOut, createBindings } from '../src/api2/bindings';
import { createCore, type CoreHost } from '../src/api2/core';
import { EVENT_KEYS, createEvents, eventsName, eventsPath, type EventsFile } from '../src/api2/events';
import { createLeases } from '../src/api2/leases';
import { createLimits } from '../src/api2/limits';
import { LIMITS } from '../src/api2/schema';

test('a lease: at most a minute, renewed by the app that holds her, ended by its time', () => {
  const clock = { t: 0 }, l = createLeases(() => clock.t);
  assert.strictEqual(l.next(), null);
  l.set('App', 'olive', 'think', 20);
  assert.strictEqual(l.next(), 20_000);
  clock.t = 15_000;
  assert.strictEqual(l.renew('other', 'olive'), false, 'only by its own app');
  assert.strictEqual(l.renew('app', 'olive'), true, 'by its name in any case');
  assert.strictEqual(l.next(), 20_000, 'from now, its full length');
  clock.t = 34_999;
  assert.deepStrictEqual(l.expired(), []);
  clock.t = 35_000;
  assert.strictEqual(l.renew('App', 'olive'), false, 'its time is up: nothing brings it back');
  assert.deepStrictEqual(l.expired().map(x => x.buddy), ['olive']);
  assert.strictEqual(l.get('olive'), undefined);
  assert.strictEqual(l.next(), null);
  /* never past the most, whatever it's handed */
  l.set('App', 'pip', 'sit', 600);
  assert.strictEqual(l.next(), LIMITS.leaseMax * 1000);
});

test('a lease renewal is free once in ten seconds, and the pose and app can change under it', () => {
  const clock = { t: 0 }, l = createLeases(() => clock.t);
  l.set('App', 'olive', 'think', 60);
  assert.strictEqual(l.free('olive'), true);
  clock.t = 9_999;
  assert.strictEqual(l.free('olive'), false);
  clock.t = 10_000;
  assert.strictEqual(l.free('olive'), true);
  l.set('App', 'olive', 'sit', 60);
  assert.strictEqual(l.free('olive'), false, 'a new pose from the same app keeps its free clock');
  l.set('Other', 'olive', 'sit', 60);
  assert.strictEqual(l.free('olive'), true, 'another app starts its own');
  assert.strictEqual(l.end('olive')?.app, 'Other');
  assert.strictEqual(l.free('olive'), false);
});

test('limits: per app grows with its buddies, per buddy, and lines a minute', () => {
  const clock = { t: 0 }, lim = createLimits(() => clock.t);
  for (let i = 0; i < LIMITS.perApp; i++) assert.strictEqual(lim.enter('A', 0), true);
  assert.strictEqual(lim.enter('a', 0), false, 'by its name in any case');
  assert.strictEqual(lim.enter('A', 1), true, 'one buddy bound: twice as many');
  clock.t = 60_000;
  assert.strictEqual(lim.enter('A', 0), true, 'a minute later');
  /* a bound buddy has her own */
  clock.t = 120_000;
  for (let i = 0; i < LIMITS.perBuddy; i++) assert.strictEqual(lim.take({ app: 'B', bound: 3, buddy: 'olive' }), null);
  assert.strictEqual(lim.take({ app: 'B', bound: 3, buddy: 'olive' }), 'rate-limited');
  assert.strictEqual(lim.take({ app: 'B', bound: 3, buddy: 'pip' }), null);
  /* lines */
  clock.t = 240_000;
  for (let i = 0; i < LIMITS.lines; i++) assert.strictEqual(lim.take({ app: 'C', bound: 0, line: 'olive' }), null);
  assert.strictEqual(lim.take({ app: 'C', bound: 0, line: 'olive' }), 'rate-limited');
  assert.strictEqual(lim.take({ app: 'C', bound: 0, line: 'pip' }), null, 'each buddy has her own lines');
  assert.strictEqual(lim.take({ app: 'C', bound: 0 }), null, 'and other requests go on');
});

test('limits: made-up names at the door never shut out an app the person allowed', () => {
  const clock = { t: 0 }, lim = createLimits(() => clock.t);
  for (let i = 0; i < LIMITS.all; i++) assert.strictEqual(lim.door(), true);
  assert.strictEqual(lim.door(), false);
  assert.strictEqual(lim.enter('Allowed', 0), true);
});

test('limits: the whole screen\'s lines, and the door for everyone', () => {
  const clock = { t: 0 }, lim = createLimits(() => clock.t);
  let n = 0;
  for (let app = 0; n < LIMITS.screen; app++) for (const b of ['a', 'b', 'c']) if (n < LIMITS.screen && lim.take({ app: `App ${app}`, bound: 0, line: b }) === null) n++;
  assert.strictEqual(lim.take({ app: 'Fresh', bound: 0, line: 'z' }), 'rate-limited', 'the screen has had its lines');
  assert.strictEqual(lim.take({ app: 'Fresh', bound: 0 }), null);
  for (let i = 0; i < LIMITS.all; i++) assert.strictEqual(lim.door(), true);
  assert.strictEqual(lim.door(), false);
  clock.t = 60_000;
  assert.strictEqual(lim.door(), true);
});

test('limits: when several apps are busy, each gets an equal part, split across its buddies', () => {
  const clock = { t: 0 }, lim = createLimits(() => clock.t);
  /* one greedy app with every binding it can have */
  let greedy = 0;
  for (let i = 0; i < 400; i++) if (lim.enter('Greedy', 12) && lim.take({ app: 'Greedy', bound: 12, buddy: `b${i % 12}` }) === null) greedy++;
  assert.strictEqual(greedy, LIMITS.all, 'alone, it gets everyone\'s share');
  /* a second app arrives after the greedy one used all of it: the greedy one is past its half, the
     newcomer gets its half at once */
  assert.strictEqual(lim.share('Polite'), LIMITS.all / 2);
  assert.strictEqual(lim.enter('Greedy', 12), false);
  let polite = 0;
  for (let i = 0; i < 100; i++) if (lim.enter('Polite', 1) && lim.take({ app: 'Polite', bound: 1, buddy: 'olive' }) === null) polite++;
  assert.strictEqual(polite, LIMITS.perBuddy, 'it gets its own, up to its buddy\'s limit');
  /* counters go as they expire */
  clock.t = 120_000;
  assert.strictEqual(lim.size, 0);
});

test('events: numbered per app, the last 256 kept, a new run says so, and a file name nothing can twist', () => {
  const files = new Map<string, EventsFile>(), clock = { t: 5 };
  const ev = createEvents({ wall: () => clock.t, run: 'r1', changed: (app, f) => files.set(app.toLowerCase(), structuredClone(f)) });
  ev.add('Familiar', { e: 'app-started' });
  ev.add('familiar', { e: 'clicked', buddy: 'olive', copy: 0 });
  ev.add('Other', { e: 'paused' });
  assert.deepStrictEqual(files.get('familiar'), { v: 2, run: 'r1.1', first: 1, last: 2, events: [{ n: 1, t: 5, e: 'app-started' }, { n: 2, t: 5, e: 'clicked', buddy: 'olive', copy: 0 }] });
  assert.deepStrictEqual(files.get('other')!.events.map(e => e.n), [1], 'each app counts its own');
  for (let i = 0; i < 300; i++) ev.add('Familiar', { e: 'clicked', buddy: 'olive', copy: 0 });
  const f = files.get('familiar')!;
  assert.strictEqual(f.events.length, 256);
  assert.strictEqual(f.first, 47); assert.strictEqual(f.last, 302);
  assert.deepStrictEqual(f.events.map(e => e.n), Array.from({ length: 256 }, (_, i) => 47 + i), 'in order, with no gaps');
  for (const k of Object.keys(f)) assert.ok((EVENT_KEYS as readonly string[]).includes(k), k);
  /* forgotten: it goes, and if it hears anything again it starts at 1, under a new run */
  const run = f.run;
  ev.forget('FAMILIAR');
  assert.strictEqual(ev.file('Familiar'), null);
  assert.strictEqual(ev.apps, 1);
  ev.add('Familiar', { e: 'paused' });
  assert.strictEqual(files.get('familiar')!.last, 1);
  assert.notStrictEqual(files.get('familiar')!.run, run);
  ev.forgetAll();
  assert.strictEqual(ev.apps, 0);
  /* the file's name */
  assert.strictEqual(eventsName('Familiar'), '66616d696c696172');
  assert.strictEqual(eventsPath('Claude Code'), 'api/events/636c6175646520636f6465.json');
  assert.strictEqual(eventsName('CON'), eventsName('con'));
  for (const app of ['CON', 'nul', 'a.', '..', 'x'.repeat(40)]) assert.ok(/^[0-9a-f]{2,80}$/.test(eventsName(app)), app);
});

test('bindings: one app per buddy, at most twelve an app, and only what the person said', () => {
  const b = createBindings();
  const r = b.bind('Familiar', 'Antares', 'olive')!;
  assert.deepStrictEqual(r, { added: { app: 'Familiar', label: 'Antares', buddy: 'olive', badge: true }, lost: [] });
  assert.strictEqual(b.owner('olive')?.app, 'Familiar');
  assert.ok(b.mine('familiar', 'olive'), 'by its name in any case');
  assert.ok(!b.mine('Other', 'olive'));
  /* another app gets her: the first loses her, and is said */
  const moved = b.bind('Other', 'Helper', 'olive')!;
  assert.deepStrictEqual(moved.lost, [{ app: 'Familiar', label: 'Antares', buddy: 'olive', badge: true }]);
  assert.deepStrictEqual(b.of('Familiar'), []);
  /* the same label again names another buddy: the one it had is freed */
  b.bind('Other', 'Helper', 'pip');
  assert.deepStrictEqual(b.list.map(x => x.buddy), ['pip']);
  /* rebinding her to her own app keeps her badge */
  b.badge('pip', false);
  b.bind('Other', 'Renamed', 'pip');
  assert.deepStrictEqual(b.list, [{ app: 'Other', label: 'Renamed', buddy: 'pip', badge: false }]);
  /* twelve */
  for (let i = 0; i < LIMITS.bindings - 1; i++) assert.ok(b.bind('Other', `L${i}`, `b${i}`));
  assert.strictEqual(b.bind('Other', 'One more', 'zz'), null);
  assert.strictEqual(b.of('Other').length, LIMITS.bindings);
  assert.deepStrictEqual(b.forget('other').length, LIMITS.bindings);
  assert.deepStrictEqual(b.list, []);
});

test('bind questions: one per app and label, at most three waiting, answered once', () => {
  const b = createBindings();
  assert.strictEqual(b.ask({ ask: 'q1', app: 'A', label: 'One' }), 'added');
  assert.strictEqual(b.ask({ ask: 'q2', app: 'a', label: 'one', buddy: 'x' }), 'asked', 'the same question, waiting already');
  assert.strictEqual(b.ask({ ask: 'q3', app: 'A', label: 'Two' }), 'added');
  assert.strictEqual(b.ask({ ask: 'q4', app: 'B', label: 'One' }), 'added');
  assert.strictEqual(b.ask({ ask: 'q5', app: 'C', label: 'One' }), 'busy');
  assert.strictEqual(b.asks.length, 3);
  assert.strictEqual(b.take('q2'), undefined, 'only by the id of the question that waits');
  assert.deepStrictEqual(b.take('q1'), { ask: 'q1', app: 'A', label: 'One' });
  assert.strictEqual(b.take('q1'), undefined, 'once');
  assert.strictEqual(b.ask({ ask: 'q6', app: 'A', label: 'One' }), 'added', 'asked again, a new question');
  assert.strictEqual(b.take('q1'), undefined, 'an answer to the old one is no answer to it');
  assert.deepStrictEqual(b.dropAsks('A').map(a => a.label), ['Two', 'One']);
  assert.deepStrictEqual(b.dropAsks().map(a => a.app), ['B']);
});

test('bindings in settings.json: each one checked, the badge kept only when off', () => {
  const read = bindingsIn([
    { app: 'Familiar', label: 'Antares', buddy: 'olive' },
    { app: 'Familiar', label: 'Vega', buddy: 'pip', badge: false },
    { app: 'Other', label: 'Twin', buddy: 'olive' }, /* she's bound already */
    { app: 'familiar', label: 'antares', buddy: 'sprout' }, /* the label is */
    { app: 'bad/app', label: 'X', buddy: 'y' }, { app: 'A', label: '', buddy: 'y' }, { app: 'A', label: 'X', buddy: '../y' }, 7, null,
    ...Array.from({ length: 14 }, (_, i) => ({ app: 'Many', label: `L${i}`, buddy: `m${i}` }))
  ]);
  assert.deepStrictEqual(read.slice(0, 2), [{ app: 'Familiar', label: 'Antares', buddy: 'olive', badge: true }, { app: 'Familiar', label: 'Vega', buddy: 'pip', badge: false }]);
  assert.strictEqual(read.filter(b => b.app === 'Many').length, LIMITS.bindings);
  assert.strictEqual(read.length, 2 + LIMITS.bindings);
  assert.deepStrictEqual(bindingsOut(read.slice(0, 2)), [{ app: 'Familiar', label: 'Antares', buddy: 'olive' }, { app: 'Familiar', label: 'Vega', buddy: 'pip', badge: false }]);
  assert.deepStrictEqual(bindingsIn('nope'), []);
  assert.deepStrictEqual(bindingsIn(undefined), []);
});

/* The core on a host of its own: two buddies bound to Familiar, with timers that fire as the clock
   passes them. `cancel`: whether the host can call a timer off. */
function coreOn(cancel: boolean) {
  const clock = { t: 1_000_000 }, timers: { at: number; f: () => void; off: boolean }[] = [];
  const buddies = ['olive', 'pip'].map(id => ({ id, name: id, copies: 1, poses: ['think', 'sit'], wave: true }));
  const bindings = createBindings(buddies.map((b, i) => ({ app: 'Familiar', label: `L${i}`, buddy: b.id, badge: true })));
  const events = createEvents({ wall: () => clock.t, run: 'r', changed() {} });
  const host: CoreHost = {
    now: () => clock.t, note() {},
    after: (ms, f) => { const t = { at: clock.t + ms, f, off: false }; timers.push(t); return cancel ? () => { t.off = true; } : undefined; },
    on: () => true, ready: () => true, paused: () => false, hidden: () => false, consent: () => 'allow', name: a => a, ask: () => 'asked',
    scopes: () => ({ talk: true, events: true, bind: true }), buddies: () => buddies,
    play() {}, hold() {}, drop() {}, say() {}, unsay() {}, where: async () => new Map(), nonce: () => 'b1', asked() {}, saved: async () => {}, cleared() {}
  };
  const core = createCore(host, bindings, events);
  let n = 0;
  const ask = (body: object) => core.handle(JSON.stringify({ v: 2, id: `req-${++n}-abcd`, app: 'Familiar', ...body }));
  /* Time passes, and every timer due in it fires, in order. */
  const run = (ms: number) => {
    const end = clock.t + ms;
    for (;;) {
      const due = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      clock.t = Math.max(clock.t, due.at);
      timers.splice(timers.indexOf(due), 1);
      if (!due.off) due.f();
    }
    clock.t = end;
  };
  return { core, ask, run, pending: () => timers.filter(t => !t.off).length, events };
}

test('one lease timer however leases come and go: a sooner one replaces it, and a replaced one does nothing', async () => {
  for (const cancel of [true, false]) {
    const c = coreOn(cancel);
    assert.strictEqual((await c.ask({ do: 'hold', buddy: 'olive', pose: 'think', lease: 60 }))?.ok, true);
    let most = 0;
    for (let i = 0; i < 30; i++) {
      assert.strictEqual((await c.ask({ do: 'hold', buddy: 'pip', pose: 'sit', lease: 5 }))?.ok, true);
      most = Math.max(most, c.pending());
      c.run(5_500);
      assert.strictEqual((await c.ask({ do: 'hold', buddy: 'olive', pose: 'think', lease: 60 }))?.ok, true, 'renewed');
      most = Math.max(most, c.pending());
    }
    /* Without a way to call one off, a replaced timer still waits out its minute at most, but does
       nothing then and never sets another: never more than a minute's worth, however long it goes on. */
    assert.ok(most <= (cancel ? 1 : Math.ceil(60_000 / 5_500) + 1), `${most} timers waiting, cancel ${cancel}`);
    assert.strictEqual(c.events.file('Familiar')!.events.filter(e => e.e === 'hold-ended').length, 30, 'each short lease ended on time');
    c.run(61_000);
    assert.strictEqual(c.core.armedAt(), null);
    assert.strictEqual(c.pending(), 0);
  }
});

test('a line refused for any reason costs the screen nothing', async () => {
  const c = coreOn(true);
  for (let i = 0; i < 40; i++) assert.strictEqual((await c.ask({ do: 'say', buddy: `nobody${i}`, text: `Hi ${i}` }))?.ok, false);
  assert.strictEqual(c.core.limits.check({ app: 'Other', bound: 0, line: 'olive' }), null, 'the screen still has room');
  assert.strictEqual((await c.ask({ do: 'say', buddy: 'olive', text: 'Hi' }))?.ok, true);
});
