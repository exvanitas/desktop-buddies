/* Version 2's limits, by a monotonic clock: a door for anyone not allowed, per allowed app (more for
   each buddy bound to it) with a fair share of everyone's, per bound buddy, and new lines on the
   whole screen. What's free is said by the caller: a lease renewal once per LIMITS.freeEvery, and a
   line replaced in place, which costs a request but no line. Counters are only ever made for apps the
   person allowed, so made-up names make none. */
import { LIMITS } from './schema';

/* Times in the last window, per key, kept only while they matter. */
function createWindow(now: () => number, windowMs: number) {
  const seen = new Map<string, number[]>();
  const kept = (k: string) => {
    const t = now(), list = (seen.get(k) ?? []).filter(x => t - x < windowMs);
    if (list.length) seen.set(k, list); else seen.delete(k);
    return list;
  };
  return {
    count: (k: string) => kept(k).length,
    add(k: string) { seen.set(k, [...kept(k), now()]); },
    /* Keys that have had anything this window, with a prefix. */
    keys(prefix: string) { for (const k of [...seen.keys()]) kept(k); return [...seen.keys()].filter(k => k.startsWith(prefix)); },
    get size() { for (const k of [...seen.keys()]) kept(k); return seen.size; }
  };
}

/* One request to count against a buddy's and the screen's limits. `buddy` when it names a buddy bound
   to the app, `line` when it puts up a new line on that buddy, who's out. `bound` is how many buddies
   are bound to the app now. */
export interface Take { app: string; bound: number; buddy?: string; line?: string }

export function createLimits(now: () => number) {
  const w = createWindow(now, LIMITS.windowMs);
  const key = (app: string) => app.toLowerCase();
  /* The allowed apps that asked for anything this window, the asking one among them. (`all`, the
     bucket, isn't an app.) */
  const busy = (app: string) => new Set([...w.keys('app '), 'app ' + key(app)]).size;
  const shareOf = (app: string) => Math.ceil(LIMITS.all / busy(app));
  return {
    /* The fair share of everyone's limit an app gets while others are busy too. */
    share: shareOf,
    /* A request from anyone the person hasn't allowed, or that doesn't read: names are free and each is
       a launch of the exe, so they're all counted together, whatever name they give. It draws from
       everyone's one bucket like any request, and only ever LIMITS.door of it, so a flood under
       made-up names can't shut out the apps the person allowed. False past either. */
    door() {
      if (w.count('all') >= LIMITS.all || w.count('door') >= LIMITS.door) return false;
      w.add('door'); w.add('all');
      return true;
    },
    /* A lease renewal that's free of its app's part (core.ts): still a request, from the same bucket. */
    renew() {
      if (w.count('all') >= LIMITS.all) return false;
      w.add('all');
      return true;
    },
    /* A request from an app the person allowed, before anything is done with it. Everyone's limit is
       one bucket that every allowed app's requests draw from, so together they never pass
       LIMITS.all, however they come and go. Within it, an app gets its part, split evenly between the
       apps busy this window, and LIMITS.perApp for each buddy bound to it, plus one. */
    enter(app: string, bound: number) {
      const a = 'app ' + key(app), mine = w.count(a);
      if (w.count('all') >= LIMITS.all) return false;
      if (mine >= shareOf(app) || mine >= LIMITS.perApp * (bound + 1)) return false;
      w.add(a); w.add('all');
      return true;
    },
    /* A request already let in, against its buddy's and the screen's limits: checked first, and
       charged only once it's done (below). */
    check,
    charge,
    /* Both at once. */
    take(t: Take): 'rate-limited' | null {
      const r = check(t);
      if (!r) charge(t);
      return r;
    },
    /* How many counters are kept: they go as they expire. */
    get size() { return w.size; }
  };
  /* Null if a request already let in is within its buddy's and the screen's limits; otherwise which.
     Nothing is counted: `charge` does that, once it's done. Each of the app's buddies gets an even
     part of its share, never more than LIMITS.perBuddy. */
  function check(t: Take): 'rate-limited' | null {
    const a = key(t.app);
    const perBuddy = Math.min(LIMITS.perBuddy, Math.max(1, Math.ceil(shareOf(t.app) / Math.max(1, t.bound))));
    if (t.buddy !== undefined && w.count(`buddy ${a} ${t.buddy}`) >= perBuddy) return 'rate-limited';
    if (t.line !== undefined && (w.count(`line ${a} ${t.line}`) >= LIMITS.lines || w.count('screen') >= LIMITS.screen)) return 'rate-limited';
    return null;
  }
  /* It was done: it counts. */
  function charge(t: Take) {
    const a = key(t.app);
    if (t.buddy !== undefined) w.add(`buddy ${a} ${t.buddy}`);
    if (t.line !== undefined) { w.add(`line ${a} ${t.line}`); w.add('screen'); }
  }
}
export type Limits = ReturnType<typeof createLimits>;
