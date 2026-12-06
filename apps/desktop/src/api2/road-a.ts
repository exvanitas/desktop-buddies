/* Phase A's road for the local API: a request comes as the exe's second launch, `--api "<json>"`,
   its reply goes to a slot in api/replies as version 1's do, and each app's events go to its own
   file, api/events/<name>.json, which it polls. A thin layer: everything with meaning is core.ts's,
   so phase B's socket only adds a road. Every request is read once, by readRequest, and goes to the
   version that read says. */
import { createReplies } from '../api-replies';
import { readRequest, type Read, type Reply } from '../local-api';
import type { Shell } from '../shell';
import { EVENTS, eventsPath, type EventsFile } from './events';
import { refused, type Reply2 } from './schema';

/* How long a delete that failed waits before it's tried again, doubling to the most. */
export const CLEAR_RETRY_MS = 2000, CLEAR_RETRY_MAX_MS = 60_000;

/* The one writer for events files. Whole files, newest wins: each path has at most one write or delete
   in flight and one waiting, and a newer one for it replaces the one waiting, whose caller hears at
   once that it was replaced (null), so nothing is held for it however long the disk takes. A write
   that replaces a delete still clears: if the write fails, the delete is done instead, so a file from
   an earlier generation never stays because a newer one couldn't be written. A delete that fails is
   logged and tried again, unless something newer for that path has come since. `stopped` is asked as
   each write is about to start, never when it's queued: once it says yes, nothing more starts,
   whatever was waiting. Each put says what happened: true once done, false if it failed or never
   started, null if it was replaced before it started. */
export function createLatest(io: { shell: Pick<Shell, 'dataWrite' | 'dataDelete'>; note(line: string): void; stopped(): boolean; after?(ms: number, f: () => void): void }) {
  /* a body to write, or null to delete; whether the file must go if the write fails; who's waiting */
  interface Wait { body: string | null; clear: boolean; done: (r: boolean | null) => void }
  const waiting = new Map<string, Wait>(), flying = new Map<string, Promise<void>>();
  /* How many puts each path has had, so a retry can tell if anything came since; and each path's wait. */
  const puts = new Map<string, number>(), backoff = new Map<string, number>();
  async function clear(path: string) {
    try { await io.shell.dataDelete(path); backoff.delete(path); return true; }
    catch (e) {
      const wait = backoff.get(path) ?? CLEAR_RETRY_MS, at = puts.get(path);
      backoff.set(path, Math.min(wait * 2, CLEAR_RETRY_MAX_MS));
      io.note(`api 2: couldn't delete events, trying again in ${wait / 1000} s: ${e}`);
      io.after?.(wait, () => { if (puts.get(path) === at && !io.stopped()) void put(path, null); });
      return false;
    }
  }
  function fly(path: string) {
    const p = (async () => {
      for (;;) {
        const w = waiting.get(path);
        if (!w) { flying.delete(path); return; }
        waiting.delete(path);
        let ok = false;
        if (!io.stopped()) {
          if (w.body === null) ok = await clear(path);
          else {
            try { await io.shell.dataWrite(path, w.body); ok = true; backoff.delete(path); }
            catch (e) { io.note(`api 2: couldn't write events: ${e}`); if (w.clear) await clear(path); }
          }
        }
        w.done(ok);
      }
    })();
    flying.set(path, p);
    return p;
  }
  function put(path: string, body: string | null) {
    return new Promise<boolean | null>(done => {
      const was = waiting.get(path);
      puts.set(path, (puts.get(path) ?? 0) + 1);
      /* The one waiting is replaced, and hears so now: null, for the newer one's answer to tell, but
         false for a write a delete replaced, since what it asked for won't be on disk. */
      if (was) was.done(was.body !== null && body === null ? false : null);
      waiting.set(path, { body, clear: body === null || !!was?.clear || was?.body === null, done });
      if (!flying.has(path)) void fly(path);
    });
  }
  return {
    write: (path: string, body: string) => put(path, body),
    remove: (path: string) => put(path, null),
    get settled() { return Promise.all([...flying.values()]).then(() => {}); },
    get waiting() { return waiting.size; }
  };
}

export interface RoadIO {
  shell: Pick<Shell, 'dataWrite' | 'dataDelete'>;
  note(line: string): void;
  /* Quitting: no reply or events file is written from then on. */
  stopped(): boolean;
  /* A timer, for a delete that failed to be tried again. */
  after?(ms: number, f: () => void): void;
  v1(read: Read): Reply | null;
  v2(read: Read): Promise<Reply2 | null>;
}

export function createRoadA(io: RoadIO) {
  const replies = createReplies({ shell: io.shell, note: io.note, stopped: io.stopped }), files = createLatest(io);
  return {
    replies,
    /* One request off a launch. Never throws, and never opens anything but the Manager's question. */
    launch(raw: string) {
      try {
        const read = readRequest(raw);
        if (read.v === 2) void io.v2(read).then(r => { if (r) void replies.write(r); }, e => io.note(`api 2: hub error ${e}`));
        else { const r = io.v1(read); if (r) void replies.write(r); }
      } catch (e) { io.note(`api: hub error ${e}`); }
    },
    /* An app's events changed: true once a file this new is on disk. */
    events: (app: string, file: EventsFile) => files.write(eventsPath(app), JSON.stringify(file)),
    /* An app's events are gone: its file goes, after whatever was written to it before. */
    forget(app: string) { void files.remove(eventsPath(app)); },
    /* An events file by its name in api/events. */
    remove(name: string) { void files.remove(`${EVENTS}/${name}`); },
    get settled() { return Promise.all([replies.settled, files.settled]).then(() => {}); }
  };
}

/* The reply for a version 2 launch that started the app, which then quits. */
export function notRunning2(read: Read): Reply2 | null {
  return read.id ? refused(read.id, 'not-running') : null;
}
