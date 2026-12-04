/* Events back to apps, numbered per app, the last LIMITS.events kept. Each app reads its own, by
   whatever road it came: phase A writes them to a file per app that it polls, phase B will push them
   down its connection. Pure: the clock and where they go come in.

   An event carries its number, a time, what happened, and the buddy and copy it's about, and
   nothing else that isn't harmless: never a window, a title, a path or another app's name. */
import type { Where } from './schema';

export type EventName =
  | 'clicked' | 'double-clicked' | 'picked-up' | 'thrown' | 'landed'
  | 'sent-home' | 'called-out' | 'hidden' | 'shown' | 'paused' | 'resumed'
  | 'hold-ended' | 'bound' | 'unbound' | 'bind-declined' | 'library-changed' | 'app-started';
/* Why a hold ended: its lease ran out, the person took over, the app let go, or she has no art of her
   own for the pose any more. */
export type HoldEnd = 'lease' | 'person' | 'released' | 'art';
export interface Event { n: number; t: number; e: EventName; buddy?: string; copy?: number; label?: string; why?: HoldEnd; name?: string; removed?: true; where?: Where }
export type EventBody = Omit<Event, 'n' | 't'>;
/* Every key an event may have, anywhere in it, and a file's own. A test holds every file to this. */
export const EVENT_KEYS = ['v', 'run', 'first', 'last', 'events', 'n', 't', 'e', 'buddy', 'copy', 'label', 'why', 'name', 'removed', 'where',
  'doing', 'monitor', 'x', 'y', 'w', 'h'] as const;

/* What an app reads. `run` changes whenever numbering starts again at 1: each time Desktop Buddies
   starts, and when the app's events were cleared (removed, its events turned off, or the API off).
   `first` and `last` are the numbers kept, so a reader can tell what it missed. */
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
  /* Only apps with something to hear have a log, and one goes when its app's events are cleared, so
     there are never more than there are apps listening. */
  const logs = new Map<string, { run: string; last: number; events: Event[] }>();
  let made = 0;
  const fileOf = (l: { run: string; last: number; events: Event[] }): EventsFile => ({ v: 2, run: l.run, first: l.events[0]?.n ?? l.last + 1, last: l.last, events: l.events });
  return {
    add(app: string, body: EventBody) {
      const key = app.toLowerCase(), l = logs.get(key) ?? { run: `${io.run}.${++made}`, last: 0, events: [] };
      const e: Event = { n: l.last + 1, t: io.wall(), ...body };
      l.last = e.n; l.events = [...l.events, e].slice(-cap);
      logs.set(key, l);
      io.changed(app, fileOf(l));
      return e;
    },
    /* The app's log for this run, begun if it has none, so its file is this run's even before it hears
       anything. */
    open(app: string) {
      const key = app.toLowerCase();
      if (logs.has(key)) return;
      const l = { run: `${io.run}.${++made}`, last: 0, events: [] as Event[] };
      logs.set(key, l);
      io.changed(app, fileOf(l));
    },
    file: (app: string) => { const l = logs.get(app.toLowerCase()); return l ? fileOf(l) : null; },
    /* This app's log goes. If it hears anything again, it starts again at 1, under a new run. */
    forget(app: string) { logs.delete(app.toLowerCase()); },
    forgetAll() { logs.clear(); },
    get apps() { return logs.size; }
  };
}
export type Events = ReturnType<typeof createEvents>;
