/* The local API, version 2: what's decided for each request, whatever road it came by. Bindings the
   person confirmed, poses, holds under a lease, lines with a bubble id, and events back to each app.
   It knows nothing of launches, files or sockets: phase A's road (road-a.ts) hands requests in and
   carries replies and events out, and phase B's socket will be one more road. It knows nothing of
   the world either: the hub hands in what it knows and does what this says.

   Phase A can't tell who's asking: any program on the PC can use any app's name. So nothing here is
   disruptive: everything an app can do is visible and gone in seconds, a bind always needs the
   person in the Manager, and the person always wins. See docs/local-api.md, Version 2.

   An app is known by one name everywhere: the one the person allowed (host.name), whatever case a
   request spells it in. */
import type { AppLine } from '@buddies/engine';
import { sameBinding, type Binding, type Bindings, type Kept } from './bindings';
import { eventsPath, type EventBody, type Events, type HoldEnd } from './events';
import { createLeases, type Lease } from './leases';
import { createLimits } from './limits';
import { readRequest, type Consent, type Read } from '../local-api';
import { ACTIONS, API_POSES, LIMITS, PLAY_OF, parseRead2, refused, type Action, type Binding2, type Buddy2, type Error2, type Reply2, type Request2, type Where } from './schema';

/* A buddy as the hub knows her: `poses`, which of API_POSES she has her own art for; `wave`, whether
   version 1's wave is hers to do. */
export interface HubBuddy { id: string; name: string; copies: number; poses: string[]; wave: boolean }
/* What the person allows an app beyond being allowed at all: its lines and waves, its events, and
   asking for buddies. All on until the person turns one off. */
export interface Scopes { talk: boolean; events: boolean; bind: boolean }

export interface CoreHost {
  now(): number;
  note(line: string): void;
  /* A timer, and, where the host can, a way to call it off. */
  after(ms: number, f: () => void): void | (() => void);
  /* Whether version 2 can run at all: not in stress mode (--buddies). The switch is the person's, kept
     with the bindings. */
  live(): boolean;
  ready(): boolean; paused(): boolean; hidden(): boolean;
  consent(app: string): Consent;
  /* The name the person allowed an app by, for a name in any case. Only asked of allowed apps. */
  name(app: string): string;
  /* Ask the person about a new app, as version 1 does. */
  ask(app: string): 'asked' | 'busy' | 'full';
  scopes(app: string): Scopes;
  buddies(): HubBuddy[];
  /* Every copy of her plays this behaviour once, as another app asked, under her generation now: the
     world plays it only if that's still hers when it comes to (rule: checked when it plays). */
  play(buddy: string, behaviour: string, gen: number): void;
  /* Every copy of her holds this pose, or lets go. */
  hold(buddy: string, pose: string | null): void;
  /* Her generation is new: nothing an app asked for under an older one goes on with any copy of her.
     Its hold ends, and a pose still waiting won't play. */
  drop(buddy: string, gen: number): void;
  /* A line on her first copy, and taking it back. */
  say(buddy: string, text: string, app: string, o: AppLine): void;
  unsay(buddy: string, app: string, key?: string): void;
  /* Where each copy of these buddies is, and what she's doing, as soon as the world says. */
  where(buddies: string[]): Promise<Map<string, Where[]>>;
  /* A bind question's id, never repeated, even across runs. */
  nonce(): string;
  /* A bind question is waiting: show the Manager. */
  asked(): void;
  /* The switch or the bindings changed: a settings write is due. True once one holding the change is
     on disk, false if the write that would have held it failed (the change stays, for the next). */
  saved(): Promise<boolean>;
  /* What the Manager shows changed: every window hears. */
  shown(): void;
  /* An app's events are gone: its file goes. With no app, every events file no app has a log for
     goes, whatever generation it's from. */
  cleared(app?: string): void;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const key = (app: string) => app.toLowerCase();
/* A copy's world id is her id, then ~n for every copy after the first: roster.ts. */
export const copyOf = (id: string) => { const i = id.indexOf('~'); return i < 0 ? { buddy: id, copy: 0 } : { buddy: id.slice(0, i), copy: Number(id.slice(i + 1)) || 0 }; };
/* What the hub saw last, to tell apps what changed. */
export interface Seen { paused: boolean; hidden: boolean; out: Map<string, number>; names: Map<string, string> }

/* `closing`: made while Desktop Buddies is already quitting (settings read late), so it starts closed. */
export function createCore(host: CoreHost, bindings: Bindings, events: Events, closing = false) {
  const leases = createLeases(host.now), limits = createLimits(host.now);
  /* Apps that spoke version 2 this run, by key: with the bound ones, they hear what's said to every
     app. Only allowed apps get here, and Remove takes one off, so it's never more than they are. */
  const spoke = new Map<string, string>();
  /* The last line an app put on each buddy, by her id, so one with the same bubble id replaces it. */
  const lines = new Map<string, { app: string; key: string; until: number }>();
  /* Each copy's last click, for a double-click. */
  const clicks = new Map<string, number>();
  /* Each app's new bind questions, which show the Manager, and the labels the person said Not now to
     this run, so an app can't keep a window coming up. By key; Remove takes an app's away. */
  const asked = new Map<string, number[]>(), declined = new Map<string, Set<string>>();
  function decline(app: string, label: string) {
    const k = key(app), set = declined.get(k) ?? new Set<string>();
    if (set.size >= LIMITS.declined) set.delete(set.values().next().value!);
    set.add(label.toLowerCase()); declined.set(k, set);
  }
  let seen: Seen | null = null;
  /* Quitting: nothing more is written, so nothing can hold up a save of the Maker's. */

  const allowed = (app: string) => host.consent(app) === 'allow';
  /* On: the person's switch, in effect, outside stress mode. */
  const on = () => host.live() && bindings.on;
  /* An app hears only while the API is on, if the person allowed it, with its events on. */
  const hears = (app: string) => !closing && on() && allowed(app) && host.scopes(app).events;
  function tell(app: string, body: EventBody) { if (hears(app)) events.add(app, body); }
  /* An app that asks has a file for this run from then on, if it hears, so it never reads one left
     from a run before: true once it's on disk. */
  const opened = (app: string) => hears(app) ? events.open(app) : Promise.resolve(true);

  /* Each buddy's generation: new whenever what's in effect for her changes (a bind, an unbind, the
     switch). A pose an app asks for carries hers, and the world drops it if she's had a new one by
     the time it would play, however long it waited. */
  const gens = new Map<string, number>();
  let lastGen = 0;
  const genOf = (buddy: string) => gens.get(buddy) ?? 0;
  function drop(buddy: string) { const g = ++lastGen; gens.set(buddy, g); host.drop(buddy, g); }

  /* Every change to the switch or the bindings goes through here, whoever made it. What's in effect
     after it is compared with before: what an app lost it loses now (its hold on her ends, and she
     has a new generation), and whatever's new in effect starts a new generation too. */
  function changing<T>(f: () => T): T {
    const before = bindings.list, wasOn = on();
    const r = f();
    effect(before, wasOn);
    return r;
  }
  function effect(before: Binding[], wasOn: boolean) {
    const after = bindings.list, isOn = on();
    if (wasOn && !isOn) return offNow();
    for (const b of before) {
      if (after.some(x => sameBinding(x, b))) continue;
      const l = leases.get(b.buddy);
      if (l && same(l.app, b.app)) endHold(b.buddy, 'person');
      drop(b.buddy);
    }
    for (const b of after) if (!before.some(x => sameBinding(x, b))) drop(b.buddy);
    if (!wasOn && isOn) for (const b of host.buddies()) drop(b.id);
  }
  /* The API went off: every hold ends, every buddy has a new generation, every question goes, and
     every app's events, file and all. */
  function offNow() {
    for (const l of leases.all) endHold(l.buddy, 'person');
    for (const b of host.buddies()) drop(b.id);
    bindings.dropAsks();
    for (const app of events.forgetAll()) host.cleared(app);
    host.cleared();
  }
  /* What's saved changed: whoever gained or lost a buddy is told, now that it's on disk. Her label
     changing is only a new `bound`. */
  function announce(was: Kept, now: Kept) {
    for (const b of was.bound) if (!now.bound.some(x => x.buddy === b.buddy && same(x.app, b.app))) tell(b.app, { e: 'unbound', buddy: b.buddy, label: b.label });
    for (const b of now.bound) if (!was.bound.some(x => sameBinding(x, b))) tell(b.app, { e: 'bound', buddy: b.buddy, label: b.label });
    host.shown();
  }
  function tellOwner(buddy: string, body: EventBody) { const b = bindings.owner(buddy); if (b) tell(b.app, body); }
  /* What every app that's listening hears: those bound to a buddy, and those that spoke version 2
     this run. Each app once. */
  function listeners() {
    const names = new Map<string, string>(spoke);
    for (const b of bindings.list) if (!names.has(key(b.app))) names.set(key(b.app), b.app);
    return [...names.values()];
  }
  const tellAll = (body: EventBody) => { for (const app of listeners()) tell(app, body); };

  /* Every hold that ends ends here, however it ends: the person, the app letting go, her art, or its
     lease running out (sweep). It's logged before the world hears, so what's drawn after the line is
     drawn after the hold ended; then she lets go, and the app that held her hears why. */
  function finish(l: Lease, why: HoldEnd) {
    host.note(`api 2: a hold ended: ${why}`);
    host.hold(l.buddy, null);
    tell(l.app, { e: 'hold-ended', buddy: l.buddy, why });
  }
  /* Her hold ends, if she has one. */
  function endHold(buddy: string, why: HoldEnd) {
    const l = leases.end(buddy);
    if (l) finish(l, why);
  }
  /* One timer, for the first lease to end: a sooner one replaces it, called off where the host can,
     and one that's been replaced does nothing when it fires. So there's never more than one live,
     however leases come and go. */
  let armed: { at: number; off?: () => void } | null = null, timer = 0;
  function disarm() { armed?.off?.(); armed = null; timer++; }
  function arm() {
    const wait = leases.next();
    if (wait === null) { disarm(); return; }
    const at = host.now() + wait;
    if (armed && armed.at <= at) return;
    disarm();
    const mine = timer;
    const off = host.after(wait + 1, () => { if (mine !== timer) return; armed = null; sweep(); });
    armed = { at, ...(off ? { off } : {}) };
  }
  /* For tests: whether a timer is live, and when it fires. */
  const armedAt = () => armed?.at ?? null;
  /* Leases whose time is up end, whether the timer got there first or a request did. */
  function sweep() {
    for (const l of leases.expired()) finish(l, 'lease');
    arm();
  }

  /* Requests refused for a limit are counted, not each logged, so a flood can't queue a log write per
     launch: one line when it starts, and one with how many more when a request next gets through. */
  let hushed = 0;
  function limited() {
    if (!hushed) host.note('api 2: refused rate-limited; more are counted, not logged');
    hushed++;
  }
  function unhush() {
    if (hushed > 1) host.note(`api 2: ${hushed - 1} more refused rate-limited`);
    hushed = 0;
  }

  const bindingsOf = (app: string): Binding2[] => bindings.of(app).map(b => ({ buddy: b.buddy, label: b.label }));
  /* What this app may ask for now: everything but what the person turned off. */
  function can(app: string): Action[] {
    const s = host.scopes(app);
    return ACTIONS.filter(a => (a !== 'bind' || s.bind) && (a !== 'say' && a !== 'clear' || s.talk));
  }

  function done(id: string, more: Omit<Extract<Reply2, { ok: true }>, 'v' | 'id' | 'ok'> = {}): Reply2 { return { v: 2, id, ok: true, ...more }; }

  /* A renewal: the same pose held again, by the app that holds her, before its lease is up. Free once
     in a while: true, and noted, if this one is. */
  function freeRenewal(req: Request2, app: string) {
    if (req.do !== 'hold') return false;
    const l = leases.get(req.buddy);
    return !!l && same(l.app, app) && l.pose === req.pose && host.now() < l.until && leases.free(req.buddy);
  }

  /* Decided at once, in the order requests came; only list waits, for where everyone is. `app`: the
     name the person allowed it by, or null if it isn't allowed. `free`: a renewal that costs nothing. */
  function decide(req: Request2, app: string | null, free: boolean): Reply2 | Promise<Reply2> {
    const { id } = req;
    const no = (e: Error2) => refused(id, e);
    if (!host.ready()) return no('not-ready');
    if (!on()) return no('off');
    if (host.paused()) return no('paused');
    if (app === null) {
      if (host.consent(req.app) === 'deny') return no('not-allowed');
      const a = host.ask(req.app);
      return no(a === 'asked' ? 'waiting' : a);
    }
    if (!spoke.has(key(app))) spoke.set(key(app), app);
    if (req.do !== 'hello') void opened(app);
    const mine = bindings.of(app), scopes = host.scopes(app);
    const buddy = 'buddy' in req ? req.buddy : undefined;
    const bound = buddy !== undefined ? bindings.mine(app, buddy) : undefined;
    const line = req.do === 'say' ? sayLine(req, app) : undefined;
    /* Her limit and the screen's are checked first and charged only for what's done: a refused line
       puts nothing up, so it costs no line. */
    const cost = { app, bound: mine.length, ...(bound ? { buddy: bound.buddy } : {}), ...(line?.fresh && req.do === 'say' ? { line: req.buddy } : {}) };
    if (!free) { const r = limits.check(cost); if (r) return no(r); }
    const r = act(req, app, scopes, mine.length, bound, line);
    /* list, or an unbind waiting for the disk: either is done as far as limits go. */
    if (r instanceof Promise) { if (!free) limits.charge(cost); return r; }
    if (r.ok && !free) limits.charge(cost);
    /* Any request of the holding app on her that's done renews its lease. */
    if (buddy !== undefined && r.ok) leases.renew(app, buddy);
    return r;
  }

  function act(req: Request2, app: string, scopes: { talk: boolean; bind: boolean }, count: number, bound: Binding | undefined, line: ReturnType<typeof sayLine> | undefined): Reply2 | Promise<Reply2> {
    const { id } = req;
    const no = (e: Error2) => refused(id, e);
    /* Only once this run's file is on disk in place of any old one, and as things are then. Where its
       events are is said only to an app that hears them: with its events off, whatever file of its
       may still be on disk isn't one to read. */
    if (req.do === 'hello') return opened(app).then(ok => !ok ? no('not-saved') : !on() ? no('off') : !allowed(app) ? no('not-allowed')
      : done(id, { api: 2, phase: 'a', can: can(app), bindings: bindingsOf(app), ...(hears(app) ? { events: eventsPath(app) } : {}), poses: API_POSES }));
    if (req.do === 'list') return list(id, app);
    if (req.do === 'bind') {
      if (!scopes.bind) return no('bind-off');
      const had = bindings.labelled(app, req.label);
      if (had) return done(id, { bound: { buddy: had.buddy, label: had.label } });
      if (count >= LIMITS.bindings) return no('too-many');
      if (req.buddy !== undefined && !host.buddies().some(b => b.id === req.buddy)) return no('no-buddy');
      if (declined.get(key(app))?.has(req.label.toLowerCase())) return no('declined');
      const t = host.now(), recent = (asked.get(key(app)) ?? []).filter(x => t - x < LIMITS.bindsMs);
      const waiting = bindings.asks.some(x => same(x.app, app) && same(x.label, req.label));
      if (!waiting && bindings.asks.length >= LIMITS.binds) return no('busy');
      if (!waiting && recent.length >= LIMITS.newBinds) return no('rate-limited');
      const a = bindings.ask({ ask: host.nonce(), app, label: req.label, ...(req.buddy !== undefined ? { buddy: req.buddy } : {}) });
      if (a === 'busy') return no('busy');
      if (a === 'added') { asked.set(key(app), [...recent, t]); host.asked(); }
      return done(id, { asked: true });
    }

    const b = host.buddies().find(x => x.id === req.buddy);
    if (!b) return no('no-buddy');
    const lease = leases.get(b.id);
    if (req.do === 'unbind') {
      if (!bound) return no('not-bound');
      /* She's free at once; the app hears ok once that's on disk. */
      return unbind(b.id).then(ok => ok ? done(id) : no('not-saved'));
    }
    if (req.do === 'clear') {
      if (!scopes.talk) return no('talk-off');
      const l = lines.get(b.id), cleared = !!l && l.app === app && (req.bubble === undefined || l.key === req.bubble) && host.now() < l.until;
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
      /* A wave is a greeting, on any buddy, so it's Lines and waves', bound or not. On a buddy who isn't
         bound to it, a wave is all an app can ask for, as in version 1. */
      if (req.pose === 'wave' && !scopes.talk) return no('talk-off');
      if (!bound) {
        if (req.pose !== 'wave') return no(bindings.owner(b.id) ? 'bound-elsewhere' : 'not-bound');
        if (!b.wave) return no('cant-do');
        host.play(b.id, PLAY_OF.wave, genOf(b.id));
        return done(id);
      }
      if (!b.poses.includes(req.pose)) return no('cant-do');
      host.play(b.id, PLAY_OF[req.pose], genOf(b.id));
      return done(id);
    }
    /* hold */
    if (!bound) return no(bindings.owner(b.id) ? 'bound-elsewhere' : 'not-bound');
    if (!b.poses.includes(req.pose)) return no('cant-do');
    const again = lease !== undefined && same(lease.app, app) && lease.pose === req.pose;
    if (!again || lease.ms !== req.lease * 1000) {
      leases.set(bound.app, b.id, req.pose, req.lease);
      if (!again) host.hold(b.id, req.pose);
      arm();
    }
    return done(id, { lease: req.lease });
  }
  /* A line's time, and whether it's new: one with the same bubble id as the app's line still up on her
     replaces it in place, and isn't a new line. */
  function sayLine(req: Extract<Request2, { do: 'say' }>, app: string) {
    const l = lines.get(req.buddy), fresh = !(req.bubble !== undefined && l && l.app === app && l.key === req.bubble && host.now() < l.until);
    const ms = req.seconds !== undefined ? req.seconds * 1000 : Math.max(LIMITS.sayMin * 1000, Math.min(LIMITS.sayMax * 1000, 2000 + [...req.text].length * 40));
    return { fresh, ms };
  }

  async function list(id: string, app: string): Promise<Reply2> {
    const asked = bindings.of(app).map(b => b.buddy);
    const out = host.buddies().filter(b => asked.includes(b.id) && b.copies).map(b => b.id);
    const where = out.length ? await host.where(out).catch(() => new Map<string, Where[]>()) : new Map<string, Where[]>();
    /* The world took its time: what's said is as things are now. The API turned off or the app removed
       meanwhile, it hears nothing, and only buddies still bound to it are described. */
    if (!on()) return refused(id, 'off');
    if (!allowed(app)) return refused(id, 'not-allowed');
    const all = host.buddies(), mine = new Map(bindings.of(app).map(b => [b.buddy, b]));
    const buddies: Buddy2[] = all.map(b => {
      const base: Buddy2 = { id: b.id, name: b.name, out: b.copies > 0, copies: b.copies, can: b.wave ? ['wave'] : [] };
      const m = mine.get(b.id);
      return m ? { ...base, bound: true, label: m.label, poses: b.poses, ...(b.copies ? { where: where.get(b.id) ?? [] } : {}) } : base;
    });
    return done(id, { buddies });
  }

  /* She's free again, whoever freed her: what her app had going on her ends now, and it hears once
     that's on disk. True once it is. */
  function unbind(buddy: string): Promise<boolean> {
    if (!changing(() => bindings.unbind(buddy))) return Promise.resolve(true);
    return host.saved();
  }
  /* A request, as readRequest (local-api.ts) read it once for every version, and its reply, or
     null when there's nobody to reply to. Every request is counted before anything else is done
     with it: one from an app the person allowed against that app's limits, any other at the door,
     whatever name it gives. */
  async function handleRead(read: Read): Promise<Reply2 | null> {
    sweep();
    const p = parseRead2(read), id = p.ok ? p.req.id : p.id;
    const app = p.ok && host.consent(p.req.app) === 'allow' ? host.name(p.req.app) : null;
    const free = p.ok && app !== null && freeRenewal(p.req, app);
    /* Every request draws from everyone's one bucket, a free renewal too: free only of its app's part. */
    const through = free ? limits.renew() : app !== null ? limits.enter(app, bindings.of(app).length) : limits.door();
    if (!through) { limited(); return id ? refused(id, 'rate-limited') : null; }
    if (hushed) unhush();
    if (!p.ok) { host.note(`api 2: refused ${p.error}${p.id ? '' : ', no reply'}`); return p.id ? refused(p.id, p.error) : null; }
    const r = await decide(p.req, app, free);
    host.note(`api 2 ${p.req.do}: ${r.ok ? 'done' : r.error}`);
    return r;
  }

  /* This app's events go, and its file: numbering starts again, under a new `run`. */
  function mute(app: string) { events.forget(app); host.cleared(app); }

  return {
    leases,
    armedAt,
    /* Her generation now: what version 1's wave carries, so it's dropped like any pose an app asked
       for once she has a new one (the API off, say). */
    gen: genOf,
    get limits() { return limits; },
    handleRead,
    /* The same, from raw JSON: tests, and nothing else. */
    handle: (raw: string) => handleRead(readRequest(raw)),

    /* The person, in the Manager: the bind question with this id answered with a buddy, or null for
       Not now. An answer to a question that's gone (answered already, or asked again since under a
       new id) does nothing. A bind is in effect, and the app hears, once it's on disk. */
    answer(ask: string, buddy: string | null) {
      const a = bindings.take(ask);
      if (!a) return false;
      if (buddy === null || !allowed(a.app)) { decline(a.app, a.label); tell(a.app, { e: 'bind-declined', label: a.label }); host.shown(); return true; }
      if (!changing(() => bindings.bind(a.app, a.label, buddy))) { tell(a.app, { e: 'bind-declined', label: a.label }); host.shown(); return true; }
      void host.saved();
      return true;
    },
    unbind,
    badge(buddy: string, show: boolean) { return bindings.badge(buddy, show) ? host.saved() : Promise.resolve(true); },
    /* The person's switch for every app. Off holds at once; on, once it's saved. */
    switch(to: boolean) { return changing(() => bindings.switch(to)) ? host.saved() : Promise.resolve(true); },
    /* On, in effect. */
    get on() { return on(); },
    /* An app's events turned off: what it had goes, file and all. */
    mute,
    /* An app's asking turned off: its questions go. */
    unask(app: string) { if (bindings.dropAsks(app).length) host.shown(); },
    /* An app removed: its holds end, its questions and bindings go, and so does everything kept for it,
       its events file too. */
    forget(app: string) {
      for (const l of leases.all) if (same(l.app, app)) endHold(l.buddy, 'person');
      bindings.dropAsks(app);
      const gone = changing(() => bindings.forget(app));
      spoke.delete(key(app)); asked.delete(key(app)); declined.delete(key(app));
      mute(app);
      return gone.length ? host.saved() : Promise.resolve(true);
    },
    /* She was deleted: her app hears, and loses her. */
    removed(buddy: string) {
      const b = bindings.owner(buddy);
      if (b) tell(b.app, { e: 'library-changed', buddy, removed: true });
      void unbind(buddy);
      lines.delete(buddy);
      gens.delete(buddy);
    },
    /* The library as it is when Desktop Buddies starts: a binding to a buddy who isn't in it goes, so
       one deleted just before a stop can't come back with a buddy imported later under her id. Its
       app hears once that's on disk. */
    prune(known: Set<string>) {
      const gone = changing(() => bindings.keep(known));
      if (gone.length) void host.saved();
      return gone.length;
    },
    /* A buddy new to the library under this id: nothing bound before, or about to be, can drive her. */
    arrived(buddy: string) { void unbind(buddy); },
    /* A settings write starts: what it holds for version 2. `commit` once it's on disk: that's saved
       then, what's in effect follows, and the apps it changed for are told. */
    begin() {
      const w = bindings.begin();
      return {
        kept: w.kept,
        commit() { const before = bindings.list, wasOn = on(); const { was, now } = w.commit(); effect(before, wasOn); announce(was, now); }
      };
    },
    /* Her art changed: a hold in a pose she has no art of her own for any more ends. */
    art() {
      const all = host.buddies();
      for (const l of leases.all) if (!all.find(b => b.id === l.buddy)?.poses.includes(l.pose)) endHold(l.buddy, 'art');
    },
    /* A version 1 line went up on her, over whatever an app had there. */
    said(buddy: string) { lines.delete(buddy); },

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
        const name = now.names.get(b.buddy), had = was.names.get(b.buddy);
        if (name !== undefined && had !== undefined && name !== had) tell(b.app, { e: 'library-changed', buddy: b.buddy, name });
      }
    },
    started() { tellAll({ e: 'app-started' }); },
    /* Nothing more is written: an app learns Desktop Buddies is gone when its events stop and a request
       starts it, as phase A can't promise to write anything in the time a quit gives. */
    quitting() { closing = true; }
  };
}
export type Core = ReturnType<typeof createCore>;
