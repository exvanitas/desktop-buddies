/* Events back to apps, numbered per app, the last LIMITS.events kept. Each app reads its own, by
   whatever road it came: phase A writes them to a file per app that it polls, phase B will push them
   down its connection. Pure: the clock and where they go come in.

   An event carries its number, a time, what happened, and the buddy and copy it's about, and
   nothing else that isn't harmless: never a window, a title, a path or another app's name. */
import type { Where } from './schema';

export type EventName =
  | 'clicked' | 'double-clicked' | 'picked-up' | 'thrown' | 'landed'
  | 'sent-home' | 'called-out' | 'hidden' | 'shown' | 'paused' | 'resumed'
  | 'hold-ended' | 'bound' | 'unbound' | 'bind-declined' | 'library-changed' | 'app-started' | 'app-quitting';
/* Why a hold ended: its lease ran out, the person took over, or the app let go. */
export type HoldEnd = 'lease' | 'person' | 'released';
export interface Event { n: number; t: number; e: EventName; buddy?: string; copy?: number; label?: string; why?: HoldEnd; name?: string; removed?: true; where?: Where }
export type EventBody = Omit<Event, 'n' | 't'>;
/* Every key an event may have, anywhere in it, and a file's own. A test holds every file to this. */
export const EVENT_KEYS = ['v', 'run', 'first', 'last', 'events', 'n', 't', 'e', 'buddy', 'copy', 'label', 'why', 'name', 'removed', 'where',
  'doing', 'monitor', 'x', 'y', 'w', 'h'] as const;

/* What an app reads. `run` is new each time Desktop Buddies starts: when it changes, numbering
   starts again at 1. `first` and `last` are the numbers kept, so a reader can tell what it missed. */
export interface EventsFile { v: 2; run: string; first: number; last: number; events: Event[] }

/* An app's file, by its name: the name in lower case, as UTF-8, in hex. A name is at most 40
   characters of ASCII, so it's at most 80 hex digits, and nothing Windows treats specially. */
export const eventsName = (app: string) => [...new TextEncoder().encode(app.toLowerCase())].map(b => b.toString(16).padStart(2, '0')).join('');
export const EVENTS = 'api/events';
export const eventsPath = (app: string) => `${EVENTS}/${eventsName(app)}.json`;

export interface EventsIO {
  wall(): number;
  run: string;
  /* The app's events changed: whoever carries them takes the newest. */
  changed(app: string, file: EventsFile): void;
  cap?: number;
}

export function createEvents(io: EventsIO) {
  const cap = io.cap ?? 256;
  const logs = new Map<string, { last: number; events: Event[] }>();
  const fileOf = (key: string): EventsFile => {
    const l = logs.get(key) ?? { last: 0, events: [] };
    return { v: 2, run: io.run, first: l.events[0]?.n ?? l.last + 1, last: l.last, events: l.events };
  };
  return {
    add(app: string, body: EventBody) {
      const key = app.toLowerCase(), l = logs.get(key) ?? { last: 0, events: [] };
      const e: Event = { n: l.last + 1, t: io.wall(), ...body };
      l.last = e.n; l.events = [...l.events, e].slice(-cap);
      logs.set(key, l);
      io.changed(app, fileOf(key));
      return e;
    },
    file: (app: string) => fileOf(app.toLowerCase()),
    /* This app's log goes: removed, or turned off. Its numbering doesn't start again in this run. */
    clear(app: string) { const l = logs.get(app.toLowerCase()); if (l) l.events = []; },
    get apps() { return logs.size; }
  };
}
export type Events = ReturnType<typeof createEvents>;
