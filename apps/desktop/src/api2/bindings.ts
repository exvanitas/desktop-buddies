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

export function createBindings(start: Binding[] = []) {
  let list = start.slice();
  let asks: BindAsk[] = [];
  const of = (app: string) => list.filter(b => same(b.app, app));
  return {
    get list() { return list; },
    get asks() { return asks; },
    of,
    owner: (buddy: string) => list.find(b => b.buddy === buddy),
    /* This app's binding for this label, or for this buddy. */
    labelled: (app: string, label: string) => list.find(b => same(b.app, app) && same(b.label, label)),
    mine: (app: string, buddy: string) => list.find(b => b.buddy === buddy && same(b.app, app)),

    /* A bind question: added, or asked already (the same one waits), or busy with as many waiting as
       are shown. */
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
       whatever this app had under that label: both are returned, so they can be told. Refused (null)
       past the app's limit. */
    bind(app: string, label: string, buddy: string): { added: Binding; lost: Binding[] } | null {
      const lost = list.filter(b => b.buddy === buddy || (same(b.app, app) && same(b.label, label)));
      const kept = list.filter(b => !lost.includes(b));
      if (kept.filter(b => same(b.app, app)).length >= LIMITS.bindings) return null;
      const was = lost.find(b => b.buddy === buddy && same(b.app, app));
      const added = { app: was?.app ?? of(app)[0]?.app ?? app, label, buddy, badge: was ? was.badge : true };
      list = [...kept, added];
      return { added, lost: lost.filter(b => !(b.buddy === buddy && same(b.app, app))) };
    },
    /* She's free again: undefined if she wasn't bound. */
    unbind(buddy: string) {
      const b = list.find(x => x.buddy === buddy);
      if (b) list = list.filter(x => x !== b);
      return b;
    },
    /* Every binding of this app goes. */
    forget(app: string) { const gone = of(app); list = list.filter(b => !gone.includes(b)); return gone; },
    /* Only those for buddies still in the library stay. */
    keep(known: Set<string>) { const gone = list.filter(b => !known.has(b.buddy)); list = list.filter(b => known.has(b.buddy)); return gone; },
    badge(buddy: string, on: boolean) {
      const b = list.find(x => x.buddy === buddy);
      if (!b || b.badge === on) return false;
      list = list.map(x => x === b ? { ...x, badge: on } : x);
      return true;
    }
  };
}
export type Bindings = ReturnType<typeof createBindings>;
