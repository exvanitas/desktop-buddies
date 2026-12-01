/* Every sequence of up to seven events through vetting's state machine (vetting.ts), with simulated
   decoders that follow the gate's rules (gate.ts) and a disk whose every read, write and delete is an
   event of its own, so a quit can land between any two of them. After each event:
     - bytes turned off (failed, on disk) are never decoded;
     - bytes whose decode never ended are never decoded again, unless the person asked to try again;
     - nothing is turned off unless a decode of it never ended (crashed, or cut short by the hub);
     - bytes passed on disk are never sent for vetting again;
     - a pose plays only once a page has really played its bytes, this run or one before;
   and every sequence ends with each wanted AVIF passed, failed or left out, never stuck while a page
   could be asked. The events: the hub (re)starting, which is a quit at whatever step it comes; the next
   disk step; a failed read, a failed write, a failed marker; a pose wanted; a decode that plays, that
   doesn't, or that never ends; the hub closing a page; a restart with a late answer from the run
   before; a pose's bytes changing; two poses sharing one AVIF; a page that can't draw a pose; Try again.
   Two deliberately wrong rules are caught: markers deleted before their failure is written, and passes
   forgotten. */
import assert from 'node:assert';
import { test } from 'vitest';
import { avifName, initial, markerOf, step, type Effect, type Event, type State } from '../src/vetting';

const EVENTS = ['start', 'io', 'readFails', 'writeFails', 'markFails', 'ask', 'pass', 'fail', 'never', 'closed', 'restartLate', 'bytesChange', 'share', 'broken', 'retry'] as const;
type Ev = (typeof EVENTS)[number];
type Wrong = false | 'clearFirst' | 'forgetPasses';

interface World {
  disk: { text: string | null; markers: Record<string, string> };
  readFails: boolean; writeFails: boolean; markFails: boolean;
  s: State | null; runs: number; io: Effect[];
  out: { run: string; page: number; src: string; ask: string; marked: boolean } | null;
  alive: number[]; version: number; wanted: string[];
  played: string[]; /* names a page really played */
  crashed: string[]; /* names a decode of which never ended, and not retried since */
  everCrashed: string[];
}
const fresh = (): World => ({ disk: { text: null, markers: {} }, readFails: false, writeFails: false, markFails: false, s: null, runs: 0, io: [], out: null, alive: [1, 2], version: 0, wanted: [], played: [], crashed: [], everCrashed: [] });
const walkSrc = (w: World) => `library/c/${String(w.version).padStart(32, '0')}.avif`;
const onDisk = (w: World) => (w.disk.text ? JSON.parse(w.disk.text) : { failed: [], passed: [] }) as { failed: string[]; passed: string[] };

function run(w: World, wrong: Wrong, violations: string[]) {
  const opts = wrong ? { [wrong]: true } : {};
  function feed(e: Event) { exec(step(w.s!, e, opts)); }
  function exec(effects: Effect[]) {
    for (const x of effects) {
      if (x.k === 'read' || x.k === 'write' || x.k === 'clear') w.io.push(x);
      /* a failed read is tried again by itself, as createVetting does after REREAD_MS */
      else if (x.k === 'reread') { w.s!.phase = 'reading'; w.io.push({ k: 'read' }); }
      else if (x.k === 'ask') {
        const name = avifName(x.src), d = onDisk(w);
        if (d.passed.includes(name)) violations.push(`asked about ${name} again, after it passed`);
        /* the page's gate: refused if turned off (on disk, or a marker), else its marker, else nothing */
        if (d.failed.includes(name) || Object.values(w.disk.markers).includes(name)) { feed({ ...x, k: 'answer', ok: false, hash: name, why: 'turned off' }); continue; }
        if (w.markFails) { w.markFails = false; feed({ ...x, k: 'answer', ok: false, why: 'no marker' }); continue; }
        if (w.crashed.includes(name)) violations.push(`decoded ${name} again after a decode of it never ended`);
        w.disk.markers[markerOf(x.page)] = name;
        w.out = { run: x.run, page: x.page, src: x.src, ask: x.ask, marked: true };
      }
    }
  }
  /* one disk step: a quit can come between any two */
  function io() {
    const x = w.io.shift();
    if (!x) return;
    if (x.k === 'read') {
      if (w.readFails) { w.readFails = false; feed({ k: 'load-failed', why: 'busy' }); }
      else feed({ k: 'loaded', text: w.disk.text, markers: Object.entries(w.disk.markers).map(([file, name]) => ({ file, name })) });
    } else if (x.k === 'write') {
      const ok = !w.writeFails; w.writeFails = false;
      if (ok) w.disk.text = x.text;
      if (x.start) feed({ k: 'saved', ok });
    } else if (x.k === 'clear') for (const f of x.files) delete w.disk.markers[f];
  }
  /* the decode running now never ends: its marker stays */
  const dies = () => { const o = w.out!; w.out = null; const n = avifName(o.src); if (!w.crashed.includes(n)) w.crashed.push(n); if (!w.everCrashed.includes(n)) w.everCrashed.push(n); return o; };
  function start() {
    if (w.s && w.out) dies(); /* a quit mid-decode */
    w.s = initial(`r${++w.runs}`); w.out = null; w.io = []; w.alive = [1, 2];
    feed({ k: 'pages', pages: w.alive });
    w.s.phase = 'reading'; w.io.push({ k: 'read' }); /* as createVetting's load */
    feed({ k: 'want', srcs: w.wanted });
  }
  const answer = (ok: boolean) => {
    const o = w.out!, name = avifName(o.src);
    w.out = null;
    delete w.disk.markers[markerOf(o.page)]; /* the gate clears its marker, then answers */
    if (ok && !w.played.includes(name)) w.played.push(name);
    feed({ k: 'answer', ...o, ok, hash: name });
  };
  return {
    start,
    event(e: Ev) {
      if (!w.s) return;
      switch (e) {
        case 'start': start(); break;
        case 'io': io(); break;
        case 'readFails': w.readFails = true; break;
        case 'writeFails': w.writeFails = true; break;
        case 'markFails': w.markFails = true; break;
        case 'ask': case 'share': { const src = walkSrc(w); if (!w.wanted.includes(src)) w.wanted.push(src); feed({ k: 'want', srcs: [src] }); break; }
        case 'bytesChange': { w.version++; const src = walkSrc(w); w.wanted.push(src); feed({ k: 'want', srcs: [src] }); break; }
        case 'pass': if (w.out) answer(true); break;
        case 'fail': if (w.out) answer(false); break;
        case 'never': { if (!w.out) break; const o = dies(); w.alive = w.alive.filter(p => p !== o.page); feed({ k: 'timeout', ask: o.ask }); break; }
        case 'closed': {
          const page = w.out?.page ?? w.alive[0];
          if (page === undefined) break;
          w.alive = w.alive.filter(p => p !== page);
          /* Cut short by the hub, which clears its marker: a decode that never ended too, so if a quit
             beats the clearing it may turn the bytes off (Try again undoes that); it isn't a crash, so
             they may be decoded again if the clearing lands. */
          if (w.out?.page === page) { const n = avifName(w.out.src); if (!w.everCrashed.includes(n)) w.everCrashed.push(n); w.out = null; }
          feed({ k: 'closed', page }); feed({ k: 'pages', pages: w.alive });
          break;
        }
        case 'restartLate': { const old = w.out; start(); if (old) feed({ k: 'answer', ...old, ok: true, hash: avifName(old.src) }); break; }
        case 'broken': feed({ k: 'broken', src: walkSrc(w) }); break;
        case 'retry': { const n = avifName(walkSrc(w)); w.crashed = w.crashed.filter(x => x !== n); feed({ k: 'retry', names: [n] }); break; }
      }
    },
    check() {
      const s = w.s!, d = onDisk(w);
      for (const n of new Set([...d.failed, ...s.sets.failed])) if (!w.everCrashed.includes(n)) violations.push(`${n} turned off with no decode of it that never ended`);
      for (const n of s.sets.passed) if (!w.played.includes(n) && !opts.forgetPasses) violations.push(`${n} passed with no page playing it`);
    },
    end() {
      for (let i = 0; i < 40 && (w.io.length || w.out); i++) { if (w.out) answer(true); else io(); }
      feed({ k: 'want', srcs: w.wanted });
      for (let i = 0; i < 40 && (w.io.length || w.out); i++) { if (w.out) answer(true); else io(); }
      const s = w.s!;
      if (s.phase === 'ready' && s.pages.length) for (const src of w.wanted) { const n = avifName(src); if (!s.sets.passed.includes(n) && !s.sets.failed.includes(n) && !s.out.includes(n)) violations.push(`${src} still waiting at the end`); }
    }
  };
}

function walk(depth: number, wrong: Wrong = false) {
  const violations: string[] = [];
  let walks = 0;
  const seen = new Map<string, number>();
  function go(w: World, left: number, path: Ev[]) {
    const v: string[] = [];
    if (left === 0) { run(w, wrong, v).end(); walks++; if (v.length) violations.push(`${path.join(' ')}: ${v[0]}`); return; }
    const key = JSON.stringify(w);
    if ((seen.get(key) ?? -1) >= left) { walks++; return; }
    seen.set(key, left);
    for (const e of EVENTS) {
      const next = structuredClone(w), r = run(next, wrong, v);
      r.event(e); r.check();
      if (v.length) { violations.push(`${[...path, e].join(' ')}: ${v[0]}`); v.length = 0; continue; }
      go(next, left - 1, [...path, e]);
      const end = structuredClone(next);
      run(end, wrong, v).end();
      if (v.length) { violations.push(`${[...path, e].join(' ')} (end): ${v[0]}`); v.length = 0; }
    }
  }
  const w = fresh();
  run(w, wrong, []).start();
  go(w, depth, ['start']);
  return { violations, walks };
}

test('every sequence of up to seven events keeps the guarantees', () => {
  const { violations, walks } = walk(7);
  assert.deepStrictEqual(violations.slice(0, 5), []);
  /* All 1 + 15 + ... + 15^7 sequences after the start; two that reach the very same simulated world go
     the same way from there, so that world is walked on once: `walks` counts the distinct walks. */
  console.log(`vetting walk: ${walks} distinct walks`);
  assert.ok(walks > 10000, `${walks} walks`);
}, 300000);

test('the walk catches a wrong rule: markers deleted before their failure is written', () => {
  /* it takes seven steps: wanted, decoding, a quit, the read, the early delete, a quit, the read again */
  const { violations } = walk(7, 'clearFirst');
  assert.ok(violations.some(v => /decoded .* again after a decode of it never ended/.test(v)), violations.slice(0, 3).join('\n'));
}, 300000);

test('the walk catches a wrong rule: passes forgotten, so passed bytes are vetted again', () => {
  const { violations } = walk(4, 'forgetPasses');
  assert.ok(violations.some(v => /again, after it passed/.test(v)), violations.slice(0, 3).join('\n'));
}, 300000);
