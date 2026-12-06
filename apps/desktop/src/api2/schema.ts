/* The local API, version 2: what a request may say and what a reply may hold. Pure: no clock, no
   disk, no hub. The same JSON travels by any road: phase A's --api launch today, phase B's socket
   later. Every request is treated as hostile: exact keys, exact kinds, sizes checked before
   anything else looks at it. See docs/local-api.md, Version 2. */
import { LIMITS as V1, MESSAGES as V1_MESSAGES, cleanLine, readRequest, validApp, type ApiError, type Read } from '../local-api';

export const LIMITS = {
  bytes: V1.bytes, /* one request, as UTF-8 */
  label: 40, /* a binding's label, in characters */
  bubble: 32, /* a bubble id */
  bindings: 12, /* buddies bound to one app */
  binds: 3, /* bind questions waiting on the person at once */
  newBinds: 3, bindsMs: 600_000, /* new bind questions from one app in ten minutes, each of which shows the Manager */
  declined: 64, /* labels the person said Not now to, kept per app for the run */
  leaseMin: 5, leaseMax: 60, leaseDefault: 60, /* a hold's lease, in seconds */
  sayMin: 2, sayMax: 15, /* how long a line stays, in seconds */
  perBuddy: 30, /* requests a minute naming one bound buddy */
  lines: 4, /* new lines a minute through one buddy, from one app */
  perApp: 30, /* requests a minute from one app, times its bound buddies plus one */
  all: 180, /* requests a minute from every version 2 app together, and anyone else */
  door: 60, /* of those, requests a minute from anyone the person hasn't allowed, together */
  screen: 24, /* new lines a minute on the whole screen */
  freeEvery: 10_000, /* a lease renewal is free once in this long, per lease */
  events: 256, /* events kept per app */
  doubleMs: 400, /* two clicks on one copy this close are a double-click too */
  windowMs: 60_000
} as const;

/* What an app may ask a buddy it's bound to to play once, or hold, by her pose key: only ever her own
   art for it, never a pose she'd borrow from another. Nothing that moves her across the screen, puts
   her on a wall, or is only ever a moment between two others. */
export const API_POSES = ['wave', 'happy', 'shy', 'cry', 'angry', 'dizzy', 'eat', 'dance', 'sing', 'sit', 'sleep', 'think',
  'tired', 'excited', 'laugh', 'surprised', 'face_away', 'tap_screen', 'stare', 'signature'] as const;
export type ApiPose = (typeof API_POSES)[number];
/* What playing a pose once asks the engine for: the behaviour that shows it. */
export const PLAY_OF: Record<ApiPose, string> = {
  wave: 'wave', happy: 'love', shy: 'shy', cry: 'cry', angry: 'angry', dizzy: 'dizzy', eat: 'eat', dance: 'dance', sing: 'sing',
  sit: 'sit', sleep: 'sleep', think: 'think', tired: 'tired', excited: 'excited', laugh: 'laugh', surprised: 'surprised',
  face_away: 'face_away', tap_screen: 'tap_screen', stare: 'stare', signature: 'signature'
};
const isPose = (p: unknown): p is ApiPose => typeof p === 'string' && (API_POSES as readonly string[]).includes(p);

export const ACTIONS = ['hello', 'list', 'bind', 'unbind', 'pose', 'hold', 'release', 'say', 'clear'] as const;
export type Action = (typeof ACTIONS)[number];

export type Error2 = ApiError | 'not-bound' | 'bound-elsewhere' | 'too-many' | 'talk-off' | 'bind-off' | 'declined' | 'not-saved';
export const MESSAGES: Record<Error2, string> = {
  ...V1_MESSAGES,
  'not-bound': 'She isn\'t bound to this app. Ask for her with bind.',
  'bound-elsewhere': 'She\'s bound to another app.',
  'too-many': `An app can have at most ${LIMITS.bindings} buddies bound to it.`,
  'talk-off': 'The person has turned off this app\'s lines and waves.',
  'bind-off': 'The person has turned off this app asking for buddies.',
  declined: 'The person said Not now to that label. It isn\'t asked again until Desktop Buddies starts again.',
  'not-saved': 'Desktop Buddies couldn\'t write that to disk. Ask again in a moment.'
};

export type Request2 =
  | { id: string; app: string; do: 'hello' }
  | { id: string; app: string; do: 'list' }
  | { id: string; app: string; do: 'bind'; label: string; buddy?: string }
  | { id: string; app: string; do: 'unbind'; buddy: string }
  | { id: string; app: string; do: 'pose'; buddy: string; pose: ApiPose }
  | { id: string; app: string; do: 'hold'; buddy: string; pose: ApiPose; lease: number }
  | { id: string; app: string; do: 'release'; buddy: string }
  | { id: string; app: string; do: 'say'; buddy: string; text: string; bubble?: string; seconds?: number }
  | { id: string; app: string; do: 'clear'; buddy: string; bubble?: string };
export type Parsed2 = { ok: true; req: Request2 } | { ok: false; error: Error2; id?: string };

/* Each action's keys: those it must have, and those it may. Anything else is refused. */
const BASE = ['v', 'id', 'app', 'do'];
const KEYS: Record<Action, { must: readonly string[]; may: readonly string[] }> = {
  hello: { must: BASE, may: [] },
  list: { must: BASE, may: [] },
  bind: { must: [...BASE, 'label'], may: ['buddy'] },
  unbind: { must: [...BASE, 'buddy'], may: [] },
  pose: { must: [...BASE, 'buddy', 'pose'], may: [] },
  hold: { must: [...BASE, 'buddy', 'pose'], may: ['lease'] },
  release: { must: [...BASE, 'buddy'], may: [] },
  say: { must: [...BASE, 'buddy', 'text'], may: ['bubble', 'seconds'] },
  clear: { must: [...BASE, 'buddy'], may: ['bubble'] }
};

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const BUDDY = /^[A-Za-z0-9_-]{1,64}$/;
const BUBBLE = /^[a-z0-9_-]{1,32}$/;
/* A label is shown to the person, so it's letters and digits in any script, each with at most four
   marks on it, with . _ - and single spaces between words: no controls, nothing invisible, nothing
   that changes the text's direction, and no mark on nothing. It's kept as NFC, so two labels that
   look the same are the same. */
const UNIT = '(?:[\\p{L}\\p{N}]\\p{M}{0,4}|[._-])';
const LABEL = new RegExp(`^${UNIT}+(?: ${UNIT}+)*$`, 'u');
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/u;
export const validLabel = (l: unknown): l is string => typeof l === 'string' && [...l].length <= LIMITS.label && l === l.normalize('NFC') && LABEL.test(l) && !INVISIBLE.test(l);

const whole = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;

/* Strict: version 2, and exactly the keys its action must have, plus any it may. From what
   readRequest (local-api.ts) read, the one reader for both versions, which has already refused a
   key twice, a request too big and anything but JSON of a plain object. */
export function parseRead2(read: Read): Parsed2 {
  if (!read.ok) return { ok: false, error: read.error, ...(read.id ? { id: read.id } : {}) };
  const r = read.o, id = read.id;
  const no = (error: Error2): Parsed2 => ({ ok: false, error, ...(id ? { id } : {}) });
  /* Nothing in a request is nested. */
  const flat = Object.values(r).every(v => v === null || typeof v !== 'object');
  if (!id || r.v !== 2 || !validApp(r.app) || !flat) return no('bad-request');
  if (typeof r.do !== 'string') return no('bad-request');
  if (!has(KEYS, r.do)) return no('unknown-action');
  const act = r.do as Action, { must, may } = KEYS[act], own = Object.keys(r);
  if (must.some(k => !has(r, k)) || own.some(k => !must.includes(k) && !may.includes(k))) return no('bad-request');
  const app = r.app as string;
  if (act === 'hello' || act === 'list') return { ok: true, req: { id, app, do: act } };
  if (act === 'bind') {
    if (typeof r.label !== 'string') return no('bad-request');
    const label = r.label.normalize('NFC');
    if (!validLabel(label)) return no('bad-request');
    if (has(r, 'buddy') && (typeof r.buddy !== 'string' || !BUDDY.test(r.buddy))) return no('bad-request');
    return { ok: true, req: { id, app, do: 'bind', label, ...(has(r, 'buddy') ? { buddy: r.buddy as string } : {}) } };
  }
  if (typeof r.buddy !== 'string' || !BUDDY.test(r.buddy)) return no('bad-request');
  const buddy = r.buddy;
  if (act === 'unbind' || act === 'release') return { ok: true, req: { id, app, do: act, buddy } };
  if (act === 'pose' || act === 'hold') {
    if (typeof r.pose !== 'string') return no('bad-request');
    if (!isPose(r.pose)) return no('unknown-action');
    if (act === 'pose') return { ok: true, req: { id, app, do: 'pose', buddy, pose: r.pose } };
    if (has(r, 'lease') && !whole(r.lease, LIMITS.leaseMin, LIMITS.leaseMax)) return no('bad-request');
    return { ok: true, req: { id, app, do: 'hold', buddy, pose: r.pose, lease: has(r, 'lease') ? r.lease as number : LIMITS.leaseDefault } };
  }
  if (has(r, 'bubble') && (typeof r.bubble !== 'string' || !BUBBLE.test(r.bubble))) return no('bad-request');
  const bubble = has(r, 'bubble') ? { bubble: r.bubble as string } : {};
  if (act === 'clear') return { ok: true, req: { id, app, do: 'clear', buddy, ...bubble } };
  if (typeof r.text !== 'string') return no('bad-request');
  if (has(r, 'seconds') && !whole(r.seconds, LIMITS.sayMin, LIMITS.sayMax)) return no('bad-request');
  const line = cleanLine(r.text);
  if (!line.ok) return no(line.error);
  return { ok: true, req: { id, app, do: 'say', buddy, text: line.text, ...bubble, ...(has(r, 'seconds') ? { seconds: r.seconds as number } : {}) } };
}

export const parse2 = (raw: string): Parsed2 => parseRead2(readRequest(raw));

/* What a reply may say about a buddy. `poses`, `label` and `where` only for one bound to the asking
   app. `where` is each copy that's out: what she's doing, and her box on the virtual desktop in
   physical pixels, with the number of the monitor she's on. */
export interface Where { copy: number; doing: string; monitor: number; x: number; y: number; w: number; h: number }
export interface Buddy2 { id: string; name: string; out: boolean; copies: number; can: string[]; bound?: true; label?: string; poses?: string[]; where?: Where[] }
export interface Binding2 { buddy: string; label: string }
/* What hello says: the version, phase A or B, what this app may ask for now, its bindings, and where
   its events are. */
export interface Hello { api: 2; phase: 'a'; can: Action[]; bindings: Binding2[]; events?: string; poses: readonly ApiPose[] }
export type Reply2 =
  | ({ v: 2; id: string; ok: true } & Partial<Hello> & { buddies?: Buddy2[]; bound?: Binding2; asked?: true; lease?: number; cleared?: boolean })
  | { v: 2; id: string; ok: false; error: Error2; message: string };
/* Every key a reply may have, anywhere in it. A test holds every reply to this. */
export const REPLY_KEYS = ['v', 'id', 'ok', 'error', 'message', 'api', 'phase', 'can', 'bindings', 'events', 'poses', 'buddies', 'bound', 'asked', 'lease', 'cleared',
  'name', 'out', 'copies', 'label', 'buddy', 'where', 'copy', 'doing', 'monitor', 'x', 'y', 'w', 'h'] as const;

export const refused = (id: string, error: Error2): Reply2 => ({ v: 2, id, ok: false, error, message: MESSAGES[error] });
