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

/* The one writer for events files. Whole files, newest wins: each path has at most one write or delete
   in flight, and a newer one for it replaces one waiting, so there are never more waiting than there
   are paths, and a delete can never land after a later write. `stopped` is asked as each write is
   about to start, never when it's queued: once it says yes, nothing more starts, whatever was
   waiting. Each put says whether what it asked for happened: true once a write of its body or a newer
   one for that path finished, or its delete did. */
export function createLatest(io: { shell: Pick<Shell, 'dataWrite' | 'dataDelete'>; note(line: string): void; stopped(): boolean }) {
  /* a body to write, or null to delete, and who's waiting to hear how it went */
  interface Wait { body: string | null; done: ((ok: boolean) => void)[] }
  const waiting = new Map<string, Wait>(), flying = new Map<string, Promise<void>>();
  function fly(path: string) {
    const p = (async () => {
      for (;;) {
        const w = waiting.get(path);
        if (!w) { flying.delete(path); return; }
        waiting.delete(path);
        let ok = false;
        if (!io.stopped()) {
          try { if (w.body !== null) await io.shell.dataWrite(path, w.body); else await io.shell.dataDelete(path); ok = true; }
          /* A delete that fails is tried again when Desktop Buddies next starts (tidyEvents). */
          catch (e) { io.note(`api 2: couldn't ${w.body !== null ? 'write' : 'delete'} events: ${e}`); }
        }
        for (const d of w.done) d(ok);
      }
    })();
    flying.set(path, p);
    return p;
  }
  function put(path: string, body: string | null) {
    return new Promise<boolean>(done => {
      const was = waiting.get(path);
      /* One waiting hears how a newer one of the same kind went: a write replaced by a delete, or a
         delete by a write, hears no. */
      const carry = !!was && (was.body === null) === (body === null);
      if (was && !carry) for (const d of was.done) d(false);
      const carried = carry ? was!.done : [];
      waiting.set(path, { body, done: [...carried, done] });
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
