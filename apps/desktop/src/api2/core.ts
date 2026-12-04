/* The local API, version 2: what's decided for each request, whatever road it came by. Bindings the
   person confirmed, poses, holds under a lease, lines with a bubble id, and events back to each app.
   It knows nothing of launches, files or sockets: phase A's road (road-a.ts) hands requests in and
   carries replies and events out, and phase B's socket will be one more road. It knows nothing of
   the world either: the hub hands in what it knows and does what this says.

   Phase A can't tell who's asking: any program on the PC can use any app's name. So nothing here is
   disruptive: everything an app can do is visible and gone in seconds, a bind always needs the
   person in the Manager, and the person always wins. See docs/local-api.md, Version 2. */
import type { AppLine } from '@buddies/engine';
import type { Consent } from '../local-api';
import type { Binding, Bindings } from './bindings';
import { eventsPath, type EventBody, type Events, type HoldEnd } from './events';
import { createLeases } from './leases';
import { createLimits } from './limits';
import { ACTIONS, API_POSES, LIMITS, PLAY_OF, parse2, refused, type Action, type Binding2, type Buddy2, type Reply2, type Request2, type Where } from './schema';

/* A buddy as the hub knows her: `poses`, which of API_POSES she has her own art for; `wave`, whether
   version 1's wave is hers to do. */
export interface HubBuddy { id: string; name: string; copies: number; poses: string[]; wave: boolean }
/* What the person allows an app beyond being allowed at all: its lines and waves, its events, and
   asking for buddies. All on until the person turns one off. */
export interface Scopes { talk: boolean; events: boolean; bind: boolean }

export interface CoreHost {
  now(): number;
  note(line: string): void;
  after(ms: number, f: () => void): void;
  on(): boolean; ready(): boolean; paused(): boolean; hidden(): boolean;
  consent(app: string): Consent;
  /* Ask the person about a new app, as version 1 does. */
  ask(app: string): 'asked' | 'busy' | 'full';
  scopes(app: string): Scopes;
  buddies(): HubBuddy[];
  /* Every copy of her plays this behaviour once. */
  play(buddy: string, behaviour: string): void;
  /* Every copy of her holds this pose, or lets go. */
  hold(buddy: string, pose: string | null): void;
  /* A line on her first copy, and taking it back. */
  say(buddy: string, text: string, app: string, o: AppLine): void;
  unsay(buddy: string, app: string, key?: string): void;
  /* Where each copy of these buddies is, and what she's doing, as soon as the world says. */
  where(buddies: string[]): Promise<Map<string, Where[]>>;
  /* A bind question is waiting: show the Manager. */
  asked(): void;
  /* The bindings changed: keep them, and tell every window. */
  saved(): void;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/* A copy's world id is her id, then ~n for every copy after the first: roster.ts. */
export const copyOf = (id: string) => { const i = id.indexOf('~'); return i < 0 ? { buddy: id, copy: 0 } : { buddy: id.slice(0, i), copy: Number(id.slice(i + 1)) || 0 }; };
/* What the hub saw last, to tell apps what changed. */
export interface Seen { paused: boolean; hidden: boolean; out: Map<string, number>; names: Map<string, string> }

export function createCore(host: CoreHost, bindings: Bindings, events: Events) {
  const leases = createLeases(host.now), limits = createLimits(host.now);
  /* Apps that spoke version 2 this run: with the bound ones, they hear what's said to every app. */
  const spoke = new Set<string>();
  /* The last line each app put on a buddy, by her id, so one with the same bubble id replaces it. */
  const lines = new Map<string, { app: string; key: string; until: number }>();
  /* Each copy's last click, for a double-click. */
  const clicks = new Map<string, number>();
  /* Each app's new bind questions, which show the Manager, and the labels the person said Not now to
     this run, so an app can't keep a window coming up. */
  const asked = new Map<string, number[]>(), declined = new Map<string, Set<string>>();
  function decline(app: string, label: string) {
    const k = app.toLowerCase(), set = declined.get(k) ?? new Set<string>();
    if (set.size >= LIMITS.declined) set.delete(set.values().next().value!);
    set.add(label.toLowerCase()); declined.set(k, set);
  }
  let seen: Seen | null = null;

  const allowed = (app: string) => host.consent(app) === 'allow';
  /* An app hears only if the person allowed it, with its events on. */
  function tell(app: string, body: EventBody) { if (allowed(app) && host.scopes(app).events) events.add(app, body); }
  function tellOwner(buddy: string, body: EventBody) { const b = bindings.owner(buddy); if (b) tell(b.app, body); }
  /* What every app that's listening hears: those bound to a buddy, and those that spoke version 2
     this run. Each app once, by its name in any case. */
  function listeners() {
    const names = new Map<string, string>();
    for (const b of bindings.list) names.set(b.app.toLowerCase(), b.app);
    for (const a of spoke) if (!names.has(a.toLowerCase())) names.set(a.toLowerCase(), a);
    return [...names.values()];
  }
  const tellAll = (body: EventBody) => { for (const app of listeners()) tell(app, body); };

  /* A hold ends: she lets go, and the app that held her hears why. */
  function endHold(buddy: string, why: HoldEnd) {
    const l = leases.end(buddy);
    if (!l) return;
    host.hold(buddy, null);
    tell(l.app, { e: 'hold-ended', buddy, why });
  }
  let armed: number | null = null;
  function arm() {
    const wait = leases.next();
    if (wait === null) return;
    const at = host.now() + wait;
    if (armed !== null && armed <= at) return;
    armed = at;
    host.after(wait + 1, () => { armed = null; sweep(); });
  }
  function sweep() {
    for (const l of leases.expired()) { host.hold(l.buddy, null); tell(l.app, { e: 'hold-ended', buddy: l.buddy, why: 'lease' }); }
    arm();
  }

  const bindingsOf = (app: string): Binding2[] => bindings.of(app).map(b => ({ buddy: b.buddy, label: b.label }));
  /* What this app may ask for now: everything but what the person turned off. */
  function can(app: string): Action[] {
    const s = host.scopes(app);
    return ACTIONS.filter(a => (a !== 'bind' || s.bind) && (a !== 'say' && a !== 'clear' || s.talk));
  }

  function done(id: string, more: Omit<Extract<Reply2, { ok: true }>, 'v' | 'id' | 'ok'> = {}): Reply2 { return { v: 2, id, ok: true, ...more }; }

  /* Decided at once, in the order requests came; only list waits, for where everyone is. */
  function decide(req: Request2): Reply2 | Promise<Reply2> {
    const { id, app } = req;
    const no = (e: Parameters<typeof refused>[1]) => refused(id, e);
    if (!host.ready()) return no('not-ready');
    if (!host.on()) return no('off');
    if (host.paused()) return no('paused');
    const said = host.consent(app);
    if (said === 'deny') return no('not-allowed');
    if (said !== 'allow') { const a = host.ask(app); return no(a === 'asked' ? 'waiting' : a); }
    if (!spoke.has(app) && ![...spoke].some(x => same(x, app))) spoke.add(app);
    const mine = bindings.of(app), scopes = host.scopes(app);
    const buddy = 'buddy' in req && req.do !== 'bind' ? req.buddy : undefined;
    const bound = buddy !== undefined ? bindings.mine(app, buddy) : undefined;
    const lease = buddy !== undefined ? leases.get(buddy) : undefined;
    /* A renewal: the same pose held again by the app that holds it. Free once in a while. */
    const renewal = req.do === 'hold' && lease !== undefined && same(lease.app, app) && lease.pose === req.pose;
    const line = req.do === 'say' ? sayLine(req) : undefined;
    if (!(renewal && leases.free(req.buddy))) {
      const r = limits.take({ app, bound: mine.length, ...(bound ? { buddy: bound.buddy } : {}), ...(line?.fresh ? { line: req.do === 'say' ? req.buddy : '' } : {}) });
      if (r) return no(r);
    }
    /* Any request of the holding app on her renews its lease. */
    if (buddy !== undefined) leases.renew(app, buddy);

    if (req.do === 'hello') return done(id, { api: 2, phase: 'a', can: can(app), bindings: bindingsOf(app), events: eventsPath(app), poses: API_POSES });
    if (req.do === 'list') return list(req.id, app);
    if (req.do === 'bind') {
      if (!scopes.bind) return no('bind-off');
      const had = bindings.labelled(app, req.label);
      if (had) return done(id, { bound: { buddy: had.buddy, label: had.label } });
      if (mine.length >= LIMITS.bindings) return no('too-many');
      if (req.buddy !== undefined && !host.buddies().some(b => b.id === req.buddy)) return no('no-buddy');
      if (declined.get(app.toLowerCase())?.has(req.label.toLowerCase())) return no('declined');
      const k = app.toLowerCase(), t = host.now(), recent = (asked.get(k) ?? []).filter(x => t - x < LIMITS.bindsMs);
      const waiting = bindings.asks.some(x => same(x.app, app) && same(x.label, req.label));
      if (!waiting && bindings.asks.length >= LIMITS.binds) return no('busy');
      if (!waiting && recent.length >= LIMITS.newBinds) return no('rate-limited');
      const a = bindings.ask({ app, label: req.label, ...(req.buddy !== undefined ? { buddy: req.buddy } : {}) });
      if (a === 'busy') return no('busy');
      if (a === 'added') { asked.set(k, [...recent, t]); host.asked(); }
      return done(id, { asked: true });
    }

    const b = host.buddies().find(x => x.id === buddy);
    if (!b) return no('no-buddy');
    if (req.do === 'unbind') {
      if (!bound) return no('not-bound');
      unbind(b.id);
      return done(id);
    }
    if (req.do === 'clear') {
      if (!scopes.talk) return no('talk-off');
      const l = lines.get(b.id), cleared = !!l && same(l.app, app) && (req.bubble === undefined || l.key === req.bubble) && host.now() < l.until;
      if (cleared) { lines.delete(b.id); host.unsay(b.id, app, req.bubble); }
      return done(id, { cleared });
    }
    if (req.do === 'release') {
      if (!bound) return no(bindings.owner(b.id) ? 'bound-elsewhere' : 'not-bound');
      if (lease && same(lease.app, app)) endHold(b.id, 'released');
      return done(id);
    }
    if (!b.copies) return no('not-out');
    if (host.hidden()) return no('hidden');
    if (req.do === 'say') {
      if (!scopes.talk) return no('talk-off');
      lines.set(b.id, { app, key: req.bubble ?? '', until: host.now() + line!.ms });
      host.say(b.id, req.text, app, { ms: line!.ms, badge: !bound || bound.badge, ...(req.bubble !== undefined ? { key: req.bubble } : {}) });
      return done(id);
    }
    if (req.do === 'pose') {
      /* On a buddy who isn't bound to it, an app can only wave, as in version 1, with talk on. */
      if (!bound) {
        if (req.pose !== 'wave') return no(bindings.owner(b.id) ? 'bound-elsewhere' : 'not-bound');
        if (!scopes.talk) return no('talk-off');
        if (!b.wave) return no('cant-do');
        host.play(b.id, PLAY_OF.wave);
        return done(id);
      }
      if (!b.poses.includes(req.pose)) return no('cant-do');
      host.play(b.id, PLAY_OF[req.pose]);
      return done(id);
    }
    /* hold */
    if (!bound) return no(bindings.owner(b.id) ? 'bound-elsewhere' : 'not-bound');
    if (!b.poses.includes(req.pose)) return no('cant-do');
    if (!renewal || lease!.ms !== req.lease * 1000) {
      leases.set(bound.app, b.id, req.pose, req.lease);
      if (!renewal) host.hold(b.id, req.pose);
      arm();
    }
    return done(id, { lease: req.lease });
  }
  /* A line's time, and whether it's new: one with the same bubble id as the app's line still up on her
     replaces it in place, and isn't a new line. */
  function sayLine(req: Extract<Request2, { do: 'say' }>) {
    const l = lines.get(req.buddy), fresh = !(req.bubble !== undefined && l && same(l.app, req.app) && l.key === req.bubble && host.now() < l.until);
    const ms = req.seconds !== undefined ? req.seconds * 1000 : Math.max(LIMITS.sayMin * 1000, Math.min(LIMITS.sayMax * 1000, 2000 + [...req.text].length * 40));
    return { fresh, ms };
  }

  async function list(id: string, app: string): Promise<Reply2> {
    const all = host.buddies(), mine = new Map(bindings.of(app).map(b => [b.buddy, b]));
    const out = all.filter(b => mine.has(b.id) && b.copies).map(b => b.id);
    const where = out.length ? await host.where(out).catch(() => new Map<string, Where[]>()) : new Map<string, Where[]>();
    const buddies: Buddy2[] = all.map(b => {
      const base: Buddy2 = { id: b.id, name: b.name, out: b.copies > 0, copies: b.copies, can: b.wave ? ['wave'] : [] };
      const m = mine.get(b.id);
      return m ? { ...base, bound: true, label: m.label, poses: b.poses, ...(b.copies ? { where: where.get(b.id) ?? [] } : {}) } : base;
    });
    return done(id, { buddies });
  }

  /* She's free again, whoever freed her: her app hears, and what it had going on her ends. */
  function unbind(buddy: string) {
    const b = bindings.unbind(buddy);
    if (!b) return;
    lost(b);
    host.saved();
  }
  function lost(b: Binding) {
    const l = leases.get(b.buddy);
    if (l && same(l.app, b.app)) endHold(b.buddy, 'person');
    tell(b.app, { e: 'unbound', buddy: b.buddy, label: b.label });
  }

  return {
    leases,
    get limits() { return limits; },
    /* A request, as raw JSON from any road, and its reply, or null when there's nobody to reply to. */
    async handle(raw: string): Promise<Reply2 | null> {
      const p = parse2(raw), id = p.ok ? p.req.id : p.id;
      if (!limits.door()) { host.note('api 2: refused rate-limited, everyone'); return id ? refused(id, 'rate-limited') : null; }
      if (!p.ok) { host.note(`api 2: refused ${p.error}${p.id ? '' : ', no reply'}`); return p.id ? refused(p.id, p.error) : null; }
      const r = await decide(p.req);
      host.note(`api 2 ${p.req.do}: ${r.ok ? 'done' : r.error}`);
      return r;
    },

    /* The person, in the Manager. A bind question answered with a buddy, or null for Not now. */
    answer(app: string, label: string, buddy: string | null) {
      const a = bindings.take(app, label);
      if (!a) return false;
      if (buddy === null || !allowed(a.app)) { decline(a.app, a.label); tell(a.app, { e: 'bind-declined', label: a.label }); host.saved(); return true; }
      const r = bindings.bind(a.app, a.label, buddy);
      if (!r) { tell(a.app, { e: 'bind-declined', label: a.label }); host.saved(); return true; }
      for (const b of r.lost) lost(b);
      tell(r.added.app, { e: 'bound', buddy, label: r.added.label });
      host.saved();
      return true;
    },
    unbind,
    badge(buddy: string, on: boolean) { if (bindings.badge(buddy, on)) host.saved(); },
    /* An app removed, or turned off: its holds end, its questions go, and it's told it lost each
       buddy, though it's no longer allowed to hear it. Its bindings go only when removed. */
    forget(app: string, bindingsToo: boolean) {
      for (const l of leases.all) if (same(l.app, app)) endHold(l.buddy, 'person');
      bindings.dropAsks(app);
      if (bindingsToo) bindings.forget(app);
      host.saved();
    },
    /* The API turned off: every hold ends and every question goes. Bindings stay. */
    off() { for (const l of leases.all) endHold(l.buddy, 'person'); bindings.dropAsks(); host.saved(); },
    /* She was deleted: her app hears, and loses her. */
    removed(buddy: string) {
      const b = bindings.owner(buddy);
      if (b) tell(b.app, { e: 'library-changed', buddy, removed: true });
      unbind(buddy);
      lines.delete(buddy);
    },

    /* What the person did to one copy, from the world. Picking her up, or a hold the world couldn't
       start because she was in the person's hand, ends the hold. */
    heard(copyId: string, what: 'clicked' | 'picked-up' | 'thrown' | 'landed' | 'hold-ended', where?: Where) {
      const { buddy, copy } = copyOf(copyId);
      if (what === 'hold-ended') return endHold(buddy, 'person');
      tellOwner(buddy, { e: what, buddy, copy, ...(where ? { where } : {}) });
      if (what === 'picked-up') endHold(buddy, 'person');
      if (what !== 'clicked') return;
      const t = host.now(), last = clicks.get(copyId);
      if (last !== undefined && t - last <= LIMITS.doubleMs) { clicks.delete(copyId); tellOwner(buddy, { e: 'double-clicked', buddy, copy }); }
      else clicks.set(copyId, t);
      if (clicks.size > 256) clicks.delete(clicks.keys().next().value!);
    },
    /* What the hub shows now. The first time is only noted; after that each change is told, and the
       person's own changes win: a buddy sent home, hiding everyone or pausing ends her holds. */
    observe(now: Seen) {
      const was = seen;
      seen = { paused: now.paused, hidden: now.hidden, out: new Map(now.out), names: new Map(now.names) };
      if (!was) return;
      if (now.paused !== was.paused) { if (now.paused) for (const l of leases.all) endHold(l.buddy, 'person'); tellAll({ e: now.paused ? 'paused' : 'resumed' }); }
      if (now.hidden !== was.hidden) { if (now.hidden) for (const l of leases.all) endHold(l.buddy, 'person'); tellAll({ e: now.hidden ? 'hidden' : 'shown' }); }
      for (const b of bindings.list) {
        const before = was.out.get(b.buddy) ?? 0, after = now.out.get(b.buddy) ?? 0;
        if (before && !after) { endHold(b.buddy, 'person'); tell(b.app, { e: 'sent-home', buddy: b.buddy }); }
        else if (!before && after) tell(b.app, { e: 'called-out', buddy: b.buddy });
        /* a copy called while she's held holds too */
        else if (after > before) { const l = leases.get(b.buddy); if (l) host.hold(b.buddy, l.pose); }
        const name = now.names.get(b.buddy), had = was.names.get(b.buddy);
        if (name !== undefined && had !== undefined && name !== had) tell(b.app, { e: 'library-changed', buddy: b.buddy, name });
      }
    },
    started() { tellAll({ e: 'app-started' }); },
    quitting() { tellAll({ e: 'app-quitting' }); }
  };
}
export type Core = ReturnType<typeof createCore>;
