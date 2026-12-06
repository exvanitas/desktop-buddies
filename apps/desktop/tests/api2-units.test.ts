/* The local API, version 2: its small units, each on its own clock. The lease clock, the limits with
   their fair share, the events' numbering and trimming, and the bindings only the person makes. */
import assert from 'node:assert';
import { test } from 'vitest';
import { bindingsIn, bindingsOut, createBindings } from '../src/api2/bindings';
import { createCore, type CoreHost } from '../src/api2/core';
import { EVENT_KEYS, createEvents, eventsName, eventsPath, type EventsFile } from '../src/api2/events';
import { createLeases } from '../src/api2/leases';
import { createLimits } from '../src/api2/limits';
import { createLatest } from '../src/api2/road-a';
import { LIMITS } from '../src/api2/schema';
import { createLogGate } from '../src/log-gate';
import { createSaver } from '../src/saver';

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
  for (let i = 0; i < LIMITS.door; i++) assert.strictEqual(lim.door(), true);
  assert.strictEqual(lim.door(), false);
  assert.strictEqual(lim.enter('Allowed', 0), true);
});

/* Round 3 (Sol): after 180 from allowed apps the door let in 180 more, and free renewals drew from
   nothing. Rule 8: one bucket for every request, whoever sends it. */
test('rule 8: the door and free renewals draw from everyone\'s one bucket: together, never more than it', () => {
  const clock = { t: 0 }, lim = createLimits(() => clock.t);
  let all = 0;
  for (let i = 0; i < 400; i++) if (lim.enter(`App ${i % 6}`, 12)) all++;
  for (let i = 0; i < 400; i++) if (lim.door()) all++;
  for (let i = 0; i < 400; i++) if (lim.renew()) all++;
  assert.strictEqual(all, LIMITS.all);
  /* the door first: it takes only its part, and the rest is still there for allowed apps */
  clock.t = 60_000;
  let door = 0, apps = 0;
  for (let i = 0; i < 400; i++) if (lim.door()) door++;
  for (let i = 0; i < 400; i++) if (lim.enter(`App ${i % 6}`, 12)) apps++;
  assert.strictEqual(door, LIMITS.door);
  assert.strictEqual(apps, LIMITS.all - LIMITS.door);
  assert.strictEqual(lim.renew(), false, 'a renewal too, once the bucket is empty');
});

test('limits: the whole screen\'s lines, and the door for everyone', () => {
  const clock = { t: 0 }, lim = createLimits(() => clock.t);
  let n = 0;
  for (let app = 0; n < LIMITS.screen; app++) for (const b of ['a', 'b', 'c']) if (n < LIMITS.screen && lim.take({ app: `App ${app}`, bound: 0, line: b }) === null) n++;
  assert.strictEqual(lim.take({ app: 'Fresh', bound: 0, line: 'z' }), 'rate-limited', 'the screen has had its lines');
  assert.strictEqual(lim.take({ app: 'Fresh', bound: 0 }), null);
  for (let i = 0; i < LIMITS.door; i++) assert.strictEqual(lim.door(), true);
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
  /* a second app arrives: its part is half, but everyone's bucket is empty, so nothing more this window */
  assert.strictEqual(lim.share('Polite'), LIMITS.all / 2);
  assert.strictEqual(lim.enter('Polite', 1), false, 'everyone together never passes the limit');
  /* the next window: each gets its part, the newcomer up to its buddy's limit */
  clock.t = 60_000;
  let polite = 0;
  for (let i = 0; i < 100; i++) if (lim.enter('Polite', 1) && lim.take({ app: 'Polite', bound: 1, buddy: 'olive' }) === null) polite++;
  assert.strictEqual(polite, LIMITS.perBuddy, 'it gets its own, up to its buddy\'s limit');
  greedy = 0;
  for (let i = 0; i < 400; i++) if (lim.enter('Greedy', 12) && lim.take({ app: 'Greedy', bound: 12, buddy: `b${i % 12}` }) === null) greedy++;
  assert.strictEqual(greedy, LIMITS.all / 2, 'the greedy one gets its half');
  /* counters go as they expire */
  clock.t = 180_000;
  assert.strictEqual(lim.size, 0);
});

/* Round 2 (Astra): one bound app used 180 requests, and a second could at once use 90 more. */
test('everyone\'s limit is one bucket: however apps come and go, together they never pass it in a window', () => {
  const clock = { t: 0 }, lim = createLimits(() => clock.t);
  let all = 0;
  for (let i = 0; i < 400; i++) if (lim.enter('First', 12)) all++;
  for (const app of ['Second', 'Third', 'Fourth']) for (let i = 0; i < 400; i++) if (lim.enter(app, 12)) all++;
  assert.strictEqual(all, LIMITS.all);
  /* spread over the window, in any order: still never more */
  const lim2 = createLimits(() => clock.t);
  let spread = 0;
  for (let t = 0; t < 60_000; t += 100) { clock.t = 120_000 + t; for (const app of ['A', 'B', 'C', 'D', 'E']) if (lim2.enter(app, 12)) spread++; }
  assert.ok(spread <= LIMITS.all, `${spread} let in in one window`);
});

test('events: numbered per app, the last 256 kept, a new run says so, and a file name nothing can twist', () => {
  const files = new Map<string, EventsFile>(), clock = { t: 5 };
  const ev = createEvents({ wall: () => clock.t, run: 'r1', changed: async (app, f) => { files.set(app.toLowerCase(), structuredClone(f)); return true; } });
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
  /* each change, as a settings write that worked */
  const save = () => b.begin().commit();
  const r = b.bind('Familiar', 'Antares', 'olive')!;
  assert.deepStrictEqual(r, { added: { app: 'Familiar', label: 'Antares', buddy: 'olive', badge: true }, lost: [] });
  save();
  assert.strictEqual(b.owner('olive')?.app, 'Familiar');
  assert.ok(b.mine('familiar', 'olive'), 'by its name in any case');
  assert.ok(!b.mine('Other', 'olive'));
  /* another app gets her: the first loses her, and is said */
  const moved = b.bind('Other', 'Helper', 'olive')!;
  assert.deepStrictEqual(moved.lost, [{ app: 'Familiar', label: 'Antares', buddy: 'olive', badge: true }]);
  assert.deepStrictEqual(b.of('Familiar'), [], 'lost at once, before it\'s saved');
  save();
  /* the same label again names another buddy: the one it had is freed */
  b.bind('Other', 'Helper', 'pip'); save();
  assert.deepStrictEqual(b.list.map(x => x.buddy), ['pip']);
  /* rebinding her to her own app keeps her badge */
  b.badge('pip', false); save();
  b.bind('Other', 'Renamed', 'pip'); save();
  assert.deepStrictEqual(b.list, [{ app: 'Other', label: 'Renamed', buddy: 'pip', badge: false }]);
  /* twelve, counted on what's wanted, saved or not */
  for (let i = 0; i < LIMITS.bindings - 1; i++) assert.ok(b.bind('Other', `L${i}`, `b${i}`));
  assert.strictEqual(b.bind('Other', 'One more', 'zz'), null);
  save();
  assert.strictEqual(b.of('Other').length, LIMITS.bindings);
  assert.deepStrictEqual(b.forget('other').length, LIMITS.bindings);
  assert.deepStrictEqual(b.list, [], 'gone at once');
  assert.strictEqual(b.saved.bound.length, LIMITS.bindings, 'and on disk once it\'s written');
  save();
  assert.deepStrictEqual(b.saved.bound, []);
});

/* Rule 1: nothing visible before it's saved. */
test('bindings: a grant waits for the disk, taking one away holds at once, and what\'s shown is what\'s saved', () => {
  const b = createBindings([], true), saved = () => b.saved.bound.map(x => x.buddy);
  b.bind('Familiar', 'Antares', 'olive');
  assert.strictEqual(b.mine('Familiar', 'olive'), undefined, 'not in effect before it\'s saved');
  assert.deepStrictEqual(saved(), []);
  const w = b.begin();
  assert.deepStrictEqual(w.kept.bound.map(x => x.buddy), ['olive'], 'the write holds it');
  /* a change while the write is out goes in the next */
  b.unbind('olive');
  w.commit();
  assert.deepStrictEqual(saved(), ['olive'], 'saved as that write held it');
  assert.strictEqual(b.mine('Familiar', 'olive'), undefined, 'and the unbind waiting holds already');
  assert.strictEqual(b.pending, 1);
  /* a write that fails: nothing commits, the change stays for the next */
  const failed = b.begin();
  void failed;
  assert.strictEqual(b.pending, 1);
  b.begin().commit();
  assert.deepStrictEqual(saved(), []);
  assert.strictEqual(b.pending, 0);
  /* the switch: off holds at once, on once saved */
  b.switch(false);
  assert.strictEqual(b.on, false);
  assert.strictEqual(b.saved.on, true);
  b.begin().commit();
  b.switch(true);
  assert.strictEqual(b.on, false, 'on waits for the disk');
  b.begin().commit();
  assert.strictEqual(b.on, true);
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
  const bindings = createBindings(buddies.map((b, i) => ({ app: 'Familiar', label: `L${i}`, buddy: b.id, badge: true })), true);
  const events = createEvents({ wall: () => clock.t, run: 'r', changed: async () => true });
  /* What the core said and asked of the world, in order. */
  const seen: string[] = [];
  const host: CoreHost = {
    now: () => clock.t, note: l => { seen.push(`note ${l}`); },
    after: (ms, f) => { const t = { at: clock.t + ms, f, off: false }; timers.push(t); return cancel ? () => { t.off = true; } : undefined; },
    live: () => true, ready: () => true, paused: () => false, hidden: () => false, consent: () => 'allow', name: a => a, ask: () => 'asked',
    scopes: () => ({ talk: true, events: true, bind: true }), buddies: () => buddies,
    play() {}, hold: (b, pose) => { seen.push(`hold ${b} ${pose}`); }, drop() {}, say() {}, unsay() {}, where: async () => new Map(), nonce: () => 'b1', asked() {}, saved: async () => true, shown() {}, cleared() {}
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
  return { core, ask, run, pending: () => timers.filter(t => !t.off).length, events, seen, clock };
}

/* Round 4's Windows run: a lease that ran out ended her hold by a loop of its own, which logged
   nothing, so the check for what's drawn after the expiry never found its line. Every hold ending
   goes through one place: logged, then she lets go, then the app hears. */
test('every way a hold ends, its lease running out included, is logged before she lets go', async () => {
  const c = coreOn(true);
  const ended = () => c.seen.filter(l => /a hold ended|hold \w+ null/.test(l));
  /* its lease runs out, on the timer */
  assert.strictEqual((await c.ask({ do: 'hold', buddy: 'olive', pose: 'think', lease: 5 }))?.ok, true);
  c.seen.length = 0;
  c.run(6_000);
  assert.deepStrictEqual(ended(), ['note api 2: a hold ended: lease', 'hold olive null']);
  /* its lease runs out, and a request gets there before the timer */
  assert.strictEqual((await c.ask({ do: 'hold', buddy: 'pip', pose: 'sit', lease: 5 }))?.ok, true);
  c.seen.length = 0;
  c.clock.t += 6_000;
  await c.ask({ do: 'list' });
  assert.deepStrictEqual(ended(), ['note api 2: a hold ended: lease', 'hold pip null']);
  /* the app lets go, and the person picks her up */
  await c.ask({ do: 'hold', buddy: 'olive', pose: 'think', lease: 30 });
  c.seen.length = 0;
  await c.ask({ do: 'release', buddy: 'olive' });
  await c.ask({ do: 'hold', buddy: 'pip', pose: 'sit', lease: 30 });
  c.core.heard('pip~0', 'picked-up');
  assert.deepStrictEqual(ended(), ['note api 2: a hold ended: released', 'hold olive null', 'note api 2: a hold ended: person', 'hold pip null']);
  /* and the app heard each, with why */
  assert.deepStrictEqual(c.events.file('Familiar')!.events.filter(e => e.e === 'hold-ended').map(e => `${e.buddy} ${e.why}`), ['olive lease', 'pip lease', 'olive released', 'pip person']);
});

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

/* Round 3: the rules, each on its own unit. */

test('rule 1, the saver: one write at a time, changes made meanwhile together in the next, and every wait ends', async () => {
  let writes = 0, fail = false;
  const gates: (() => void)[] = [];
  const saver = createSaver(() => { writes++; return new Promise<void>((ok, no) => { gates.push(() => fail ? no(new Error('disk full')) : ok()); }); });
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  const g1 = saver.change();
  const first = saver.save(), w1 = saver.settled(g1);
  await flush();
  assert.strictEqual(writes, 1);
  const g2 = saver.change(), g3 = saver.change();
  const second = saver.save(), third = saver.save(), w3 = saver.settled(g3);
  await flush();
  assert.strictEqual(writes, 1, 'never two out');
  gates.shift()!();
  assert.strictEqual(await w1, true);
  await first; await flush();
  assert.strictEqual(writes, 2, 'one more write, for both changes made meanwhile');
  fail = true;
  gates.shift()!();
  await assert.rejects(second);
  await assert.rejects(third, 'one asked for meanwhile had that write as its own');
  assert.strictEqual(await w3, false, 'a write that fails ends its waits, with no');
  assert.strictEqual(await saver.settled(g2), false, 'and a wait after that ends at once');
  assert.strictEqual(saver.due, true, 'the changes are still due');
  fail = false;
  const again = saver.save(); await flush();
  gates.shift()!();
  await again;
  assert.strictEqual(saver.due, false);
  assert.strictEqual(await saver.settled(g3), true);
  assert.strictEqual(saver.waiting, 0);
});

test('rule 5, the log gate: only so many calls out, the rest dropped and counted, and the count logged once it drains', async () => {
  const out: { line: string; done: () => void }[] = [];
  const gate = createLogGate(line => new Promise<void>(r => { out.push({ line, done: r }); }), 4);
  for (let i = 0; i < 50; i++) gate.note(`line ${i}`);
  assert.strictEqual(gate.out, 4);
  assert.strictEqual(gate.dropped, 46);
  while (out.length) { out.splice(0).forEach(x => x.done()); for (let i = 0; i < 10; i++) await Promise.resolve(); }
  assert.strictEqual(gate.dropped, 0);
  assert.strictEqual(gate.out, 0);
});

test('rule 5, the log gate: a log that throws or fails still counts as back', async () => {
  const gate = createLogGate(line => { if (line.includes('throw')) throw new Error('x'); return Promise.reject(new Error('y')); }, 2);
  gate.note('throw'); gate.note('fail');
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.strictEqual(gate.out, 0);
});

test('rule 4, the one events writer: what\'s gated is each write as it starts, so a write queued before the quit never starts after it', async () => {
  const calls: string[] = [];
  let stopped = false, release = () => {};
  const shell = {
    dataWrite: (p: string, b: string) => { calls.push(`write ${p} ${b}`); return new Promise<void>(r => { release = r; }); },
    dataDelete: async (p: string) => { calls.push(`delete ${p}`); }
  };
  const latest = createLatest({ shell: shell as never, note() {}, stopped: () => stopped });
  const a = latest.write('api/events/x.json', 'one'), b = latest.write('api/events/x.json', 'two');
  for (let i = 0; i < 5; i++) await Promise.resolve();
  stopped = true;
  release();
  assert.strictEqual(await a, true);
  assert.strictEqual(await b, false, 'never started, so never said done');
  await latest.settled;
  assert.deepStrictEqual(calls, ['write api/events/x.json one']);
});

test('rule 7, the one events writer says whether what was asked for happened: a newer write of the same carries over, a delete doesn\'t', async () => {
  const calls: string[] = [];
  let release = () => {};
  const shell = { dataWrite: (p: string, b: string) => { calls.push(`write ${b}`); return new Promise<void>(r => { release = r; }); }, dataDelete: async () => { calls.push('delete'); } };
  const latest = createLatest({ shell: shell as never, note() {}, stopped: () => false });
  const first = latest.write('p', 'one');
  for (let i = 0; i < 5; i++) await Promise.resolve();
  const older = latest.write('p', 'two');
  const newer = latest.write('p', 'three'), gone = latest.remove('q');
  assert.strictEqual(await older, null, 'replaced before it started: told so at once, while the first is still out');
  release();
  for (let i = 0; i < 5; i++) await Promise.resolve();
  release();
  assert.deepStrictEqual(await Promise.all([first, newer, gone]), [true, true, true]);
  assert.deepStrictEqual(calls, ['write one', 'delete', 'write three']);
  const busy = latest.write('p', 'four');
  for (let i = 0; i < 5; i++) await Promise.resolve();
  const w = latest.write('p', 'five'), d = latest.remove('p');
  release();
  assert.strictEqual(await busy, true);
  assert.strictEqual(await w, false, 'a write a delete replaced never happened');
  assert.strictEqual(await d, true);
});

/* Round 3 (Sol, Astra): with one write stalled, every snapshot after it kept its caller waiting, so
   clicks and hellos grew a list without end. Rule 5: only the newest is held. */
test('rule 5, the one events writer: with a write stalled, only the newest waiting is held, however many come', async () => {
  const shell = { dataWrite: () => new Promise<void>(() => {}), dataDelete: async () => {} };
  const latest = createLatest({ shell: shell as never, note() {}, stopped: () => false });
  void latest.write('p', 'stalled');
  for (let i = 0; i < 5; i++) await Promise.resolve();
  let answered = 0;
  for (let i = 0; i < 1000; i++) void latest.write('p', `n${i}`).then(r => { if (r === null) answered++; });
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.strictEqual(answered, 999, 'every one replaced heard so at once');
  assert.strictEqual(latest.waiting, 1);
});

/* Round 3 (Sol): the API off and on, and the new generation's write replaced the old file's delete;
   when that write failed, the old file stayed. Rule 7: a write that replaces a delete still clears. */
test('rule 7, the one events writer: a write that replaced a delete and fails deletes the file instead, and a delete that fails is tried again', async () => {
  const calls: string[] = [], timers: { ms: number; f: () => void }[] = [];
  let release = () => {}, failWrite = true, failDelete = 1;
  const shell = {
    dataWrite: (_: string, b: string) => { calls.push(`write ${b}`); if (b === 'held') return new Promise<void>(r => { release = r; }); return failWrite ? Promise.reject(new Error('disk full')) : Promise.resolve(); },
    dataDelete: async () => { calls.push('delete'); if (failDelete-- > 0) throw new Error('locked'); }
  };
  const notes: string[] = [];
  const latest = createLatest({ shell: shell as never, note: l => notes.push(l), stopped: () => false, after: (ms, f) => { timers.push({ ms, f }); } });
  void latest.write('p', 'held');
  for (let i = 0; i < 5; i++) await Promise.resolve();
  void latest.remove('p');
  const fresh = latest.write('p', 'new generation');
  release();
  assert.strictEqual(await fresh, false);
  await latest.settled;
  assert.deepStrictEqual(calls, ['write held', 'write new generation', 'delete'], 'the write failed, so the file goes');
  assert.ok(notes.some(l => /couldn't delete events, trying again/.test(l)), 'the delete failed too, and says so');
  assert.strictEqual(timers.length, 1);
  timers.shift()!.f();
  await latest.settled;
  assert.deepStrictEqual(calls.slice(3), ['delete'], 'tried again');
  /* a retry never deletes what was written since */
  failDelete = 1; failWrite = false;
  await latest.remove('q');
  await latest.write('q', 'newer');
  timers.shift()!.f();
  await latest.settled;
  assert.deepStrictEqual(calls.slice(-2), ['delete', 'write newer']);
  assert.strictEqual(timers.length, 0);
});

test('rule 7, events by generation: a log is written only once a file of its own is on disk, and open tries again until it is', async () => {
  let ok = false;
  const ev = createEvents({ wall: () => 1, run: 'r', changed: async () => ok });
  assert.strictEqual(await ev.open('Familiar'), false, 'its write failed');
  assert.strictEqual(await ev.open('Familiar'), false, 'tried again, failed again');
  ok = true;
  assert.strictEqual(await ev.open('Familiar'), true);
  ok = false;
  assert.strictEqual(await ev.open('Familiar'), true, 'written once is enough: the file on disk is this generation\'s');
  /* cleared: a new generation, not written yet */
  assert.deepStrictEqual(ev.forgetAll(), ['familiar']);
  assert.deepStrictEqual(ev.keys, []);
  assert.strictEqual(await ev.open('Familiar'), false);
  assert.notStrictEqual(ev.file('Familiar')!.run, 'r.1');
});

/* Round 3 (Sol, Astra): while settings writes failed, every bind and unbind added a change to a list
   only a write that worked trimmed. Rule 5: what's pending is each buddy's latest, never a list. */
test('rule 5, bindings: however many changes wait for a write that keeps failing, what\'s pending is only what differs', () => {
  const b = createBindings([], true);
  for (let i = 0; i < 1000; i++) {
    b.bind('Familiar', 'Antares', 'olive');
    b.unbind('olive');
    b.bind('Familiar', 'Pip', i % 2 ? 'pip' : 'olive');
    b.begin(); /* a write starts, and fails: no commit */
  }
  assert.ok(b.pending <= 2, `${b.pending} pending`);
  b.begin().commit();
  assert.strictEqual(b.pending, 0);
  assert.deepStrictEqual(b.saved.bound.map(x => [x.label, x.buddy]), [['Pip', 'pip']]);
});

/* Rule 2's gate, on the saver: before start-up is complete it writes nothing, and keeps every change. */
test('rule 2, the saver: nothing is written before it may be, every wait ends, and the changes go in the first write that can', async () => {
  let open = false, writes = 0;
  const saver = createSaver(async () => { writes++; }, () => open);
  const g = saver.change();
  await assert.rejects(saver.save());
  assert.strictEqual(writes, 0);
  assert.strictEqual(await saver.settled(g), false, 'the wait ends, with no');
  assert.strictEqual(saver.due, true);
  open = true;
  await saver.save();
  assert.strictEqual(writes, 1);
  assert.strictEqual(await saver.settled(g), true);
});
