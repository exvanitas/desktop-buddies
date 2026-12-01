/* Format 3 poses are played once by a page before the world sees them, and bytes that crashed a
   decoder are never decoded again. Two sets of AVIF hashes, `failed` and `passed`, in vetting.json, and
   the markers decoders leave in `decoding/` (packages/view/src/gate.ts writes them, around every first
   decode of bytes not yet passed). No counters: a set can't count twice.

   - At the start, every marker left is a decode that never ended: its hash goes into `failed` (and out
     of `passed`). vetting.json is written, then the markers deleted. A crash between the two just
     repeats it. Nothing is asked of a page until that write has landed.
   - A pose plays once its AVIF's hash is passed. Until then, and for the run if a page couldn't play it,
     it's left out of what the world gets, so she falls back as she does for an empty slot.
   - A pass (a page decoded it all, through the gate) goes into `passed`; quitting before that's written
     means one more vet, never a failure. A plain failure is for this run only.
   - A false failure (quitting during a first-ever decode) is undone by Try again in the Manager, which
     takes her hashes out of `failed`.
   - An answer counts only for its question: this run of the hub, the page asked, the AVIF asked about,
     the question's number. A page the hub closes takes its question with it; a page that doesn't answer
     in ANSWER_MS is taken for dead, and the rest go to another page.
   - The hub knows an AVIF by its library name, which is its bytes' hash; pages report the hash of the
     bytes they actually read, so bytes changed in place under an old name never play.

   `step` is the pure machine (an event in, effects out); createVetting runs it on the hub's disk, pages
   and timers. tests/vetting-walk.test.ts walks it with simulated gates through every sequence of events
   up to six long, a quit at every step included. */

export const VETTING_FILE = 'vetting.json';
/* Where decoders put their markers: one file each, holding the hash of what they're decoding. */
export const MARKERS = 'decoding';
/* How long a page has to answer: it gives itself 2 s a pose, and a busy machine more. */
export const ANSWER_MS = 15000;
/* How soon a read that failed is tried again by itself. */
export const REREAD_MS = 2000;
/* An overlay's marker file: the hub deletes it when it closes that overlay mid-decode, since a decode
   the hub cut short isn't one that crashed. */
export const markerOf = (page: number) => `${MARKERS}/overlay-${page}`;
/* An AVIF's hash as the hub knows it: its library file name. */
export const avifName = (src: string) => src.slice(src.lastIndexOf('/') + 1);

export interface Sets { failed: string[]; passed: string[] }
export interface Marker { file: string; name: string }
export interface VetAnswer { run: string; page: number; src: string; ask: string; ok: boolean; hash?: string; why?: string }

export type Event =
  | { k: 'loaded'; text: string | null; markers: Marker[] } | { k: 'load-failed'; why: string }
  | { k: 'saved'; ok: boolean } /* the start's write landed, or didn't */
  | { k: 'want'; srcs: string[] }
  | { k: 'pages'; pages: number[] }
  | ({ k: 'answer' } & VetAnswer)
  | { k: 'timeout'; ask: string }
  | { k: 'closed'; page: number }
  | { k: 'broken'; src: string } /* a page couldn't draw it after all: out for the run */
  | { k: 'retry'; names: string[] } /* the person asked: these hashes out of failed */
  | { k: 'passed'; name: string }; /* a page's gate decoded bytes not passed yet, all of them */
export type Effect =
  | { k: 'read' }
  | { k: 'write'; text: string; start: boolean } /* `start`: answer with 'saved' */
  | { k: 'clear'; files: string[] }
  | { k: 'ask'; page: number; src: string; run: string; ask: string }
  | { k: 'timer'; ask: string; ms: number }
  | { k: 'dead'; page: number } /* a page that never answered: the hub forgets it can decode */
  | { k: 'reread'; ms: number } /* the read failed: try it again after a while, whatever else happens */
  | { k: 'note'; line: string }
  | { k: 'changed' };
export interface State {
  run: string; sets: Sets;
  /* holding: read, waiting for the start's write; stopped: that write failed, nothing is asked this run */
  phase: 'unread' | 'reading' | 'holding' | 'ready' | 'stopped';
  counted: string[]; queue: string[]; pages: number[]; asks: number;
  now: { src: string; page: number; ask: string } | null;
  /* answered this run and not passed: left out until the next run */
  out: string[];
}
export const initial = (run: string): State => ({ run, sets: { failed: [], passed: [] }, phase: 'unread', counted: [], queue: [], pages: [], asks: 0, now: null, out: [] });

function parse(text: string | null): Sets {
  const out: Sets = { failed: [], passed: [] };
  if (text === null) return out;
  const v = JSON.parse(text) as Partial<Sets>;
  const strings = (x: unknown) => Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string'))] : [];
  out.failed = strings(v.failed);
  out.passed = strings(v.passed).filter(h => !out.failed.includes(h));
  return out;
}
const add = (list: string[], x: string) => { if (!list.includes(x)) list.push(x); };

/* Wrong rules, only there so the walk can show it would catch them: `clearFirst` deletes the markers
   before the start's write; `forgetPasses` ignores passes. */
export function step(s: State, e: Event, o: { answerMs?: number; clearFirst?: boolean; forgetPasses?: boolean } = {}): Effect[] {
  const out: Effect[] = [], answerMs = o.answerMs ?? ANSWER_MS;
  const note = (line: string) => { out.push({ k: 'note', line }); };
  const save = (start = false) => { out.push({ k: 'write', text: JSON.stringify(s.sets), start }); };
  const passed = (name: string) => !o.forgetPasses && s.sets.passed.includes(name);
  const decided = (src: string) => { const n = avifName(src); return passed(n) || s.sets.failed.includes(n) || s.out.includes(n); };
  function pump() {
    if (s.phase === 'unread') { if (s.queue.length) { s.phase = 'reading'; out.push({ k: 'read' }); } return; }
    if (s.phase !== 'ready' || s.now) return;
    s.queue = s.queue.filter(src => !decided(src));
    const src = s.queue[0], page = s.pages[0];
    if (src === undefined || page === undefined) return;
    s.queue.shift();
    s.now = { src, page, ask: `v${++s.asks}` };
    out.push({ k: 'ask', page, src, run: s.run, ask: s.now.ask }, { k: 'timer', ask: s.now.ask, ms: answerMs });
  }

  switch (e.k) {
    case 'loaded': {
      if (s.phase !== 'reading') break;
      try { s.sets = parse(e.text); }
      catch (err) { note(`vetting: ${VETTING_FILE} damaged, starting it afresh: ${err}`); s.sets = { failed: [], passed: [] }; }
      for (const m of e.markers) {
        add(s.sets.failed, m.name); s.sets.passed = s.sets.passed.filter(h => h !== m.name);
        note(`vetting: ${m.name} was being decoded when the last run ended (${m.file}); it's turned off`);
      }
      if (e.markers.length) {
        s.phase = 'holding'; s.counted = e.markers.map(m => m.file);
        if (o.clearFirst) { out.push({ k: 'clear', files: s.counted }); s.counted = []; }
        save(true);
      } else s.phase = 'ready';
      /* what was passed before plays now: the world hears, however late the read came */
      out.push({ k: 'changed' });
      break;
    }
    case 'load-failed':
      if (s.phase !== 'reading') break;
      note(`vetting: couldn't read ${VETTING_FILE} or the markers yet: ${e.why}`);
      s.phase = 'unread';
      out.push({ k: 'reread', ms: REREAD_MS });
      return out;
    case 'saved':
      if (s.phase !== 'holding') break;
      if (e.ok) { s.phase = 'ready'; if (s.counted.length) out.push({ k: 'clear', files: s.counted }); }
      else { s.phase = 'stopped'; note(`vetting: couldn't write ${VETTING_FILE}, so the markers stay and nothing is decoded this run`); }
      s.counted = [];
      break;
    case 'want':
      for (const src of e.srcs) if (!s.queue.includes(src) && s.now?.src !== src) s.queue.push(src);
      break;
    case 'pages':
      s.pages = [...e.pages];
      break;
    case 'answer': {
      const n = s.now;
      if (!n || e.run !== s.run || e.page !== n.page || e.src !== n.src || e.ask !== n.ask) return out;
      s.now = null;
      const name = avifName(n.src);
      /* passed only for the bytes the page actually read: if they aren't what the name says, never */
      if (e.ok && e.hash === name) { add(s.sets.passed, name); save(); out.push({ k: 'changed' }); }
      else { add(s.out, name); note(`vetting: ${n.src} didn't play: ${e.ok ? `its bytes are ${e.hash}` : e.why ?? 'no reason'}`); }
      break;
    }
    case 'timeout': {
      const n = s.now;
      if (!n || n.ask !== e.ask) return out;
      s.now = null; add(s.out, avifName(n.src)); s.pages = s.pages.filter(p => p !== n.page);
      out.push({ k: 'dead', page: n.page });
      note(`vetting: page ${n.page} didn't answer about ${n.src}; leaving it out this run`);
      break;
    }
    case 'closed': {
      s.pages = s.pages.filter(p => p !== e.page);
      const n = s.now;
      if (!n || n.page !== e.page) break;
      s.now = null; s.queue.unshift(n.src);
      out.push({ k: 'clear', files: [markerOf(e.page)] });
      note(`vetting: page ${e.page} closed while decoding ${n.src}; asking another`);
      break;
    }
    case 'broken': {
      const name = avifName(e.src);
      if (!s.out.includes(name)) { s.out.push(name); note(`vetting: ${e.src} couldn't be drawn on a page; leaving it out this run`); out.push({ k: 'changed' }); }
      break;
    }
    case 'passed': {
      if (s.phase !== 'ready' && s.phase !== 'holding' && s.phase !== 'stopped') break;
      if (!s.sets.passed.includes(e.name) && !s.sets.failed.includes(e.name)) { s.sets.passed.push(e.name); save(); out.push({ k: 'changed' }); }
      break;
    }
    case 'retry': {
      if (s.phase !== 'ready' && s.phase !== 'stopped') break;
      const before = s.sets.failed.length;
      s.sets.failed = s.sets.failed.filter(h => !e.names.includes(h));
      s.out = s.out.filter(h => !e.names.includes(h));
      if (s.sets.failed.length !== before) { note(`vetting: trying ${e.names.join(', ')} again, as asked`); save(); }
      out.push({ k: 'changed' });
      break;
    }
  }
  pump();
  return out;
}

export interface VettingIO {
  /* vetting.json's text, null if there's none, and every marker in `decoding/` */
  read(): Promise<{ text: string | null; markers: Marker[] }>;
  write(text: string): Promise<void>;
  remove(file: string): Promise<void>;
  ask(page: number, src: string, run: string, ask: string): void;
  after(ms: number, f: () => void): void;
  note(line: string): void;
  /* What may be shown changed: send the world her poses again. */
  changed(): void;
  /* a page that never answered: not to be asked again this run */
  dead(page: number): void;
}

export function createVetting(io: VettingIO, run: string, answerMs = ANSWER_MS) {
  const s = initial(run);
  let writing = Promise.resolve(), sweepLater: string[] | null = null;
  function read() {
    io.read().then(r => { dispatch({ k: 'loaded', ...r }); if (sweepLater) { const p = sweepLater; sweepLater = null; prune(p); } }, err => dispatch({ k: 'load-failed', why: String(err) }));
  }
  function dispatch(e: Event) {
    for (const x of step(s, e, { answerMs })) {
      if (x.k === 'read') read();
      else if (x.k === 'write') {
        const text = x.text;
        writing = writing.then(() => io.write(text)).then(
          () => { if (x.start) dispatch({ k: 'saved', ok: true }); },
          err => { io.note(`vetting: couldn't write ${VETTING_FILE}: ${err}`); if (x.start) dispatch({ k: 'saved', ok: false }); });
      }
      else if (x.k === 'clear') for (const f of x.files) writing = writing.then(() => io.remove(f)).catch(err => io.note(`vetting: couldn't delete ${f}: ${err}`));
      else if (x.k === 'ask') io.ask(x.page, x.src, x.run, x.ask);
      else if (x.k === 'timer') io.after(x.ms, () => dispatch({ k: 'timeout', ask: x.ask }));
      else if (x.k === 'dead') io.dead(x.page);
      else if (x.k === 'reread') io.after(x.ms, () => { if (s.phase === 'unread') { s.phase = 'reading'; read(); } });
      else if (x.k === 'note') io.note(x.line);
      else io.changed();
    }
  }
  /* Passes for AVIFs no buddy uses any more go, so the list stays bounded. Failures stay: bytes that
     crashed a decoder stay turned off, even if they come back. Only from a whole listing. */
  function prune(present: Iterable<string>) {
    if (s.phase === 'unread' || s.phase === 'reading') { sweepLater = [...present]; return; }
    const here = new Set([...present].map(avifName)), passed = s.sets.passed.filter(h => here.has(h));
    if (passed.length === s.sets.passed.length) return;
    s.sets.passed = passed;
    const text = JSON.stringify(s.sets);
    writing = writing.then(() => io.write(text)).catch(err => io.note(`vetting: couldn't write ${VETTING_FILE}: ${err}`));
  }
  return {
    load() { if (s.phase === 'unread') { s.phase = 'reading'; read(); } },
    want: (srcs: Iterable<string>) => dispatch({ k: 'want', srcs: [...srcs] }),
    /* May the world have it? Once passed, and not left out this run. */
    allowed: (src: string) => s.sets.passed.includes(avifName(src)) && !s.out.includes(avifName(src)),
    /* turned off: it crashed a decoder, until the person asks to try again */
    turnedOff: (src: string) => s.sets.failed.includes(avifName(src)),
    heard: (a: VetAnswer) => dispatch({ k: 'answer', ...a }),
    pages: (pages: number[]) => dispatch({ k: 'pages', pages }),
    closed: (page: number) => dispatch({ k: 'closed', page }),
    broken: (src: string) => dispatch({ k: 'broken', src }),
    retry: (srcs: string[]) => dispatch({ k: 'retry', names: srcs.map(avifName) }),
    passed: (hash: string) => dispatch({ k: 'passed', name: hash }),
    prune,
    run,
    get sets() { return structuredClone(s.sets); },
    get state() { return structuredClone(s); },
    get settled() { return writing; }
  };
}
export type Vetting = ReturnType<typeof createVetting>;
