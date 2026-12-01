/* What every part of the Maker shares: the state, what's selected, and saving. */
import { newCharacter, type PoseKey } from '@buddies/buddy-file';
import type { Change, MakerBuddy, MakerDeps, MakerState } from './deps';
import { fromSaved } from './loaded';

export const SAVE_DELAY = 250;
const BROWSER_WARNING = "Couldn't save in this browser — buddies will reset on reload";
/* A store that couldn't be read is tried again after these pauses, and never written over before. */
export const READ_RETRY_MS = [1000, 2000, 4000, 8000, 16000];
export const UNREAD = "Couldn't read your saved buddies. Nothing here is saved until they're read, which is being tried again.";
export const GAVE_UP = "Still couldn't read your saved buddies, so nothing here is saved. Reload the page to try again.";

export function createSession(deps: MakerDeps) {
  const { store, world, toast, after, cancel, random, saveWarning = BROWSER_WARNING } = deps;
  const listeners = new Set<(c: Change) => void>();
  /* `unread`: the store's read failed, so what's in memory isn't all it holds, and a save would write
     over what it couldn't read. Nothing is saved until a read succeeds. */
  let saveT = 0, warned = false, unread = false;
  /* the buddy whose previews are being decoded, and how to stop them */
  const previewing = new Map<MakerBuddy, AbortController>();

  async function persist(state: MakerState) {
    if (unread) return;
    try { await store.save(state); }
    catch (e) { if (!warned) { warned = true; if (saveWarning !== null) toast(saveWarning); } }
  }
  const put = () => { world.sync(session.state); void persist(session.state); };
  async function load(): Promise<{ ok: true; saved: unknown } | { ok: false }> { try { return { ok: true, saved: await store.load() }; } catch (e) { return { ok: false }; } }
  /* Checked as a file is: a buddy that fails is set aside as she was, and the person hears so, once. */
  function made(saved: unknown) {
    const { state, told } = fromSaved(saved, session.uid);
    /* A first run holds no buddy: the samples are offered, never added. */
    state.started = true;
    state.pets.forEach(p => { p.character = p.character || newCharacter(); });
    return { state, told };
  }
  /* Tried again until it reads. Then what it holds comes first, then anyone made meanwhile, and
     saving starts. */
  function reread(i: number) {
    if (i >= READ_RETRY_MS.length) { toast(GAVE_UP); return; }
    after(READ_RETRY_MS[i]!, () => { void (async () => {
      const got = await load();
      if (!got.ok) return reread(i + 1);
      const { state, told } = made(got.saved), was = session.state;
      state.pets.push(...was.pets.filter(p => !state.pets.some(x => x.id === p.id)));
      session.state = state; unread = false;
      session.save(true);
      session.changed({ scope: 'all' });
      if (told) toast(told);
      if (!state.pets.some(p => p.id === session.selected) && state.pets[0]) session.choose(state.pets[0].id);
    })(); });
  }

  const session = {
    /* not there until start() has loaded it */
    state: null as unknown as MakerState,
    selected: null as string | null,
    openPose: null as PoseKey | null,
    uid: () => 'b' + random().toString(36).slice(2, 9),
    /* nobody before start() has loaded the state: a view may ask while the store is still reading */
    current: (): MakerBuddy | undefined => (session.state as MakerState | null)?.pets.find(p => p.id === session.selected),
    /* now, or after a pause, for values that change as fast as a slider moves */
    save(now?: boolean) { cancel(saveT); if (now) put(); else saveT = after(SAVE_DELAY, put); },
    changed(c: Change) { listeners.forEach(f => f(c)); },
    subscribe(f: (c: Change) => void) { listeners.add(f); return () => { listeners.delete(f); }; },
    /* A buddy a host brought in from elsewhere, selected. Bringing her in isn't a change to her. */
    adopt(p: MakerBuddy) {
      if (!session.state.pets.some(x => x.id === p.id)) session.state.pets.push(p);
      session.selected = p.id; session.openPose = null; session.changed({ scope: 'all' });
      void session.preview(p);
    },
    /* Her AVIF poses' pictures, shown once decoded (previews.ts). A pose that can't be shown is an
       empty slot with a note, and kept as it is: her AVIF is saved as it came. Showing someone else
       cancels hers, queued or running, so switching fast never piles decodes up; showing her again
       while hers run just lets them run. */
    async preview(p: MakerBuddy) {
      for (const [q, stop] of previewing) if (q !== p) { stop.abort(); previewing.delete(q); }
      if (!deps.previews!.animated(p) || previewing.has(p)) return;
      const stop = new AbortController();
      previewing.set(p, stop);
      let failed;
      try { failed = await deps.previews!.show(p, stop.signal); }
      finally { if (previewing.get(p) === stop) previewing.delete(p); }
      if (stop.signal.aborted || !session.state.pets.includes(p)) return;
      if (failed.length) toast(`${p.name || 'This buddy'}: ${failed.length === 1 ? 'a pose' : `${failed.length} poses`} can't be shown here, so ${failed.length === 1 ? "it's" : "they're"} kept as ${failed.length === 1 ? 'it was' : 'they were'}. ${failed[0]!.why}`);
      /* the world plays what's shown, and the view redraws */
      world.sync(session.state); session.changed({ scope: 'all' });
    },
    /* Nobody selected, ready for a new buddy. */
    deselect() { session.selected = null; session.openPose = null; session.changed({ scope: 'all' }); },
    async start() {
      const got = await load();
      const { state, told } = made(got.ok ? got.saved : {});
      session.state = state;
      unread = !got.ok;
      session.save(true);
      session.selected = null;
      session.changed({ scope: 'all' });
      if (told) toast(told);
      if (unread) { toast(UNREAD); reread(0); }
      if (state.pets[0]) session.choose(state.pets[0].id);
    },
    /* Selects her at once; her AVIF poses' pictures show as they're decoded. Selection never waits on a
       decode, so a late one can't select anyone. */
    choose(id: string | null) {
      const p = id === null ? undefined : session.state.pets.find(x => x.id === id);
      session.selected = p ? p.id : null; session.openPose = null; session.changed({ scope: 'all' });
      if (p) void session.preview(p);
      return !!p;
    }
  };
  return session;
}
export type Session = ReturnType<typeof createSession>;
