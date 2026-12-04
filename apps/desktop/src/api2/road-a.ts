/* Phase A's road for the local API: a request comes as the exe's second launch, `--api "<json>"`,
   its reply goes to a slot in api/replies as version 1's do, and each app's events go to its own
   file, api/events/<name>.json, which it polls. A thin layer: everything with meaning is core.ts's,
   so phase B's socket only adds a road. Version 1 requests go to version 1, unchanged. */
import { createReplies } from '../api-replies';
import type { Reply } from '../local-api';
import type { Shell } from '../shell';
import { eventsPath, type EventsFile } from './events';
import { parse2, refused, versionOf, type Reply2 } from './schema';

/* Whole files, newest wins: each path has at most one write in flight, and a newer body for it
   replaces one waiting, so there are never more waiting than there are paths. */
export function createLatest(io: { shell: Pick<Shell, 'dataWrite'>; note(line: string): void }) {
  const waiting = new Map<string, string>(), flying = new Map<string, Promise<void>>();
  function fly(path: string) {
    const p = (async () => {
      for (;;) {
        const body = waiting.get(path);
        if (body === undefined) { flying.delete(path); return; }
        waiting.delete(path);
        try { await io.shell.dataWrite(path, body); }
        catch (e) { io.note(`api 2: couldn't write events: ${e}`); }
      }
    })();
    flying.set(path, p);
    return p;
  }
  return {
    write(path: string, body: string) { waiting.set(path, body); return flying.get(path) ?? fly(path); },
    /* Nothing waiting for it is written: the file is going. */
    drop(path: string) { waiting.delete(path); },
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
    /* An app removed: its file goes. */
    forget(app: string) {
      const path = eventsPath(app);
      files.drop(path);
      void files.settled.then(() => io.shell.dataDelete(path)).catch(() => {});
    },
    get settled() { return Promise.all([replies.settled, files.settled]).then(() => {}); }
  };
}

/* The reply for a version 2 launch that started the app, which then quits. */
export function notRunning2(raw: string): Reply2 | null {
  const p = parse2(raw), id = p.ok ? p.req.id : p.id;
  return id ? refused(id, 'not-running') : null;
}
