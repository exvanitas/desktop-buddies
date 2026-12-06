/* Who drives whom: each buddy bound to at most one app, which only the person decides, in the
   Manager. An app asks, with a label it gives the buddy ("Antares") and maybe one it would like; the
   person picks or confirms, or says Not now. Kept in settings.json by app name, so an app finds its
   buddies again after either side restarts. Pure data: the hub saves it and tells who's affected. */
import { validApp } from '../local-api';
import { LIMITS, validLabel } from './schema';

/* `badge`: the "From <app>" badge on her lines, which only the person can turn off, and only on a
   buddy bound to that app. */
export interface Binding { app: string; label: string; buddy: string; badge: boolean }
/* A bind waiting on the person. `ask`: its own id, never repeated, which the person's answer names, so
   an answer can only ever be to the question it was shown for. `buddy`: the one the app would like,
   if it said. */
export interface BindAsk { ask: string; app: string; label: string; buddy?: string }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const BUDDY = /^[A-Za-z0-9_-]{1,64}$/;

/* What settings.json said, each one checked: a binding that doesn't read, a second one for a buddy
   already bound, or one past an app's limit, is dropped. */
export function bindingsIn(list: unknown): Binding[] {
  if (!Array.isArray(list)) return [];
  const out: Binding[] = [];
  for (const b of list as Partial<Binding>[]) {
    if (!b || typeof b !== 'object' || !validApp(b.app) || !validLabel(b.label) || typeof b.buddy !== 'string' || !BUDDY.test(b.buddy)) continue;
    if (out.some(x => x.buddy === b.buddy || (same(x.app, b.app!) && same(x.label, b.label!)))) continue;
    if (out.filter(x => same(x.app, b.app!)).length >= LIMITS.bindings) continue;
    out.push({ app: b.app, label: b.label, buddy: b.buddy, badge: b.badge !== false });
  }
  return out;
}
/* As settings.json keeps them: the badge only when it's off. */
export const bindingsOut = (list: Binding[]) => list.map(b => ({ app: b.app, label: b.label, buddy: b.buddy, ...(b.badge ? {} : { badge: false }) }));

/* What settings.json keeps for version 2: the switch, and the bindings. */
export interface Kept { on: boolean; bound: Binding[] }
export const sameBinding = (a: Binding, b: Binding) => a.buddy === b.buddy && same(a.app, b.app) && same(a.label, b.label);

/* Nothing visible before it's saved. Every change to the switch or the bindings is wanted at once and
   kept as pending; it's saved when the hub next writes settings (`begin`, then `commit` once the write
   has finished). Three views, each for one job:
   - `saved`: what's on disk, which is what the Manager shows and what apps are told about;
   - `wanted`: saved with every pending change on top, which is what the next write holds and what a
     new change is worked out on;
   - in effect (`list`, `on` and the lookups): what's saved and still wanted, so a grant (a bind, the
     switch on) waits for the disk, and taking one away (unbind, Remove, the switch off) holds at once.
   A write that fails leaves the changes pending, for the next write: they're never dropped, so one
   the person asked for, or a binding to a deleted buddy going, happens once the disk takes it.
   What's pending is kept as what's wanted, whole, never as a list of changes: each buddy's latest
   wins, so however many writes fail, it's never more than the bindings themselves. */
export function createBindings(start: Binding[] = [], on = false) {
  let saved: Kept = { on, bound: start.slice() }, wanted = saved, now = saved;
  let asks: BindAsk[] = [];
  function settle() {
    now = { on: saved.on && wanted.on, bound: saved.bound.filter(b => wanted.bound.some(x => sameBinding(x, b))) };
  }
  function change(f: (k: Kept) => Kept) { wanted = f(wanted); settle(); }
  /* How far what's wanted is from what's saved: the switch, and each binding on one side only. */
  const differs = () => (saved.on !== wanted.on ? 1 : 0)
    + wanted.bound.filter(b => !saved.bound.some(x => sameBinding(x, b) && x.badge === b.badge)).length
    + saved.bound.filter(b => !wanted.bound.some(x => sameBinding(x, b) && x.badge === b.badge)).length;
  const of = (app: string) => now.bound.filter(b => same(b.app, app));
  /* Worked out on what's wanted, so it holds whatever comes before it is saved. */
  function bindIn(k: Kept, app: string, label: string, buddy: string): { k: Kept; added: Binding; lost: Binding[] } | null {
    const lost = k.bound.filter(b => b.buddy === buddy || (same(b.app, app) && same(b.label, label)));
    const kept = k.bound.filter(b => !lost.includes(b));
    if (kept.filter(b => same(b.app, app)).length >= LIMITS.bindings) return null;
    const was = lost.find(b => b.buddy === buddy && same(b.app, app));
    const first = k.bound.find(b => same(b.app, app));
    const added = { app: was?.app ?? first?.app ?? app, label, buddy, badge: was ? was.badge : true };
    return { k: { ...k, bound: [...kept, added] }, added, lost: lost.filter(b => !(b.buddy === buddy && same(b.app, app))) };
  }
  return {
    /* In effect: bindings and the switch. */
    get list() { return now.bound; },
    get on() { return now.on; },
    /* On disk: what the Manager shows. */
    get saved() { return saved; },
    /* How much isn't on disk yet: never more than the bindings and the switch, however many changes. */
    get pending() { return differs(); },
    get asks() { return asks; },
    of,
    owner: (buddy: string) => now.bound.find(b => b.buddy === buddy),
    /* This app's binding for this label, or for this buddy. */
    labelled: (app: string, label: string) => now.bound.find(b => same(b.app, app) && same(b.label, label)),
    mine: (app: string, buddy: string) => now.bound.find(b => b.buddy === buddy && same(b.app, app)),

    /* A bind question: added, or asked already (the same one waits), or busy with as many waiting as
       are shown. Questions aren't kept on disk. */
    ask(a: BindAsk): 'added' | 'asked' | 'busy' {
      if (asks.some(x => same(x.app, a.app) && same(x.label, a.label))) return 'asked';
      if (asks.length >= LIMITS.binds) return 'busy';
      asks = [...asks, a];
      return 'added';
    },
    /* The question with this id taken off the list: undefined if it isn't waiting. */
    take(ask: string) {
      const a = asks.find(x => x.ask === ask);
      if (a) asks = asks.filter(x => x !== a);
      return a;
    },
    /* Questions from this app, or every one, go: the app was removed, or the API turned off. */
    dropAsks(app?: string) { const gone = app === undefined ? asks : asks.filter(x => same(x.app, app)); asks = asks.filter(x => !gone.includes(x)); return gone; },

    /* The person binds `buddy` to the app under `label`. Whoever had her before loses her, and so does
       whatever this app had under that label. Refused (null) past the app's limit. */
    bind(app: string, label: string, buddy: string) {
      const r = bindIn(wanted, app, label, buddy);
      if (r) change(k => bindIn(k, app, label, buddy)?.k ?? k);
      return r && { added: r.added, lost: r.lost };
    },
    /* She's free again: undefined if she wasn't bound, or isn't going to be. */
    unbind(buddy: string) {
      const b = wanted.bound.find(x => x.buddy === buddy);
      if (b) change(k => ({ ...k, bound: k.bound.filter(x => x.buddy !== buddy) }));
      return b;
    },
    /* Every binding of this app goes. */
    forget(app: string) {
      const gone = wanted.bound.filter(b => same(b.app, app));
      if (gone.length) change(k => ({ ...k, bound: k.bound.filter(b => !same(b.app, app)) }));
      return gone;
    },
    /* Only those for buddies in the library stay. */
    keep(known: Set<string>) {
      const gone = wanted.bound.filter(b => !known.has(b.buddy));
      if (gone.length) change(k => ({ ...k, bound: k.bound.filter(b => known.has(b.buddy)) }));
      return gone;
    },
    badge(buddy: string, on: boolean) {
      const b = wanted.bound.find(x => x.buddy === buddy);
      if (!b || b.badge === on) return false;
      change(k => ({ ...k, bound: k.bound.map(x => x.buddy === buddy ? { ...x, badge: on } : x) }));
      return true;
    },
    /* The switch for every app. */
    switch(on: boolean) {
      if (wanted.on === on) return false;
      change(k => ({ ...k, on }));
      return true;
    },

    /* A settings write starts: what it holds. Once it has finished, `commit` makes that the saved
       state, and says what was saved before. Only one write at a time: the hub's saver says so. */
    begin() {
      const k = wanted;
      return {
        kept: k,
        commit() { const was = saved; saved = k; settle(); return { was, now: k }; }
      };
    }
  };
}
export type Bindings = ReturnType<typeof createBindings>;
