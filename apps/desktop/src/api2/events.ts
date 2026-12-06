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
  /* The app's events changed: whoever carries them takes the newest, and says whether this file was
     written (true), wasn't (false), or was replaced by a newer one before it started (null), whose own
     answer tells. */
  changed(app: string, file: EventsFile): Promise<boolean | null>;
  cap?: number;
}

/* Each app's log is one generation of its file: it begins under a new `run`, and goes when the app's
   events are cleared. A log is `written` once a file of its own generation is on disk, in place of
   whatever was there; until then nothing claims it is. `opening`: an open() is waiting for its write,
   so another doesn't wait too: however long the disk takes, at most one open waits per app. */
interface Log { run: string; last: number; events: Event[]; written: boolean; opening: boolean }

export function createEvents(io: EventsIO) {
  const cap = io.cap ?? 256;
  /* Only apps with something to hear have a log, and one goes when its app's events are cleared, so
     there are never more than there are apps listening. */
  const logs = new Map<string, Log>();
  let made = 0;
  const fileOf = (l: Log): EventsFile => ({ v: 2, run: l.run, first: l.events[0]?.n ?? l.last + 1, last: l.last, events: l.events });
  const begun = (key: string) => { const l: Log = { run: `${io.run}.${++made}`, last: 0, events: [], written: false, opening: false }; logs.set(key, l); return l; };
  /* The file, as the log is now: true once it is written, and the log still this generation. */
  function send(app: string, l: Log) {
    return io.changed(app, fileOf(l)).then(ok => {
      const mine = ok === true && logs.get(app.toLowerCase()) === l;
      if (mine) l.written = true;
      return mine;
    }, () => false);
  }
  return {
    add(app: string, body: EventBody) {
      const key = app.toLowerCase(), l = logs.get(key) ?? begun(key);
      const e: Event = { n: l.last + 1, t: io.wall(), ...body };
      l.last = e.n; l.events = [...l.events, e].slice(-cap);
      void send(app, l);
      return e;
    },
    /* The app's log for this run, begun if it has none, and its file written if it isn't yet: true
       once a file of this generation is on disk; false if that write failed or a newer one replaced it
       before it started, or another open is still waiting for one. The next open tries again. */
    open(app: string): Promise<boolean> {
      const key = app.toLowerCase(), l = logs.get(key) ?? begun(key);
      if (l.written) return Promise.resolve(true);
      if (l.opening) return Promise.resolve(false);
      l.opening = true;
      return send(app, l).finally(() => { l.opening = false; });
    },
    file: (app: string) => { const l = logs.get(app.toLowerCase()); return l ? fileOf(l) : null; },
    /* This app's log goes. If it hears anything again, it starts again at 1, under a new run. */
    forget(app: string) { logs.delete(app.toLowerCase()); },
    /* Every log goes: the apps, by key, that had one. */
    forgetAll() { const keys = [...logs.keys()]; logs.clear(); return keys; },
    /* Apps, by key, with a log of this generation. */
    get keys() { return [...logs.keys()]; },
    get apps() { return logs.size; }
  };
}
export type Events = ReturnType<typeof createEvents>;
