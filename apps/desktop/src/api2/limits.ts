/* Version 2's limits, by a monotonic clock: per bound buddy, per app (more for each buddy bound to
   it), everyone together with a fair share, and new lines on the whole screen. What's free is said
   by the caller: a lease renewal once per LIMITS.freeEvery, and a line replaced in place, which
   costs a request but no line. Only apps the person has allowed reach this, so counters for made-up
   names are never made. */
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

/* One request to count. `buddy` when it names a buddy bound to the app, `line` when it puts up a new
   line on `on`, a buddy who's out. `bound` is how many buddies are bound to the app now. */
export interface Take { app: string; bound: number; buddy?: string; line?: string }

export function createLimits(now: () => number) {
  const w = createWindow(now, LIMITS.windowMs);
  const key = (app: string) => app.toLowerCase();
  /* The apps that asked for anything this window, the asking one among them. */
  const busy = (app: string) => new Set([...w.keys('app '), 'app ' + key(app)]).size;
  return {
    /* The fair share of everyone's limit an app gets while others are busy too. */
    share: (app: string) => Math.ceil(LIMITS.all / busy(app)),
    /* Every version 2 request at the door, whoever it says it's from and whatever it holds, since names
       are free and each is a launch of the exe: false past everyone's limit. */
    door() {
      if (w.count('all') >= LIMITS.all) return false;
      w.add('all');
      return true;
    },
    /* Null, and counted, if a request from an app the person allowed is within its limits; otherwise
       which. A refused request isn't counted here. */
    take(t: Take): 'rate-limited' | null {
      const a = key(t.app), share = Math.ceil(LIMITS.all / busy(t.app));
      const mine = w.count('app ' + a);
      if (mine >= share || mine >= LIMITS.perApp * (t.bound + 1)) return 'rate-limited';
      /* Each of the app's buddies gets an even part of its share, and never more than LIMITS.perBuddy. */
      const perBuddy = Math.min(LIMITS.perBuddy, Math.max(1, Math.ceil(share / Math.max(1, t.bound))));
      if (t.buddy !== undefined && w.count(`buddy ${a} ${t.buddy}`) >= perBuddy) return 'rate-limited';
      if (t.line !== undefined && (w.count(`line ${a} ${t.line}`) >= LIMITS.lines || w.count('screen') >= LIMITS.screen)) return 'rate-limited';
      w.add('app ' + a);
      if (t.buddy !== undefined) w.add(`buddy ${a} ${t.buddy}`);
      if (t.line !== undefined) { w.add(`line ${a} ${t.line}`); w.add('screen'); }
      return null;
    },
    /* How many counters are kept: they go as they expire. */
    get size() { return w.size; }
  };
}
export type Limits = ReturnType<typeof createLimits>;
