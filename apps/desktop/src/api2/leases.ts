/* Holds under a lease, by a monotonic clock: an app holds a buddy in a pose for at most
   LIMITS.leaseMax seconds, any request of its on her renews it to its full length, and it ends by
   itself when the time runs out. A caller that crashes can't leave her stuck. One hold per buddy. */
import { LIMITS } from './schema';

export interface Lease { app: string; buddy: string; pose: string; ms: number; until: number; free: number }

export function createLeases(now: () => number) {
  const held = new Map<string, Lease>();
  return {
    get: (buddy: string) => held.get(buddy),
    get all() { return [...held.values()]; },
    /* A new hold, or a new pose or length for one: the app's own, from now. */
    set(app: string, buddy: string, pose: string, seconds: number) {
      const ms = Math.min(seconds, LIMITS.leaseMax) * 1000, was = held.get(buddy);
      const l: Lease = { app, buddy, pose, ms, until: now() + ms, free: was && was.app === app ? was.free : -Infinity };
      held.set(buddy, l);
      return l;
    },
    /* A request of the holding app on her: its lease starts again, unless its time is up already, which
       nothing brings back. */
    renew(app: string, buddy: string) {
      const l = held.get(buddy);
      if (!l || l.app.toLowerCase() !== app.toLowerCase() || now() >= l.until) return false;
      l.until = now() + l.ms;
      return true;
    },
    /* A renewal costs nothing once per LIMITS.freeEvery: true, and noted, if this one is free. */
    free(buddy: string) {
      const l = held.get(buddy);
      if (!l || now() - l.free < LIMITS.freeEvery) return false;
      l.free = now();
      return true;
    },
    end(buddy: string) { const l = held.get(buddy); held.delete(buddy); return l; },
    /* Those whose time is up, taken off. */
    expired() { const t = now(), gone = [...held.values()].filter(l => t >= l.until); for (const l of gone) held.delete(l.buddy); return gone; },
    /* How long until the next one is up, or null with none. */
    next() { const t = now(); let soon: number | null = null; for (const l of held.values()) soon = Math.min(soon ?? Infinity, Math.max(0, l.until - t)); return soon; }
  };
}
export type Leases = ReturnType<typeof createLeases>;
