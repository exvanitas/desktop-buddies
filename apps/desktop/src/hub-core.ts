/* The hub: the one page that lives for the whole run. It owns the world, the tray menu, the
   overlays, the library and the Manager's window. The exe reports facts, the Manager sends
   commands, and this decides what to do with them. It knows nothing of pages or workers: the Shell,
   `send` and the wire come in, so tests can drive it. */
import { EXTENSION, hasArt, newCharacter, read, saveName, write, type Buddy, type PoseKey } from '@buddies/buddy-file';
import { canDo, type BuddyData } from '@buddies/engine';
import { badFile, broke, changedSinceDelete, settingsNotSaved, changedSinceImport, gone, keptAsNew, lastEditLost, notDeleted, notExported, notOpened, notReadBack, notReady, notSaved, notSet, notStored, startupInWindows, notWritten, reason, saveOpen, tooMany, tooManyWaiting, askGone, type Failure, type Problem } from './failures';
import type { Area, FromWorld, Message } from './host';
import { bindingsIn, bindingsOut, createBindings, type Binding } from './api2/bindings';
import { copyOf, createCore, type HubBuddy } from './api2/core';
import { EVENTS, createEvents, eventsName } from './api2/events';
import { createRoadA, notRunning2 } from './api2/road-a';
import { API_POSES, type Where } from './api2/schema';
import { createBuddyMenu } from './buddy-menu';
import { createLibrary, type Prepared, type Shelved } from './library';
import { API_ACTIONS, LIMITS, apiArg, createLocalApi, notRunning, readRequest, validApp, type ApiAction } from './local-api';
import { createLogGate } from './log-gate';
import { NotOpen, createSaver } from './saver';
import { PLAYS, type Answer, type ApiApp, type Scope, type BuddyRow, type Command, type Exported, type HubState, type Imported, type MakerOpened, type MakerSaved, type Said } from './manager-api';
import { createMakerWindows } from './maker-window';
import { createManagerWindow } from './manager-window';
import { overlayRect } from './overlay-rect';
import { createRevisions } from './revisions';
import { randomStart } from './random-start';
import { MAX_COPIES, copyId, createRoster } from './roster';
import { changes, createScreens } from './screens';
import { MIN_API, text, type Monitor, type Opened, type Shell, type System, type WindowEntry } from './shell';
import { BUDDY, iconFor, mainScale, menu } from './tray';
import { exeWindows, type Seen, type WindowSource } from './window-source';
import { appsIn } from './window-terrain';
import type { Wire } from './wire';
import { MODES, lookChange, sameLook, lookOf, type Look, type Mode } from '@buddies/peel/theme';

export interface HubIO {
  shell: Shell; send(m: Message): void; seed(): Promise<string | null>; after(ms: number, f: () => void): void | (() => void); wire: Wire<Said>;
  /* The right-click menu's own channel, so the overlays and the menu page don't hear the Manager's and
     the Maker's traffic, which can carry whole buddy files. The main wire if none. */
  menuWire?: Wire<Said>;
  /* the exe's tracker unless told otherwise */
  windows?: WindowSource;
  /* The clock the local API's limits go by, monotonic, and a plain wait, for a deadline that
     can't hang on the exe. `wall`: the time version 2's events carry, as Date.now. */
  now?: () => number; wait?: (ms: number) => Promise<void>; wall?: () => number;
  /* The theme a page of this app saved, whatever it says, or null if none ever did. Read once, as the
     hub starts, before any window of this run can write there; only a first run of a version with
     palettes uses it. */
  pageTheme?: () => string | null;
  /* the first-run rule; tests swap in a wrong one to show the walk over every case catches it */
  firstLook?: typeof startLook;
}
/* `n` tells this overlay window from any other the hub opened, on its monitor or before it.
   `trace`: log what the hit test makes of the cursor, for the smoke run's hunt. */
export interface OverlayBoot { me: Area; mode: string; n: number; trace?: boolean }

const SETTINGS = 'settings.json', DAMAGED = 'settings.damaged.json';
const RETRY_MS = 2000, RETRY_MAX_MS = 60000; /* what failed: try again, slower each time */
const MAX_FAILURES = 20;
/* noSeed: someone has deleted a buddy, so an empty library is what they want. walk: only there when
   false. exclude: apps to stay off, by exe name in lower case. api: only there when other apps may
   ask, and apiApps the person's answer for each app that has. names and talk: Show names and
   Buddies talk, only there when false. quiet: the buddies muted one by one, by id. look: the palette
   and dark or light, which a run before palettes didn't write. */
interface Settings { out?: string[]; noSeed?: boolean; walk?: boolean; exclude?: string[]; api?: boolean; apiApps?: ApiApp[]; apiBound?: Binding[]; names?: boolean; talk?: boolean; quiet?: string[]; look?: Look }
/* What settings.json said about the look, as the hub read it: no file at all, which may be a fresh
   install or a 1.0.0 one that never wrote it; a file, damaged or not, with no look in it, which is an
   install from before palettes; or a look. */
export type LookRead = 'none' | 'old' | Look;
/* The look a run starts with, the first time a version with palettes runs. A fresh install, with no
   file, no buddy and no theme a page saved, starts on Mural following Windows. Anything else was here
   before palettes and keeps what it had: Classic, in the mode its windows saved, else dark, as 1.0.0
   showed it. After that it's the file's. `existing`: a settings file, or someone in the library this run
   didn't put there. `pageTheme`: what a page saved, any value; one that isn't a mode counts as dark. */
export function startLook(read: LookRead, existing: boolean, pageTheme: string | null): Look {
  if (read === 'none' && !existing && pageTheme === null) return { palette: 'warm', mode: 'system' };
  if (read === 'none' || read === 'old') return { palette: 'classic', mode: MODES.includes(pageTheme as Mode) ? pageTheme as Mode : 'dark' };
  return read;
}
const MAX_API_APPS = 100;
/* A start for a request has this long to write its reply, then it quits. */
const COLD_MS = 2000;
const OK: Answer<never> = { ok: true };
/* Files waiting on a question, or sent from outside and not looked at yet, are held in memory, so
   only so many, and so much. The size is in characters of the file's text, which for a buddy file
   is about its bytes: it's JSON with its images in base64. */
const MAX_WAITING = 50, MAX_WAITING_CHARS = 256e6;
/* A Maker save this slow says in the log where its time went. */
const SLOW_SAVE_MS = 1000, SAVE_WATCH_MS = 10000;
/* A page waits 30 s for an answer. While the hub gets somewhere it says so, at most this often. */
export const WORKING_MS = 5000;
/* These wait on a person or on a page, and the tray, monitors and imports can't wait for that. */
const OFF_QUEUE: ReadonlySet<Command['k']> = new Set(['export', 'maker', 'save-page']);

/* What the app takes from the exe's raw arguments. */
export function options(args: string[]) {
  const value = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const n = Number(value('--buddies'));
  /* `api`: this launch is an app asking something, which a running app answers. */
  return { mode: value('--mode') || 'demo', copies: Number.isInteger(n) && n > 0 ? Math.min(n, MAX_COPIES) : null, trace: args.includes('--trace-hits'), manager: !args.includes('--no-manager'), api: apiArg(args) };
}
const label = (a: Pick<Area, 'i'>) => 'overlay' + a.i;
/* What a settings file says, field by field: each one that reads is kept, one that doesn't is dropped.
   A file that isn't an object, or whose list of who's out makes no sense, is damaged, and seeds
   nothing, as 1.0.0's did, as it may have said the library is meant to be empty. A bad exclude list
   costs that list, not who's out, and so does a bad list of apps. */
export function readSettings(body: string): { s: Settings; damaged: boolean } {
  let v: unknown;
  try { v = JSON.parse(body); } catch { v = null; }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return { s: {}, damaged: true };
  const r = v as Record<string, unknown>, flag = (k: 'noSeed' | 'walk' | 'names' | 'talk') => typeof r[k] === 'boolean' ? { [k]: r[k] as boolean } : {};
  const outOk = Array.isArray(r.out) && r.out.every(id => typeof id === 'string'), look = lookOf(r.look);
  return {
    s: {
      ...(outOk ? { out: r.out as string[] } : {}), ...flag('noSeed'), ...flag('walk'), ...flag('names'), ...flag('talk'),
      exclude: Array.isArray(r.exclude) ? r.exclude.filter(a => typeof a === 'string').map(a => a.toLowerCase()) : [], api: r.api === true, apiApps: apiAppsIn(r.apiApps), apiBound: bindingsIn(r.apiBound),
      quiet: Array.isArray(r.quiet) ? [...new Set(r.quiet.filter(id => typeof id === 'string'))] : [], ...(look ? { look } : {})
    },
    damaged: r.out !== undefined && !outOk
  };
}
/* Each app once, by its name in any case, with a real answer. A switch is kept only when it's off. */
function apiAppsIn(list: unknown): ApiApp[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>(), out: ApiApp[] = [];
  for (const a of list as Partial<ApiApp>[]) {
    if (!a || typeof a !== 'object' || !validApp(a.name) || typeof a.allow !== 'boolean' || seen.has(a.name.toLowerCase())) continue;
    seen.add(a.name.toLowerCase());
    out.push({ name: a.name, allow: a.allow, ...(a.talk === false ? { talk: false } : {}), ...(a.events === false ? { events: false } : {}), ...(a.bind === false ? { bind: false } : {}) });
  }
  return out.slice(0, MAX_API_APPS);
}
/* What the log may say about a launch's arguments: counts, and which known flags were there. Never
   a value: arguments can hold paths and a request's text. */
const FLAGS = ['--app-dir', '--data-dir', '--log', '--seconds', '--devtools', '--mode', '--buddies', '--trace-hits', '--no-manager', '--api'];
export function argsSeen(args: string[]) {
  const flags = FLAGS.filter(f => args.includes(f));
  return `args ${args.length}, files ${args.filter(a => isBuddyFile(a)).length}, flags ${flags.length ? flags.join(' ') : 'none'}`;
}
/* The exe's own test for a file to open, which arrives as `open-file`. */
const isBuddyFile = (arg: string) => /\.buddy(\.json)?$/i.test(arg);
/* The switch's own words, for a failure's card. */
const FILES = 'Open .buddy files';
/* What went wrong with the registry, as the log may say it: the exe's error code, never its words,
   which could carry the exe's path. */
const kindOf = (e: unknown) => /^registry error \d+$/.exec(reason(e))?.[0] ?? 'other';
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const byName = (a: Shelved, b: Shelved) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);

export function createHub({ shell, send, seed, after, wire, menuWire, windows = exeWindows(shell), now = () => performance.now(), wait = sleep, wall = () => Date.now(), pageTheme = () => null, firstLook = startLook }: HubIO) {
  /* Before any window of this run is open, so none can have written over what 1.0.0's pages saved. */
  const savedPage = pageTheme();
  /* Every line the hub logs, through one gate: only so many calls out at once (log-gate.ts). */
  const logGate = createLogGate(line => shell.log(line)), note = logGate.note;
  /* The exe's contract, known once the hub starts. API 2 adds what docs/native-shell-design.md says. */
  let exeApi = MIN_API;
  const newer = () => exeApi >= 2;
  /* What's been asked and not answered yet, and when each asker last heard it's being worked on. Each
     data call the library finishes, and each piece of queued work that ends, is progress, and tells
     whoever hasn't heard in WORKING_MS. Nothing moving says nothing, so a real hang still times out.
     No timer: a page whose timers are held back can't hold this back. */
  const open = new Map<string, number>();
  function progressed() {
    const t = now();
    for (const [id, told] of open) if (t - told >= WORKING_MS) { open.set(id, t); wire.post({ k: 'working', id }); }
  }
  const watched = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => (...a: A) => f(...a).finally(progressed);
  const libraryShell: Shell = { ...shell, dataWrite: watched(shell.dataWrite), dataDelete: watched(shell.dataDelete), dataMove: watched(shell.dataMove), dataList: watched(shell.dataList), dataRead: watched(shell.dataRead) };
  const library = createLibrary(libraryShell, note, now), screens = createScreens(), roster = createRoster(), manager = createManagerWindow(shell, newer);
  const revisions = createRevisions();
  const makers = createMakerWindows({ shell, post: m => wire.post(m), after, refuse: p => refuse(p), note, newer });
  const closing = new Set<string>(); /* Maker windows that have said they're going, so nobody's there to ask */
  /* What each closing window's last save of a buddy came to: saved as this revision, kept beside
     her, or a failure the Manager was told of. Each is for that file. */
  const lastWords = new Map<string, { file: string; rev?: number; kept?: true; failed?: string }>();
  let shelf: Shelved[] = [], wanted: Area[] = [], copies: number | null = null, mode = 'demo', trace = false;
  let screensNow: Monitor[] = []; /* the exe's latest list, which the right-click menu is placed by */
  const applied = new Map<number, Area>(); /* the overlays that really are open, and where */
  /* each open overlay's window number, and the last one given: from a random 52-bit start, not the
     clock, which can step back, so a hub started again doesn't reuse one an overlay from before has */
  const windowOf = new Map<number, number>();
  let lastWindow = randomStart();
  const concealed = new Set<number>(); /* those of them that really are hidden */
  let retry = RETRY_MS, retrying = false, stocked = false, started = false;
  let hidden = false, paused = false, away = false, autostart = false;
  /* The Store's package: Start with Windows is its startup task, which the person can also turn off
     in Windows Settings, so it's read again whenever it's about to be shown or changed. */
  let packaged = false;
  /* Open .buddy files with Desktop Buddies: what the exe reads back, never what was asked. Read
     again whenever the Manager opens, as the person may have changed it in Windows. Not packaged
     only: the Store's package declares .buddy itself, so there's no switch. */
  let files = false;
  /* API 2: whether the hub wants overlays kept on top, and what the exe last said yes to. One call
     at a time, so a late answer can't undo a later wish. null: nothing yet, or the last call failed. */
  let raiseWant: boolean | null = null, raiseSent: boolean | null = null, raiseBusy = false;
  /* Wanted and not done yet, tried with everything else until it is. */
  let wantManager = false, trayStale = false;
  /* settings.json: one write at a time, changes made meanwhile in the next, and every wait for one
     ended, true or false (saver.ts). It writes nothing until start-up is complete (stock()): before
     then a save fails as a failed write does, and the changes wait for the first that can. */
  const saver = createSaver(() => saveSettings(), () => complete);
  /* The tray icon goes by the newest monitor list, numbered as each one arrived, so one the exe sent
     before its answer at start-up can't replay after it. Its last try is kept apart from the menu:
     a menu retry never sends it again, and one that failed is tried again only at another scale. */
  let listsSeen = 0, iconFrom: { n: number; list: Monitor[] } = { n: 0, list: [] };
  let iconTried: { file: string; scale: number; failed: boolean } | null = null;
  const unread = new Map<string, string | null>(); /* imported and not read back yet, with the failure that says so */
  /* Who's out has been restored. Until then nothing changes it, so nothing can be saved over it. */
  let restored = false, waitFailure: string | null = null;
  /* Start-up is one gate (stock()): `complete` once settings, the library's recovery and its listing
     have all been read in the same attempt. Until then nothing is written to settings (the saver),
     nothing is pruned, and every file opened waits (`parked`). Then, once: bindings to anyone who
     wasn't there are pruned, files come in, the apps hear the app started, and old events files go. */
  let complete = false;
  const parked: (() => void)[] = [];
  let noSeed = false, failures: Failure[] = [], failed = 0, saving = false;
  let walk = true, exclude: string[] = [], apps: string[] = [], seen: WindowEntry[] = [], lastSeq = 0;
  /* Show names, Buddies talk, and who's muted one by one: what the world is told to show. */
  let names = true, talk = true, quiet: string[] = [];
  let watching: boolean | null = null; /* null: nobody knows, so the next reconcile says which */
  /* The local API: what the person said about each app, and the apps waiting on them. The switch is
     kept with version 2's bindings, and shown as saved (api2/bindings.ts). */
  let apiApps: ApiApp[] = [], asking: string[] = [];
  /* The apps as settings.json has them: what the Manager shows, so Remove, Allow and an app's switches
     show once they're saved, as bindings do. What's in effect is apiApps: taking access away holds at
     once. */
  let appsSaved: ApiApp[] = [];
  /* The look, once settings.json is read and, on a first run of a version with palettes, chosen. A
     window that asks before then hears it when it's known. */
  let look: Look | null = null;
  const tellLook = () => { if (look) (menuWire ?? wire).post({ k: 'look', look }); };
  /* The first run of a version with palettes chooses once who's out is restored, from what start-up
     already reads: what settings.json said (`lookFrom`), who library.recover() found there before this
     run added anyone (`found`; imports before then are `addedHere`), and the theme a page saved. */
  /* `partial`: a buddy couldn't be read this run, or the roster lost someone to that, so a save now
     could leave her out for good. */
  let lookFrom: LookRead | null = null, found: string[] | null = null, partial = false;
  const addedHere = new Set<string>();
  /* Files that would replace someone, until the person says, so a Manager that closes loses
     nothing. A restart drops them, and the file can be opened again. `rev` is the her that was
     asked about, so a save since isn't replaced, and `was` her name then, or null if she couldn't
     be read. `failed`: the last answer's failure, which the next answer clears. */
  interface Waiting { ask: string; id: string; was: string | null; called: string; file: Opened; call: boolean; rev: number; failed?: string }
  let waiting: Waiting[] = [];
  /* Question ids count on from a random start, as revisions do, so a page's answer to a question
     from before a restart can't be taken for one this run asked. */
  const firstAsk = randomStart();
  let asked = firstAsk;
  const ours = (ask: string) => { const n = /^r(\d+)$/.exec(ask) ? Number(ask.slice(1)) : NaN; return n > firstAsk && n <= asked; };
  /* Files queued and not looked at yet, sent from outside or by a page: they count against the same
     limits. */
  let inbound = 0, inboundChars = 0;
  const room = (chars: number) => waiting.length + inbound < MAX_WAITING && waiting.reduce((n, q) => n + q.file.content.length, inboundChars + chars) <= MAX_WAITING_CHARS;

  /* Monitor changes and imports arrive whenever they like, and opening a window takes time, so
     work goes through one at a time. */
  let queue = Promise.resolve(), queueOn: string | null = null; /* what the queue is doing, for a slow save's log line */
  const later = (f: () => Promise<void>, what = 'hub work') => {
    queue = queue.then(async () => { queueOn = what; try { await f(); } finally { queueOn = null; progressed(); } }).catch(e => note(`hub error ${e}`));
    return queue;
  };
  const queued = <T>(f: () => Promise<T>, what?: string) => new Promise<T>((done, fail) => { void later(() => f().then(done, fail), what); });

  /* A format 3 pose an overlay couldn't draw (its decode failed or ran out of time, or its bytes
     aren't what its name says) is left out of the world for the rest of the run, so she falls back as
     she would for an empty slot. Nothing of it is kept: the next run tries it again. */
  const broken = new Set<string>();
  function shown(b: Buddy): Buddy {
    const left = Object.entries(b.poses).filter(([, p]) => p && p.anim && broken.has(p.anim.src));
    if (!left.length) return b;
    const poses = { ...b.poses };
    for (const [k] of left) delete poses[k as PoseKey];
    return { ...b, poses };
  }
  const data = (b: Shelved, id = b.id): BuddyData => ({ ...shown(b.buddy), id });
  function pets(): BuddyData[] {
    if (mode === 'empty') return [];
    if (copies !== null) return shelf.length ? Array.from({ length: copies }, (_, i) => data(shelf[0]!, 'b' + i)) : [];
    return shelf.flatMap(b => Array.from({ length: roster.count(b.id) }, (_, i) => data(b, copyId(b.id, i))));
  }
  /* Her art can change under a hold: one in a pose she has no art of her own for any more ends. */
  const sendPets = () => { send({ k: 'pets', pets: pets() }); core.art(); };

  /* The tray and the Manager both read this, so they can't tell different stories. */
  const rows = (): BuddyRow[] => shelf.map(b => {
    const n = roster.count(b.id);
    return { id: b.id, name: b.name, image: b.buddy.base.src, status: n ? 'out' : 'home', copies: n, can: PLAYS.filter(a => canDo(b.buddy, a)), rev: revisions.of(b.id), talks: !quiet.includes(b.id) };
  });
  const replacing = () => waiting.map(q => ({ ask: q.ask, id: q.id, name: shelf.find(b => b.id === q.id)?.name ?? q.was ?? q.called, called: q.called, file: q.file.name }));
  const state = (): HubState => ({ ready: stocked, buddies: rows(), hidden, paused, autostart, packaged, files, walk, exclude, apps, names, talk, maker: true, failures, api: { on: bindings.saved.on, apps: appsSaved, asking, bindings: bindings.saved.bound, binds: bindings.asks, live: copies === null }, replacing: replacing(), look });
  /* Everyone hears, and version 2's apps hear what the person changed. */
  const publish = () => {
    wire.post({ k: 'state', state: state() });
    if (restored) core.observe({ paused, hidden, out: new Map(shelf.map(b => [b.id, roster.count(b.id)])), names: new Map(shelf.map(b => [b.id, b.name])) });
  };
  /* Her row from a copy's world id. With --buddies every copy is the first buddy. */
  const rowOf = (copy: string) => rows().find(r => r.id === (copies !== null ? shelf[0]?.id : copy.split('~')[0])) ?? null;
  const buddyMenu = createBuddyMenu({ shell, post: m => (menuWire ?? wire).post(m), note, after, row: rowOf, maker: () => true, monitors: () => screensNow,
    quiet: () => hidden || paused, run: (cmd, n) => { void answer(`menu-${n}`, cmd); }, newer });
  /* The icon to send, if it's due. */
  function iconDue(): { file: string; scale: number } | null {
    const file = iconFor(iconFrom.list), scale = mainScale(iconFrom.list), t = iconTried;
    return !t || t.file !== file || (t.failed && t.scale !== scale) ? { file, scale } : null;
  }
  /* The menu, and the icon with it if it's due. The exe keeps the icon it has when none is sent. */
  async function traySend(icon: { file: string; scale: number } | null) {
    if (icon) iconTried = { ...icon, failed: true };
    await shell.traySet({
      tooltip: 'Desktop Buddies', ...(icon ? { icon: icon.file } : {}),
      items: menu({ buddies: rows().map(b => ({ id: b.id, name: b.name, out: b.status === 'out' })), hidden, paused, autostart })
    });
    if (icon) iconTried = { ...icon, failed: false };
  }
  async function tray() {
    await traySend(iconDue());
    trayStale = false;
  }
  /* Only the icon is due: a failure is noted, and waits for the next scale, not a timer. */
  async function trayIcon(icon: { file: string; scale: number }) {
    try { await traySend(icon); }
    catch (e) { note(`tray icon failed: ${icon.file}: ${reason(e)}`); }
  }
  /* Only ever through the saver. Version 2's switch and bindings are what's wanted as the write
     starts, saved once it has finished: nothing of them is shown or told before. */
  async function saveSettings() {
    const api = core.begin(), { on, bound } = api.kept, apps = apiApps;
    await shell.dataWrite(SETTINGS, JSON.stringify({ out: roster.list(), ...(noSeed ? { noSeed } : {}), ...(walk ? {} : { walk }), ...(exclude.length ? { exclude } : {}), ...(on ? { api: true } : {}), ...(apiApps.length ? { apiApps } : {}), ...(bound.length ? { apiBound: bindingsOut(bound) as Binding[] } : {}), ...(names ? {} : { names }), ...(talk ? {} : { talk }), ...(quiet.length ? { quiet } : {}), ...(look ? { look } : {}) } satisfies Settings));
    appsSaved = apps;
    api.commit();
  }
  /* No file is a first run, and nothing else is. A read says nothing structured about why it failed,
     so the listing decides, and either one failing throws, to be tried again. A file that reads but
     makes no sense won't improve on a retry: it counts as read, and what still reads in it applies.
     A damaged one is copied aside once first, before anything can write over it; if that fails it's
     only noted. */
  async function loadSettings(): Promise<{ s: Settings; damaged: boolean; look: LookRead }> {
    const list = await shell.dataList('');
    if (!list.some(e => e.name === SETTINGS)) return { s: {}, damaged: false, look: 'none' };
    const body = text(await shell.dataRead(SETTINGS)), { s, damaged } = readSettings(body);
    if (damaged) {
      note('settings file is damaged: keeping what still reads, and seeding nothing');
      if (!list.some(e => e.name === DAMAGED)) await shell.dataWrite(DAMAGED, body).then(() => note(`the damaged settings are kept as ${DAMAGED}`), e => note(`settings: couldn't keep the damaged file aside: ${reason(e)}`));
    }
    return { s, damaged, look: s.look ?? 'old' };
  }
  /* Once who's out is restored. A look the file had is the look. Otherwise it's chosen, and saved by
     the next ordinary save, unless a buddy couldn't be read this run: that save could leave her out of
     the roster for good, so the choice is only this run's, and made again the same next time. */
  function chooseLook() {
    if (look !== null || !restored || lookFrom === null) return;
    if (lookFrom !== 'none' && lookFrom !== 'old') look = lookFrom;
    else {
      if (found === null) return;
      look = firstLook(lookFrom, found.length > 0, savedPage);
      if (!partial) saver.change();
      note(`look chosen: ${look.palette} ${look.mode}, ${look.palette === 'warm' ? 'a fresh install' : 'kept from before palettes'}`);
    }
    lookFrom = null;
    tellLook();
  }
  const pauseWorld = () => send({ k: 'pause', on: paused || away || hidden });
  /* The world hears it once it has started, and whenever it changes. */
  const sendLook = () => { if (started) send({ k: 'look', names, talk, quiet }); };

  /* Windows skip the queue, which an import can hold for seconds: a window that moves can't wait
     for that. The host keeps only the latest. */
  const feed = () => send({ k: 'windows', list: walk ? seen : [], exclude });
  function windowsSeen({ seq, list }: Seen) {
    if (seq <= lastSeq) return; /* an old tracker thread can still be sending */
    lastSeq = seq;
    if (!walk) return; /* one on its way when the switch went off */
    seen = list; feed();
    const now = appsIn(list);
    if (now.join() !== apps.join()) { apps = now; publish(); }
  }
  /* The tracker runs only while it can matter. Settings come first, because they can say no. If we
     can't see windows, there are no windows. A stopped tracker's list isn't kept either, though the
     world keeps it through a pause, and the first snapshot of the next watch replaces it. What a
     source says when it fails stays out of the log, because it could name an app. */
  const wantWindows = () => restored && started && walk && !hidden && !paused && !away && pets().length > 0;
  async function watchWindows(on: boolean) {
    try { await windows.watch(on); }
    catch {
      if (on) { seen = []; feed(); }
      throw new Error(`windows watch ${on ? 'on' : 'off'} failed`);
    }
    watching = on;
    if (!on) seen = [];
    note(`windows watch ${on ? 'on' : 'off'}`);
  }

  async function openOverlay(a: Area) {
    const n = ++lastWindow;
    await shell.windowOpen({ kind: 'overlay', label: label(a), page: 'overlay.html', boot: { me: a, mode, n, ...(trace ? { trace } : {}) } satisfies OverlayBoot, ...overlayRect(a) });
    applied.set(a.i, a); windowOf.set(a.i, n); concealed.delete(a.i);
    note(`overlay ${a.i} up`);
  }
  /* The world keeps its connection until the window has really gone, because a monitor that comes
     back before a failed close is retried has to find its overlay still joined. */
  async function closeOverlay(a: Area) {
    await shell.windowClose(label(a));
    applied.delete(a.i); concealed.delete(a.i);
    send({ k: 'leave', i: a.i, n: windowOf.get(a.i)! });
    note(`overlay ${a.i} closed`);
  }
  async function placeOverlay(a: Area) {
    await shell.windowPlace(label(a), overlayRect(a));
    applied.set(a.i, a);
  }
  async function showOverlay(a: Area) {
    if (hidden) { await shell.windowHide(label(a)); concealed.add(a.i); }
    else { await shell.windowShow(label(a)); concealed.delete(a.i); }
  }

  /* Works from what's really there towards what's wanted, so whatever fails is still to do. One
     failure doesn't stop the rest. True when it all worked. */
  async function reconcile() {
    let ok = true;
    const attempt = (p: Promise<void>) => p.catch(e => { ok = false; note(`hub error ${e}`); });
    const c = changes([...applied.values()], wanted);
    for (const a of c.close) await attempt(closeOverlay(a));
    for (const a of c.place) await attempt(placeOverlay(a));
    for (const a of c.open) await attempt(openOverlay(a));
    for (const a of applied.values()) if (hidden !== concealed.has(a.i)) await attempt(showOverlay(a));
    if (wantManager) await attempt(manager.raise().then(() => { wantManager = false; }));
    for (const id of unread.keys()) await attempt(readBack(id).then(() => { trayStale = true; sendPets(); publish(); }));
    /* After anything above that can change who's out. */
    const want = wantWindows();
    if (want !== watching) await attempt(watchWindows(want));
    /* The saver writes nothing before start-up is complete, so a start that hasn't read everything
       yet can't save over what it hasn't read: until then the changes wait, and that's no error. */
    if (restored && saver.due) await attempt(saver.save().catch(e => { if (!(e instanceof NotOpen)) throw e; }));
    if (trayStale) await attempt(tray());
    else { const icon = iconDue(); if (icon) await trayIcon(icon); }
    return ok;
  }

  /* Reads settings, recovers and seeds the library, reads the library, and restores who's out, as
     one step that's tried again whole. Seeding only follows settings that really were read, a
     recovery that worked and a listing that really was empty. What can be read is shown either way.
     Who's out is restored once the settings and the shelf are both in, and it stays restored with
     someone not back yet, because the list names them. A list that has to be guessed from the shelf
     waits for the recovery, because whoever comes first may be the one not back. True when it's
     done. */
  async function stock() {
    let ok = true;
    const attempt = (p: Promise<void>) => p.catch(e => { ok = false; note(`library not ready: ${e}`); });
    let settings: Settings | null = null, recovered = false;
    if (!restored) await attempt(loadSettings().then(r => {
      const s = r.s;
      settings = s; if (look === null) lookFrom = r.look; noSeed ||= !!s.noSeed || r.damaged; walk = s.walk !== false; exclude = s.exclude ?? []; apiApps = s.apiApps ?? []; appsSaved = apiApps;
      bindings = createBindings(s.apiBound ?? [], !!s.api); core = makeCore();
      names = s.names !== false; talk = s.talk !== false; quiet = s.quiet ?? []; sendLook();
    }));
    /* Who was here at this attempt's recovery, before anything is seeded: what pruning goes by, if
       this attempt completes. Nothing can come in meanwhile: files wait for the gate. */
    let here: Set<string> | null = null;
    await attempt((async () => {
      const there = await library.recover();
      found ??= there.filter(id => !addedHere.has(id));
      here = new Set(there);
      recovered = true;
      if ((restored || settings) && !noSeed && await library.empty()) {
        /* A build may ship no first buddy: then the Manager's empty state is the first run. */
        const file = await seed();
        if (file === null) note('no buddy to seed in this build: the library starts empty');
        else note(`library seeded with ${await library.add(file)}`);
      }
    })());
    await attempt((async () => {
      await reload();
      if (!settings) return;
      const { out } = settings as Settings;
      roster.load(out ?? shelf.slice(0, 1).map(b => b.id));
      if (out || recovered) { restored = true; forget(waitFailure); }
    })());
    /* Who's out keeps only buddies with a folder: one whose folder couldn't be read this time stays in
       it, so no write can leave her out because her manifest couldn't be read for a moment. */
    if (ok) { const was = roster.list().length; roster.keep(new Set([...shelf.map(b => b.id), ...unread.keys(), ...skipped])); partial ||= roster.list().length < was; }
    if (ok && !complete) gateOpens(here ?? new Set());
    chooseLook();
    return ok;
  }
  /* The gate opens, once (stock()): settings, the recovery and the listing all read in one attempt. */
  function gateOpens(here: Set<string>) {
    complete = true;
    /* A binding to a buddy who wasn't here, deleted just before a stop, goes, so a buddy seeded or
       imported later under her id comes free. Never in stress mode, which leaves bindings alone. */
    if (copies === null) core.prune(here);
    /* Files opened before now come in, after the pruning: an import drops any binding to her id
       (core.arrived), which only holds once it can't be pruned back or read back from disk. */
    for (const go of parked.splice(0)) go();
    core.started();
    void later(tidyEvents, 'tidying events');
  }

  /* Everything that's still to do, tried until it's done. The library is only tried again on the
     timer, so a monitor event can't hurry a disk that's failing. */
  async function catchUp(timer = false) {
    if (timer && !stocked) { stocked = await stock(); sendPets(); trayStale = true; publish(); }
    if (await reconcile() && stocked) { retry = RETRY_MS; return; }
    if (retrying) return;
    retrying = true;
    after(retry, () => { retrying = false; void later(() => catchUp(true), 'a retry'); });
    retry = Math.min(retry * 2, RETRY_MAX_MS);
  }

  /* The world hears first, so an overlay that opens finds the world it expects. It starts with the
     first real list, which may come long after the hub does: at autostart with the display asleep
     there are no monitors yet. A list with none is a display waking up or going off, not a real
     desk. */
  async function monitors(list: Monitor[], n: number) {
    if (list.length && n > iconFrom.n) iconFrom = { n, list };
    if (list.length) {
      screensNow = list;
      const next = screens.areas(list), c = changes(wanted, next);
      wanted = next;
      if (!started) { started = true; send({ k: 'start', all: next, pets: pets() }); pauseWorld(); sendLook(); }
      else if (c.open.length || c.close.length || c.place.length) send({ k: 'monitors', all: next });
    } else note(started ? 'monitors: empty list ignored' : 'no monitors yet: waiting for them');
    await catchUp();
  }

  /* Folders the last listing couldn't read: who's out keeps them (stock()). */
  let skipped = new Set<string>();
  async function reload() {
    const missed = new Set<string>();
    shelf = (await library.list(id => { partial = true; missed.add(id); })).sort(byName);
    skipped = missed;
  }
  const forget = (failure?: string | null) => { failures = failures.filter(f => f.id !== failure); };
  /* One buddy changed. Reading all of them for that is slow with 200, and `list` skips what it
     can't read, so only this can say a buddy really was read. */
  async function readBack(id: string) {
    const b = await library.get(id);
    shelf = [...shelf.filter(x => x.id !== id), b].sort(byName);
    forget(unread.get(id));
    unread.delete(id);
  }

  /* The end of every change: everyone hears, and what can't be applied now gets retried. */
  async function changed() { trayStale = true; publish(); await catchUp(); }
  async function outChanged(): Promise<Answer<never>> { saver.change(); await changed(); return OK; }
  /* Failures are kept for whoever opens the Manager next, because the one that asked may be gone. */
  function refuse(p: Problem) {
    const failure = { ...p, id: `f${++failed}` };
    failures = [...failures, failure].slice(-MAX_FAILURES);
    /* The title holds a buddy's or a file's name, so only the kind and why go in the log. */
    note(`refused: ${p.kind}: ${p.why}`);
    publish();
    return { ok: false as const, failure };
  }
  /* Anything that changes who's out goes through this. Said once, and gone when it's ready. */
  const whenRestored = async <T>(f: () => Promise<Answer<T>>): Promise<Answer<T>> => {
    if (restored) return f();
    forget(waitFailure);
    const a = refuse(notReady());
    waitFailure = a.failure.id;
    return a;
  };
  const withBuddy = async <T>(id: string, f: (b: Shelved) => Promise<Answer<T>>): Promise<Answer<T>> => {
    const b = shelf.find(x => x.id === id);
    return b ? f(b) : refuse(gone(id));
  };

  /* A new copy is on disk: read her back, or keep trying to. */
  async function landed(id: string) {
    await readBack(id).catch(e => { note(`library: couldn't read ${id} back: ${e}`); if (!unread.has(id)) unread.set(id, null); });
  }

  /* Which of her is there now, or null for nobody. */
  const revNow = (id: string) => shelf.some(b => b.id === id) || unread.has(id) ? revisions.of(id) : null;
  /* Is she in the library, read or not? The disk decides, not the shelf. Yes if it can't tell. */
  const there = async (id: string) => shelf.some(b => b.id === id) || unread.has(id) || await library.present(id).catch(() => true);
  /* Never a file's name or what it holds: only why, in the hub's own words. */
  const importFailed = (_: Opened, p: Problem, why: string) => { note(`import failed: ${why}`); return refuse(p); };
  const unreadable = (e: string) => ['too big', 'not text', 'not a file'].includes(e) ? e : 'unreadable';

  /* `rev` null, on a retry: nobody was there, so someone there now is refused. Anything else is a
     first try, whatever an old page calls it, and if she's there it asks first. Nothing on the
     channel replaces her without the question: the pages on it are the app's own, since it's a
     same-origin BroadcastChannel that nothing outside the app folder can join. */
  async function importFile(f: Opened, call: boolean, rev: null | 'ask'): Promise<Answer<Imported>> {
    if (f.error) return importFailed(f, badFile(f.name, f.error), unreadable(f.error));
    let p: Prepared;
    try { p = library.prepare(f.content); } catch (e) { return importFailed(f, badFile(f.name, reason(e)), 'not a buddy file'); }
    if (await there(p.id)) return rev === null ? importFailed(f, changedSinceImport(f.name), 'she changed since') : ask(f, p, call);
    return put(f, p, call);
  }
  /* On disk, then read back. `lost`: the disk wouldn't take it, so nothing changed. */
  async function put(f: Opened, p: Prepared, call: boolean, lost = () => {}): Promise<Answer<Imported>> {
    let replaced: boolean;
    try { replaced = await library.store(p); } catch (e) { lost(); return { ...importFailed(f, notStored(f.name), reason(e)), rev: revNow(p.id) }; }
    if (!replaced && found === null) addedHere.add(p.id);
    /* New to the library: no app's binding comes with her id. */
    if (!replaced) core.arrived(p.id);
    revisions.changed(p.id);
    await landed(p.id);
    if (call && restored && !roster.count(p.id)) { roster.add(p.id); saver.change(); }
    sendPets();
    await changed();
    /* It's on disk and it keeps being tried, but nobody can see it, so it isn't a success yet. */
    if (unread.has(p.id)) {
      forget(unread.get(p.id));
      note('import failed: not read back');
      const a = refuse(notReadBack(f.name));
      unread.set(p.id, a.failure.id);
      return a;
    }
    note(`imported as ${p.id}`);
    return { ok: true, value: { id: p.id, name: p.name, replaced } };
  }

  /* She's there, so the person says first. The same file again is the question already asked, and
     a file she already is changes nothing, if she can be seen: one not read back yet is asked
     about, so a Replace can store her again. */
  async function ask(f: Opened, p: Prepared, call: boolean): Promise<Answer<Imported>> {
    const value = (more: Partial<Imported>): Answer<Imported> => ({ ok: true, value: { id: p.id, name: p.name, replaced: false, ...more } });
    const twin = waiting.find(q => q.id === p.id && q.file.content === f.content);
    if (twin) { twin.call ||= call; note('import is already asked about'); return value({ asked: twin.ask }); }
    if (shelf.some(b => b.id === p.id) && !unread.has(p.id) && await library.same(p)) {
      note(`import: ${p.id} is up to date`);
      if (call && restored && !roster.count(p.id)) { roster.add(p.id); sendPets(); await outChanged(); }
      return value({ upToDate: true });
    }
    if (!room(f.content.length)) return importFailed(f, tooManyWaiting(f.name), 'too many waiting');
    const q: Waiting = { ask: `r${++asked}`, id: p.id, was: shelf.find(b => b.id === p.id)?.name ?? null, called: p.name, file: { name: f.name, content: f.content }, call, rev: revisions.of(p.id) };
    waiting = [...waiting, q];
    note(`import asks before it replaces ${p.id}`);
    publish();
    return value({ asked: q.ask });
  }
  /* Only a question still waiting can be answered, once. Replace is refused if she changed since it
     asked; if she was deleted, nothing newer is lost, so she comes in from the file. Keep both adds
     the file as a new buddy, as keepBeside does for the Maker. A disk that wouldn't take it asks
     again, so the file isn't lost. */
  async function answerReplace({ ask: id, how }: Extract<Command, { k: 'replace' }>): Promise<Answer<Imported>> {
    if (!ours(id)) { note('replace: a question from before this run'); return how === 'none' ? OK : refuse(askGone()); }
    const q = waiting.find(x => x.ask === id);
    if (!q) return OK;
    /* Only the one the Manager shows. */
    if (q !== waiting[0]) { note(`replace ${q.id}: not the question shown`); return OK; }
    waiting = waiting.filter(x => x !== q);
    forget(q.failed);
    note(`replace ${q.id}: ${how}`);
    if (how === 'none') { publish(); return OK; }
    let lost = false;
    const again = () => { lost = true; };
    let a: Answer<Imported>;
    if (how === 'both') {
      const f = { name: q.file.name, content: write({ ...read(q.file.content), character: newCharacter() }) };
      a = await put(f, library.prepare(f.content), q.call, again);
    } else {
      if (await there(q.id) && revisions.of(q.id) !== q.rev) return importFailed(q.file, changedSinceImport(q.file.name), 'she changed since it asked');
      a = await put(q.file, library.prepare(q.file.content), q.call, again);
      /* Her own Replace isn't a change behind another question's back. */
      if (!lost) for (const x of waiting) if (x.id === q.id && x.rev === q.rev) x.rev = revisions.of(q.id);
    }
    if (lost && !a.ok) { waiting = [{ ...q, failed: a.failure.id }, ...waiting]; publish(); }
    return a;
  }

  /* Every file waits its turn, and past the limit it's refused at the door, whoever sent it, so a
     flood while the disk is slow can't pile up in memory. A refusal is the failure, not a promise. */
  function admit<T>(f: Opened, job: () => Promise<T>): Promise<T> | Answer<never> {
    const chars = f.content?.length ?? 0;
    if (!room(chars)) return importFailed(f, tooManyWaiting(f.name), 'too many waiting');
    inbound++; inboundChars += chars;
    /* Every import waits for start-up to be complete (stock). Outside the queue, which stock's
       retries need. */
    const stockedNow = complete ? Promise.resolve() : new Promise<void>(r => parked.push(r));
    return stockedNow.then(() => queued(() => { inbound--; inboundChars -= chars; return job(); }, 'an import'));
  }
  /* One sent from outside that's refused at the door shows the Manager, as any failure of one does. */
  function arrived(f: Opened) {
    /* One opened before who's out was restored comes in without being called, as it always has,
       even if it waits for settings and they're restored by the time it does. */
    const call = restored;
    if (admit(f, () => launched(f, call)) instanceof Promise) return;
    if (!wantManager) { wantManager = true; void later(catchUp, 'raising the Manager'); }
  }
  /* A file from outside, with no window open to say what's wrong with it, or to ask. */
  async function launched(f: Opened, call = true) {
    const a = await importFile(f, call, 'ask');
    note(`launch: a file, ${!a.ok ? 'failed' : a.value?.asked ? 'asks first' : 'imported'}`);
    if (a.ok && !a.value?.asked) return;
    wantManager = true;
    await catchUp();
  }

  /* Once someone has deleted a buddy, an empty library is what they want. That has to be on disk
     before the folder goes, or a stop in between seeds the first buddy over it. A stop after this just leaves
     the buddy there. False if it can't be made to last. */
  async function keepEmpty() {
    if (noSeed) return true;
    noSeed = true;
    saver.change();
    try { await saver.save(); return true; }
    catch (e) { noSeed = false; note(`delete failed: settings: ${reason(e)}`); return false; }
  }

  async function setHidden(on: boolean) {
    hidden = on;
    if (on) buddyMenu.close();
    await changed();
    pauseWorld();
    return OK;
  }

  /* The Maker's window, with the buddy to edit or none for a new one. This runs outside the queue,
     because a window asked to flush needs the queue for its own save. */
  function openMaker(id?: string): Promise<Answer> {
    if (id !== undefined && !shelf.some(b => b.id === id)) return Promise.resolve(refuse(gone(id)));
    return makers.request(id);
  }

  async function makerOpen(id: string): Promise<Answer<MakerOpened>> {
    const b = shelf.find(x => x.id === id);
    if (!b) return { ok: false, failure: { ...gone(id), id: 'open' } };
    try { return { ok: true, value: { file: await library.packed(id), rev: revisions.of(id) } }; }
    catch (e) { note(`maker open failed: ${id}: ${reason(e)}`); return { ok: false, failure: { ...notOpened(b.name), id: 'open' } }; }
  }

  /* An edit from the Maker, by the import's way to the disk. Refused if she changed since the window
     last heard, checked before anything is read or touched. She's looked for on disk, because the
     shelf skips what couldn't be read. A window that's open shows its own failures. If it has gone,
     which can happen at any point in here, so it's asked at each exit, nobody's left to ask: what
     it sent is kept beside her if it can be, and the Manager hears what became of it. */
  async function makerSave(c: Extract<Command, { k: 'maker-save' }>): Promise<Answer<MakerSaved>> {
    /* A window's last word repeats what may already be on its way. The same file again is done with
       if it was kept beside her, or saved with nothing changing her since. Anything else is decided
       afresh: a replacement since means it's kept beside her, and a failure is tried again. */
    const key = `${c.session}\n${c.id}`, last = lastWords.get(key);
    if (last?.file === c.file && (last.kept || (last.rev !== undefined && last.rev === revisions.of(c.id)))) { note(`maker save: ${c.id} again from a closing window, already dealt with`); return { ok: true }; }
    let kept = false;
    const answer = await decideSave(c, () => { kept = true; });
    if (!closing.has(c.session)) return answer;
    if (answer.ok && answer.value && 'rev' in answer.value) dealt(key, { file: c.file, rev: answer.value.rev });
    else if (kept) dealt(key, { file: c.file, kept: true });
    else if (!answer.ok) dealt(key, { file: c.file, failed: answer.failure.id });
    return answer;
  }
  /* What the Manager was told about a file failing before is no longer so once that same file has
     landed, or failed again and says so itself. A different edit leaves it showing. */
  function dealt(key: string, word: { file: string; rev?: number; kept?: true; failed?: string }) {
    const before = lastWords.get(key);
    lastWords.set(key, word);
    if (before?.failed && before.file === word.file) { forget(before.failed); publish(); }
  }
  async function decideSave(c: Extract<Command, { k: 'maker-save' }>, kept: () => void): Promise<Answer<MakerSaved>> {
    const t = saveTraces.get(c) ?? phases(`maker save of ${c.id}`);
    saveTraces.delete(c);
    t.to('looking');
    try { return await deciding(c, t, kept); }
    finally { t.end(); }
  }
  async function deciding({ id, name, file, rev, session }: Extract<Command, { k: 'maker-save' }>, t: ReturnType<typeof phases>, kept: () => void): Promise<Answer<MakerSaved>> {
    const windowGone = () => closing.has(session);
    const no = (p: Problem) => { note(`maker save refused: ${p.why}`); return windowGone() ? refuse(lastEditLost(name)) : { ok: false as const, failure: { ...p, id: 'save' } }; };
    if (!stocked) return no(notReady());
    let there: boolean;
    try { there = await library.present(id); }
    catch (e) { note(`maker save failed: ${id}: ${reason(e)}`); return no(notWritten(name)); }
    t.to('reading');
    if (!revisions.accepts(id, rev, session, there)) {
      const conflict = there ? 'replaced' : 'deleted';
      note(`maker save refused: ${id} was ${conflict}`);
      return windowGone() ? keepBeside(name, file, kept) : { ok: true, value: { conflict } };
    }
    let p: Prepared;
    try { p = library.prepare(file); } catch (e) { return no(notSaved(name, reason(e))); }
    if (p.id !== id) return no(broke('Saving'));
    t.to('storing');
    try { await library.store(p); }
    catch (e) { note(`maker save failed: ${id}: ${reason(e)}`); return no(notWritten(name)); }
    t.to('reading back');
    const next = revisions.saved(id, session);
    await landed(id);
    t.to('telling');
    sendPets();
    await changed();
    t.done();
    /* She's saved. It keeps trying to read her back, and the Manager's list says so meanwhile. */
    if (unread.has(id)) {
      forget(unread.get(id));
      unread.set(id, refuse(notReadBack(name)).failure.id);
    }
    note(`maker saved ${id}${windowGone() ? ' from a closing window' : ''}`);
    return { ok: true, value: { rev: next } };
  }
  /* Where a save's time went, from when it came in: the queue it waited in, then each step. Said
     when it's over, if it took long enough to ask, and every SAVE_WATCH_MS while it runs, with what
     the library is doing, so a save that never ends says where it is. Counts and times only. */
  const saveTraces = new WeakMap<object, ReturnType<typeof phases>>();
  /* Whether the hub's page counts as hidden, for a timer that might be held back. Nothing off a page. */
  const pageSeen = () => typeof document === 'undefined' ? '' : `; the hub page ${document.visibilityState}`;
  function phases(what: string) {
    const from = now(), steps: string[] = [], ms = Math.round;
    let step = 'queued', since = from, over = false;
    const to = (next: string) => { const t = now(); steps.push(`${step} ${ms(t - since)}`); step = next; since = t; };
    const watch = () => after(SAVE_WATCH_MS, () => {
      if (over) return;
      const lib = library.busy();
      note(`${what} still going after ${ms(now() - from)} ms: ${step} for ${ms(now() - since)}` +
        (step === 'queued' ? `, the queue on ${queueOn ?? 'nothing'}` : '') + (lib.length ? `; library: ${lib.join('; ')}` : '') + pageSeen());
      watch();
    });
    watch();
    return {
      to,
      done() { to(''); const all = now() - from; if (all >= SLOW_SAVE_MS) note(`${what} took ${ms(all)} ms: ${steps.join(', ')}`); },
      end() { over = true; }
    };
  }
  async function keepBeside(name: string, file: string, kept: () => void): Promise<Answer<MakerSaved>> {
    try {
      const copy = library.prepare(write({ ...read(file), character: newCharacter() }));
      await library.store(copy);
      revisions.changed(copy.id);
      await landed(copy.id);
      await changed();
      kept();
      return refuse(keptAsNew(name));
    } catch (e) { note(`maker save failed: ${reason(e)}`); return refuse(lastEditLost(name)); }
  }

  /* As with a buddy's file, the dialog stays open as long as someone leaves it. */
  /* On API 2 the dialog belongs to the window that asked, so it stays in front of it. */
  const ownedBy = (owner?: string) => newer() && owner ? { owner } : {};
  async function savePage({ name, content, owner }: Extract<Command, { k: 'save-page' }>): Promise<Answer<Exported>> {
    if (saving) return refuse(saveOpen(name));
    saving = true;
    try {
      const done = await shell.saveAs({ name: saveName(name).replace(new RegExp(`\\.${EXTENSION}$`), '.html'), filters: [{ name: 'Web page', extensions: ['html'] }], ...ownedBy(owner), content });
      note(`page export ${done ? 'saved' : 'cancelled'}`);
      return { ok: true, value: { saved: done } };
    } catch (e) { note(`page export failed: ${reason(e)}`); return refuse(notExported(name, 'save')); }
    finally { saving = false; }
  }

  /* Try on my screen, and the small reactions an edit causes. Only `call` can bring her out. */
  const makerTry = ({ id, action, call }: Extract<Command, { k: 'maker-try' }>) => whenRestored(async () => {
    if (!shelf.some(b => b.id === id)) return call ? refuse(gone(id)) : OK;
    if (!roster.count(id)) {
      if (!call) return OK;
      roster.add(id); sendPets();
      await outChanged();
    }
    send({ k: 'act', id, a: action });
    return OK;
  });

  /* Every overlay closed and opened again, since the exe sets always on top only as one opens, then
     everyone out drops in where the cursor is. The world keeps them through it. An overlay that won't
     close carries on as it was, and one that won't open is tried again like any other. */
  async function bringEveryone(): Promise<Answer> {
    for (const a of [...applied.values()]) await closeOverlay(a).catch(e => note(`hub error ${e}`));
    await catchUp();
    const out = pets();
    for (const p of out) send({ k: 'bring', id: p.id });
    note(`brought ${out.length} here, overlays reopened`);
    return OK;
  }
  /* Every copy of her, if she's out. */
  const copiesOf = (id: string) => Array.from({ length: roster.count(id) }, (_, i) => copyId(id, i));
  /* What every copy of her does, from the Manager or another app. */
  const actOn = (id: string, a: string) => { for (const copy of copiesOf(id)) send({ k: 'act', id: copy, a }); };

  /* Other apps on this PC. They can only read who's here and ask for what API_ACTIONS and a line
     allow, and nothing they send changes a buddy, the library or settings. An app's name is
     whatever it says, so it's matched in any case, and the answer goes by the name first asked. */
  const same = (a: string) => (b: string) => a.toLowerCase() === b.toLowerCase();
  const appOf = (app: string) => apiApps.find(x => same(app)(x.name));
  const consent = (app: string) => { const a = appOf(app); return a ? a.allow ? 'allow' as const : 'deny' as const : undefined; };
  const api = createLocalApi({
    now, note,
    /* The switch is version 2's, as it's in effect; stress mode has the API off entirely. */
    on: () => core.on, ready: () => restored && stocked && copies === null, paused: () => paused, hidden: () => hidden,
    consent, talks: app => appOf(app)?.talk !== false,
    /* Nothing kept is ever dropped to make room: at capacity, nobody new is asked. */
    ask: app => askApp(app),
    buddies: () => shelf.map(b => ({ id: b.id, name: b.name, out: roster.count(b.id) > 0, copies: roster.count(b.id), can: API_ACTIONS.filter(a => canDo(b.buddy, a)) })),
    /* Under her generation now, as any pose an app asks for: one that waits for her to land is
       dropped if she has a new one by then (the API off, say). */
    act: (id: string, a: ApiAction) => send({ k: 'pose', id, a, gen: core.gen(id) }),
    say: (id, text, app) => { if (roster.count(id)) { core.said(id); send({ k: 'say', id: copyId(id, 0), text, from: app }); } }
  });
  /* Version 2: bindings the person confirmed, poses, holds, lines with a bubble id, and events back.
     Its own limits; consent, the switch and pause are version 1's. */
  const askApp = (app: string) => {
    if (asking.some(same(app))) return 'asked' as const;
    if (apiApps.length + asking.length >= MAX_API_APPS) return 'full' as const;
    if (asking.length >= LIMITS.asking) return 'busy' as const;
    asking = [...asking, app];
    publish();
    void later(showManager, 'showing the Manager');
    return 'asked' as const;
  };
  /* Where copies are, from the world, which answers on its own time: half a second, or none. */
  let whereAsked = 0;
  const whereWaiting = new Map<number, (list: Extract<FromWorld, { k: 'where' }>['list']) => void>();
  function where(ids: string[]): Promise<Map<string, Where[]>> {
    const n = ++whereAsked, copies = ids.flatMap(copiesOf);
    const heard = new Promise<Extract<FromWorld, { k: 'where' }>['list']>(r => whereWaiting.set(n, r));
    send({ k: 'where', n, ids: copies });
    return Promise.race([heard, wait(500).then(() => [])]).then(list => {
      whereWaiting.delete(n);
      const out = new Map<string, Where[]>();
      for (const s of list) { const { buddy, copy } = copyOf(s.id); out.set(buddy, [...out.get(buddy) ?? [], { copy, doing: s.doing, monitor: s.monitor, x: s.x, y: s.y, w: s.w, h: s.h }]); }
      return out;
    });
  }
  /* Quitting: no reply or events file starts being written from then on (road-a.ts). */
  let quitting = false;
  const road = createRoadA({ shell, note, after, stopped: () => quitting, v1: read => api.handleRead(read), v2: read => core.handleRead(read) });
  const events = createEvents({ wall, run: randomStart().toString(36), changed: (app, file) => road.events(app, file) });
  let bindings = createBindings();
  /* Bind question ids count on from a random start, as import questions do. */
  let bindAsks = randomStart();
  /* Every events file of an earlier generation goes: one left from a run before, one whose delete
     failed, and every one from before the API went off or an app's events were cleared, whatever has
     happened since. Only a file with a log of this generation, as it is when the listing comes back,
     stays: anything begun after that is written after the delete, by the one writer (road-a.ts). */
  async function tidyEvents() {
    const list = await shell.dataList(EVENTS).catch(() => []);
    const keep = new Set(events.keys.map(k => `${eventsName(k)}.json`));
    for (const e of list) if (!keep.has(e.name) && /^[0-9a-f]+\.json$/.test(e.name)) road.remove(e.name);
  }
  const makeCore = () => createCore({
    /* With --buddies, every copy in the world is the first buddy's, under ids of its own: nothing an app
       asks for could be said to be hers, so version 2 waits as if starting. */
    now, note, after, live: () => copies === null, ready: () => restored && stocked && copies === null, paused: () => paused, hidden: () => hidden, consent, ask: askApp,
    scopes: app => { const a = appOf(app); return { talk: a?.talk !== false, events: a?.events !== false, bind: a?.bind !== false }; },
    buddies: () => shelf.map((b): HubBuddy => { const own = shown(b.buddy); return { id: b.id, name: b.name, copies: roster.count(b.id), poses: API_POSES.filter(p => hasArt(own, p)), wave: canDo(own, 'wave') }; }),
    name: app => appOf(app)?.name ?? app,
    /* By her id: the world finds every copy of her, those saying goodbye too. */
    play: (id, behaviour, gen) => send({ k: 'pose', id, a: behaviour, gen }),
    hold: (id, pose) => send({ k: 'hold', id, pose }),
    drop: (id, gen) => send({ k: 'drop', id, gen }),
    nonce: () => `b${++bindAsks}`,
    cleared: app => { if (app === undefined) void later(tidyEvents, 'tidying events'); else road.forget(app); },
    say: (id, text, app, o) => { if (roster.count(id)) send({ k: 'say', id: copyId(id, 0), text, from: app, o }); },
    unsay: (id, app, key) => { if (roster.count(id)) send({ k: 'unsay', id: copyId(id, 0), from: app, ...(key !== undefined ? { key } : {}) }); },
    where,
    asked: () => { publish(); void later(showManager, 'showing the Manager'); },
    saved: () => { const gen = saver.change(); void later(catchUp, 'saving the bindings'); return saver.settled(gen); },
    shown: publish
  }, bindings, events, quitting);
  let core = makeCore();
  /* What the world tells the hub. */
  function fromWorld(m: FromWorld) {
    if (m.k === 'heard') { if (copies === null) core.heard(m.id, m.what, m.where && { copy: copyOf(m.id).copy, ...m.where }); }
    else if (m.k === 'where') whereWaiting.get(m.n)?.(m.list);
    /* The world's own lines, its tick reports among them: through the one log gate, like the hub's. */
    else if (m.k === 'note') note(m.text);
  }
  /* Never throws, and never opens the Manager unless there's an app or a bind to ask about. */
  const apiLaunch = (raw: string) => road.launch(raw);

  /* What the Manager can ask for. The tray's items come through here too, except Bring everyone here,
     which any page on the channel could otherwise send. */
  const commands: { [K in Command['k']]: (c: Extract<Command, { k: K }>) => Promise<Answer> } = {
    call: ({ id }) => whenRestored(() => withBuddy(id, async () => {
      if (roster.count(id)) return OK;
      roster.add(id); sendPets();
      return outChanged();
    })),
    another: ({ id }) => whenRestored(() => withBuddy(id, async b => {
      if (!roster.add(id)) return refuse(tooMany(b.name, MAX_COPIES));
      sendPets();
      return outChanged();
    })),
    'dismiss-one': ({ id }) => whenRestored(() => withBuddy(id, async () => {
      const copy = roster.drop(id); if (copy === null) return OK;
      send({ k: 'dismiss', id: copy });
      return outChanged();
    })),
    dismiss: ({ id }) => whenRestored(() => withBuddy(id, async () => {
      for (const copy of roster.clear(id)) send({ k: 'dismiss', id: copy });
      return outChanged();
    })),
    bring: ({ id }) => withBuddy(id, async () => {
      for (const copy of copiesOf(id)) send({ k: 'bring', id: copy });
      return OK;
    }),
    act: ({ id, action }) => withBuddy(id, async () => { actOn(id, action); return OK; }),
    import: c => importFile({ name: c.name, content: c.content }, !!c.call, c.rev),
    replace: answerReplace,
    export: ({ id, owner }) => exportBuddy(id, owner),
    delete: ({ id, rev }) => whenRestored(() => withBuddy(id, async b => {
      if (rev !== revisions.of(id)) return refuse(changedSinceDelete(b.name));
      if (!await keepEmpty()) return refuse(notDeleted(b.name, 'settings'));
      try { await library.remove(id); }
      catch (e) { note(`delete failed: ${id}: ${reason(e)}`); return refuse(notDeleted(b.name, 'files')); }
      for (const copy of roster.clear(id)) send({ k: 'dismiss', id: copy });
      revisions.changed(id);
      shelf = shelf.filter(x => x.id !== id);
      core.removed(id);
      if (quiet.includes(id)) { quiet = quiet.filter(x => x !== id); sendLook(); }
      forget(unread.get(id));
      unread.delete(id);
      note(`deleted ${id}`);
      return outChanged();
    })),
    hide: ({ on }) => setHidden(on),
    pause: async ({ on }) => { paused = on; if (on) buddyMenu.close(); pauseWorld(); await changed(); return OK; },
    autostart: async ({ on }) => {
      try { autostart = await shell.autostart(on); }
      catch (e) {
        note(`autostart failed: ${reason(e)}`);
        if (!packaged) return refuse(notSet('Start with Windows'));
        await readAutostart();
        await catchUp(); /* the tray's tick */
        return refuse(startupInWindows());
      }
      await changed();
      return OK;
    },
    /* Off removes only what's ours. A failure says what Start with Windows does, and shows what
       Windows has now. */
    files: async ({ on }) => {
      if (packaged) { note('files: the package declares .buddy files'); return refuse(notSet(FILES)); }
      try { files = await shell.fileAssoc(on); }
      catch (e) {
        note(`files failed: ${kindOf(e)}`);
        await readFiles();
        return refuse(notSet(FILES));
      }
      publish();
      return OK;
    },
    /* Either way the tracker is told again, so turning it on is a new watch with a first snapshot,
       even if the stop never got through. */
    walk: ({ on }) => whenRestored(async () => {
      if (on === walk) return OK;
      walk = on; seen = []; watching = null;
      feed();
      return outChanged();
    }),
    /* Settings for everyone, and one buddy's own, kept with who's out. */
    names: ({ on }) => whenRestored(async () => {
      if (on === names) return OK;
      names = on; sendLook();
      return outChanged();
    }),
    talk: ({ on }) => whenRestored(async () => {
      if (on === talk) return OK;
      talk = on; sendLook();
      return outChanged();
    }),
    talks: ({ id, on }) => whenRestored(() => withBuddy(id, async () => {
      if (on === !quiet.includes(id)) return OK;
      quiet = on ? quiet.filter(x => x !== id) : [...quiet, id];
      sendLook();
      return outChanged();
    })),
    exclude: ({ app, on }) => whenRestored(async () => {
      const name = app.toLowerCase(), others = exclude.filter(a => a !== name);
      exclude = on ? [...others, name].sort() : others;
      if (seen.length) feed(); /* with no list yet, it goes with the first snapshot */
      return outChanged();
    }),
    look: ({ look: asked }) => whenRestored(async () => {
      const change = lookChange(asked);
      if (!change || !look) return OK;
      const l: Look = { ...look, ...change };
      if (sameLook(l, look)) return OK;
      look = l;
      note(`look: ${l.palette} ${l.mode}`);
      tellLook();
      return outChanged();
    }),
    api: ({ on }) => whenRestored(async () => {
      void core.switch(on);
      if (!on) asking = [];
      return outChanged();
    }),
    /* Only an app that's waiting can be answered, and by the name it asked with. */
    'api-answer': ({ app, allow }) => whenRestored(async () => {
      const name = asking.find(same(app));
      if (name === undefined) return OK;
      asking = asking.filter(a => a !== name);
      apiApps = [...apiApps.filter(a => !same(name)(a.name)), { name, allow }];
      return outChanged();
    }),
    /* Its holds and questions end, its bindings go, and so does its events file. */
    'api-forget': ({ app }) => whenRestored(async () => {
      void core.forget(appOf(app)?.name ?? app);
      apiApps = apiApps.filter(a => !same(app)(a.name));
      return outChanged();
    }),
    /* Off ends what that switch covered, at once: talk off takes nothing back that's showing, and ends
       nothing else; events off clears what it had, file and all; bind off ends the app's questions. */
    'api-scope': ({ app, scope, on }) => whenRestored(async () => {
      const a = appOf(app);
      if (!a || !(['talk', 'events', 'bind'] as Scope[]).includes(scope)) return OK;
      const { [scope]: _, ...rest } = a;
      apiApps = apiApps.map(x => x === a ? on ? rest : { ...rest, [scope]: false } : x);
      if (!on && scope === 'bind') core.unask(a.name);
      if (!on && scope === 'events') core.mute(a.name);
      return outChanged();
    }),
    'api-bind': ({ ask, buddy }) => whenRestored(async () => {
      if (buddy !== null && !shelf.some(b => b.id === buddy)) return refuse(gone(buddy));
      core.answer(ask, buddy);
      return outChanged();
    }),
    'api-unbind': ({ buddy }) => whenRestored(async () => { void core.unbind(buddy); return outChanged(); }),
    'api-badge': ({ buddy, on }) => whenRestored(async () => { void core.badge(buddy, on); return outChanged(); }),
    maker: ({ id }) => openMaker(id),
    'maker-open': ({ id }) => makerOpen(id),
    'maker-save': makerSave,
    'maker-try': makerTry,
    'save-page': savePage,
    report: async ({ problem }) => { note('import failed: a page couldn\'t read a file'); return refuse(problem); },
    clear: async ({ id }) => { failures = id ? failures.filter(f => f.id !== id) : []; publish(); return OK; }
  };
  /* async, so a command nobody knows is answered as broken, not left hanging */
  /* Stress mode (--buddies) has the API off entirely: the Manager shows none of it, and nothing it
     could still be sent changes the switch, an app or a binding. */
  const run = async (c: Command) => {
    if (copies !== null && c.k.startsWith('api')) { note(`manager ${c.k}: the API is off with --buddies`); return OK; }
    return commands[c.k](c as never);
  };

  /* Only reading the buddy holds the queue. The dialog stays open for as long as someone leaves it,
     and the tray, monitors and imports can't wait for that. */
  async function exportBuddy(id: string, owner?: string): Promise<Answer<Exported>> {
    const packed = await queued(() => withBuddy<{ name: string; file: string }>(id, async b => {
      if (saving) return refuse(saveOpen(b.name));
      saving = true; /* before anything waits, so a second dialog can't start in the gap */
      try { return { ok: true, value: { name: b.name, file: await library.packed(id) } }; }
      catch (e) { saving = false; note(`export failed: ${id}: ${reason(e)}`); return refuse(notExported(b.name, 'read')); }
    }), 'an export');
    if (!packed.ok) return packed;
    const { name, file } = packed.value!;
    try {
      const done = await shell.saveAs({ name: saveName(name), filters: [{ name: 'Buddy file', extensions: [EXTENSION] }], ...ownedBy(owner), content: file });
      note(`export ${done ? 'saved' : 'cancelled'}: ${id}`);
      return { ok: true, value: { saved: done } };
    } catch (e) { note(`export failed: ${id}: ${reason(e)}`); return refuse(notExported(name, 'save')); }
    finally { saving = false; }
  }

  /* The person's answers about apps and bindings. */
  const DURABLE = new Set<Command['k']>(['api-answer', 'api-bind', 'api-unbind', 'api-forget', 'api-scope', 'api', 'api-badge']);
  /* Whoever asked may have gone by the time it's done, and the work finishes regardless. */
  async function answer(id: string, c: Command) {
    /* An import's name is a file's, and stays out. */
    note(`manager ${c.k} ${'id' in c ? c.id || '' : 'name' in c && c.k !== 'import' ? c.name : ''}`.trimEnd());
    open.set(id, now());
    const t = c.k === 'maker-save' ? phases(`maker save of ${c.id}`) : null;
    if (t) saveTraces.set(c, t);
    const work = OFF_QUEUE.has(c.k) ? run(c)
      : c.k === 'import' ? Promise.resolve(admit(c, () => run(c)))
      : queued(() => run(c), c.k);
    let done = await work.catch((e: unknown) => { note(`hub error ${e}`); return refuse(broke(c.k)); }).finally(() => t?.end());
    /* Who's allowed and who's bound to whom is shown done only once it's on disk, so a quit can't lose
       what the person saw done. Waited for here, off the queue, which the write itself goes through.
       A write that failed says so: the change stays, and goes in the next write that works. */
    if (DURABLE.has(c.k) && done.ok && !await saver.settled()) done = refuse(settingsNotSaved());
    open.delete(id);
    wire.post({ k: 'done', id, answer: done });
  }
  function heard(m: Said) {
    if (m.k === 'hello') publish();
    else if (m.k === 'do') void answer(m.id, m.cmd);
    else if (m.k === 'maker-hello' || m.k === 'maker-left') makers.heard(m);
    /* Not through the queue: what it sent before this is still in there, and has to know. */
    else if (m.k === 'maker-leaving') closing.add(m.session);
    else if (m.k.startsWith('menu-')) buddyMenu.heard(m);
    else if (m.k === 'look-ask') tellLook();
    else avifHeard(m);
  }
  function avifHeard(m: Said) {
    if (m.k !== 'avif-broken' || broken.has(m.src)) return;
    broken.add(m.src);
    note(`avif ${m.src} left out for this run: an overlay couldn't draw it`);
    if (started) sendPets();
  }

  /* Apps listening hear that it's going, if the exe's grace gives the time to write it. The hub doesn't
     hold the quit for it: quit_wait and quit_ready are the Maker's, for saves. */
  function quit() { quitting = true; core.quitting(); }

  async function showManager() { wantManager = true; await readAutostart(); await readFiles(); await catchUp(); }
  /* Packaged only: what Windows says now, in case the person changed it in Windows Settings. */
  async function readAutostart() {
    if (!packaged) return;
    let now: boolean;
    try { now = await shell.autostart(); }
    catch (e) { note(`autostart read failed: ${reason(e)}`); return; }
    if (now !== autostart) { autostart = now; trayStale = true; publish(); }
  }
  /* Not packaged only. A read that fails leaves what was known. */
  async function readFiles() {
    if (packaged) return;
    let now: boolean;
    try { now = await shell.fileAssoc(); }
    catch (e) { note(`files read failed: ${kindOf(e)}`); return; }
    if (now !== files) { files = now; publish(); }
  }

  async function trayChoice(id: string) {
    if (id.startsWith(BUDDY)) {
      const b = id.slice(BUDDY.length);
      if (!restored) return note('tray: still getting ready');
      await run(roster.count(b) ? { k: 'dismiss', id: b } : { k: 'call', id: b });
    }
    else if (id === 'manager') await showManager();
    else if (id === 'bring') await bringEveryone();
    else if (id === 'hide') await run({ k: 'hide', on: !hidden });
    else if (id === 'pause') await run({ k: 'pause', on: !paused });
    else if (id === 'autostart') { await readAutostart(); await run({ k: 'autostart', on: !autostart }); }
    else if (id === 'library') await shell.openDataFolder();
    else note(`tray: unknown item ${id}`);
  }
  /* A checked item ticks itself when clicked, so one that changed nothing has to be put right. */
  async function trayItem(id: string) {
    await trayChoice(id);
    await tray().catch(() => { trayStale = true; return catchUp(); });
  }
  function system(s: System) {
    const now = s.userState === 'away';
    if (now !== away) { away = now; note(`user ${now ? 'away' : 'back'}`); pauseWorld(); void later(catchUp, 'away or back'); }
    /* API 2: buddies are kept on top while nothing is full screen, so a game or a presentation never
       has them pushed over it. */
    if (newer()) { raiseWant = s.userState === 'normal'; void sendRaise(); }
  }
  async function sendRaise() {
    if (raiseBusy) return;
    raiseBusy = true;
    try {
      while (raiseWant !== null && raiseWant !== raiseSent) {
        const on = raiseWant;
        try { await shell.raise(on); raiseSent = on; }
        catch (e) { raiseSent = null; note(`raise failed: ${reason(e)}`); break; }
      }
    } finally { raiseBusy = false; }
  }

  async function start() {
    const info = await shell.info();
    if (info.api < MIN_API) {
      note(`this app needs exe api ${MIN_API}, and the exe has ${info.api}`);
      await shell.traySet({ tooltip: 'Desktop Buddies needs a newer exe' });
      return;
    }
    exeApi = info.api;
    packaged = info.packaged === true;
    note(`exe api ${info.api}`);
    const o = options(info.args);
    /* Another app asked, and nothing was running to answer: say so and go, with nothing opened,
       read, seeded or called out. */
    if (o.api !== null) {
      const read = readRequest(o.api), r = read.v === 2 ? notRunning2(read) : notRunning(read);
      const work = (r ? road.replies.write(r) : Promise.resolve()).catch(e => note(`api: hub error ${e}`));
      const late = await Promise.race([work.then(() => false), wait(COLD_MS).then(() => true)]);
      note(`api: started by a request, so not running${r ? '' : ', no reply'}${late ? ', and it ran out of time' : ''}`);
      await shell.quit();
      return;
    }
    ({ mode, copies, trace } = o);

    /* Listening starts inside the queue's first job, so nothing an event queues can run ahead of
       it. It has to start before take_opened, or a file sent as an event would be missed. */
    await later(async () => {
      /* First, so nothing this run starts writing can miss the quit. */
      await shell.on('quitting', quit);
      wire.listen(heard);
      menuWire?.listen(m => { if (m.k.startsWith('menu-')) buddyMenu.heard(m); else if (m.k === 'look-ask') tellLook(); else avifHeard(m); });
      await shell.on('cursor', c => send({ k: 'cursor', ...c }));
      await shell.on('monitors', list => { const n = ++listsSeen; void later(() => monitors(list, n), 'monitors'); });
      await shell.on('tray', e => { void later(() => trayItem(e.id), 'a tray item'); });
      await shell.on('tray-click', () => { void later(showManager, 'showing the Manager'); });
      await shell.on('system', system);
      try { await windows.listen(windowsSeen); } catch { note('windows listen failed'); }
      await shell.on('open-file', arrived);
      if (newer()) await shell.on('window-closed', e => makers.closed(e.label));
      await shell.on('second-launch', e => {
        const asked = apiArg(e.args);
        if (asked !== null) return apiLaunch(asked);
        note(`second launch: ${argsSeen(e.args)}`);
        if (!e.args.some(isBuddyFile)) void later(showManager, 'showing the Manager');
      });

      stocked = await stock();
      autostart = await shell.autostart();
      await readFiles();
      system(await shell.system());
      trayStale = true;
      const asked = ++listsSeen;
      await monitors(await shell.monitors(), asked);
      const opened = await shell.takeOpened();
      /* Read settings or not, a file at launch takes the way it always has: at once if it can, else
         it waits like any other. */
      for (const f of opened) { if (complete) await launched(f); else arrived(f); }
      /* The Manager opens with the app. Not at sign-in, which is the only way Start with Windows runs
         it, since its Run entry carries no flag. A file at launch has its own way. */
      if (o.manager && !autostart && !opened.length && !info.args.some(isBuddyFile)) await showManager();
      publish();
      note(`hub up: ${wanted.length} monitors, ${shelf.length} in the library, ${pets().length} out`);
    });
  }

  return { start, world: fromWorld, note, get settled() { return queue; } };
}
