/* Phase A's road for the local API: a request comes as the exe's second launch, `--api "<json>"`,
   its reply goes to a slot in api/replies as version 1's do, and each app's events go to its own
   file, api/events/<name>.json, which it polls. A thin layer: everything with meaning is core.ts's,
   so phase B's socket only adds a road. Version 1 requests go to version 1, unchanged. */
import { createReplies } from '../api-replies';
import type { Reply } from '../local-api';
import type { Shell } from '../shell';
import { EVENTS, eventsPath, type EventsFile } from './events';
import { parse2, refused, versionOf, type Reply2 } from './schema';

/* Whole files, newest wins: each path has at most one write or delete in flight, and a newer one for
   it replaces one waiting, so there are never more waiting than there are paths, and a delete can
   never land after a later write. */
export function createLatest(io: { shell: Pick<Shell, 'dataWrite' | 'dataDelete'>; note(line: string): void }) {
  /* a body to write, or null to delete */
  const waiting = new Map<string, string | null>(), flying = new Map<string, Promise<void>>();
  function fly(path: string) {
    const p = (async () => {
      for (;;) {
        if (!waiting.has(path)) { flying.delete(path); return; }
        const body = waiting.get(path)!;
        waiting.delete(path);
        if (body !== null) { try { await io.shell.dataWrite(path, body); } catch (e) { io.note(`api 2: couldn't write events: ${e}`); } }
        /* A delete that fails is tried again when Desktop Buddies next starts (tidyEvents). */
        else { try { await io.shell.dataDelete(path); } catch (e) { io.note(`api 2: couldn't delete events: ${e}`); } }
      }
    })();
    flying.set(path, p);
    return p;
  }
  const put = (path: string, body: string | null) => { waiting.set(path, body); return flying.get(path) ?? fly(path); };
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
  v1(raw: string): Reply | null;
  v2(raw: string): Promise<Reply2 | null>;
}

export function createRoadA(io: RoadIO) {
  const replies = createReplies({ shell: io.shell, note: io.note }), files = createLatest(io);
  return {
    replies,
    /* One request off a launch. Never throws, and never opens anything but the Manager's question. */
    launch(raw: string) {
      try {
        if (versionOf(raw) === 2) void io.v2(raw).then(r => { if (r) void replies.write(r); }, e => io.note(`api 2: hub error ${e}`));
        else { const r = io.v1(raw); if (r) void replies.write(r); }
      } catch (e) { io.note(`api: hub error ${e}`); }
    },
    /* An app's events changed. */
    events(app: string, file: EventsFile) { void files.write(eventsPath(app), JSON.stringify(file)); },
    /* An app's events are gone: its file goes, after whatever was written to it before. */
    forget(app: string) { void files.remove(eventsPath(app)); },
    /* An events file by its name in api/events. */
    remove(name: string) { void files.remove(`${EVENTS}/${name}`); },
    get settled() { return Promise.all([replies.settled, files.settled]).then(() => {}); }
  };
}

/* The reply for a version 2 launch that started the app, which then quits. */
export function notRunning2(raw: string): Reply2 | null {
  const p = parse2(raw), id = p.ok ? p.req.id : p.id;
  return id ? refused(id, 'not-running') : null;
}
