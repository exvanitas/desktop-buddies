/* settings.json, written whole, one write at a time. Each change counts (`change`); a write holds every
   change made before it starts, and one made while a write is out goes in the next, with any others
   made meanwhile. Whoever needs a change on disk waits for it (`settled`), and every wait ends: true
   once a write holding it has finished, false when the write that would have held it failed, at
   once if that write has failed already. A failed change isn't forgotten: it's still due, and the
   next write holds it.
   `open`: whether anything may be written yet. Until it says so (start-up hasn't read everything it
   would write over), a save writes nothing and fails as a failed write does: the changes stay due,
   and whoever waits hears no, until a save once it's open writes them. */
export class NotOpen extends Error { constructor() { super('settings not written: still starting'); } }
export function createSaver(write: () => Promise<void>, open: () => boolean = () => true) {
  let dirty = 0, clean = 0, out: Promise<void> | null = null;
  /* how far the last write tried to get, and whether it failed */
  let tried = 0, failed = false;
  const writing = () => out !== null;
  const waiting: { gen: number; done: (ok: boolean) => void }[] = [];
  function end(upTo: number, ok: boolean) {
    for (const w of waiting.filter(x => x.gen <= upTo)) { waiting.splice(waiting.indexOf(w), 1); w.done(ok); }
  }
  /* Writes what's due, after any write already out: one asked for while a write is out waits for
     it, and if nothing changed since that one started, that one was its write. Throws if the write
     that held what was due failed. */
  async function save(): Promise<void> {
    if (out) {
      await out.catch(() => {});
      /* another asked for meanwhile may have started one: this waits for that too */
      if (writing()) return save();
      if (dirty <= tried) { if (failed) throw new Error('settings write failed'); return; }
    }
    const upTo = dirty;
    if (clean >= upTo) return;
    tried = upTo;
    if (!open()) { failed = true; end(upTo, false); throw new NotOpen(); }
    const p = write();
    out = p;
    try { await p; clean = Math.max(clean, upTo); failed = false; end(upTo, true); }
    catch (e) { failed = true; end(upTo, false); throw e; }
    finally { if (out === p) out = null; }
  }
  return {
    /* Something to save changed: its number, to wait on. */
    change: () => ++dirty,
    get due() { return dirty !== clean; },
    /* True once every change up to `gen` (all of them so far, if not said) is on disk; false if the
       write that would have held it failed. */
    settled: (gen = dirty) => clean >= gen ? Promise.resolve(true) : failed && tried >= gen && !out ? Promise.resolve(false)
      : new Promise<boolean>(r => { waiting.push({ gen, done: r }); }),
    save,
    get out() { return out !== null; },
    get waiting() { return waiting.length; }
  };
}
export type Saver = ReturnType<typeof createSaver>;
