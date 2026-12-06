/* The setup window's page. Rust (src/win/window.rs) sets window.SETUP before it loads, calls
   setupProgress(f) while the install runs, setupAsk() if Desktop Buddies is open (the installer said
   so and changed nothing), and setupFinish({state, code}) when it ends; the page answers
   over IPC with one word each: ready:<report>, shown (it has the result), update, not-now, close,
   drag. */
import { loadArt, loads, play, type Art } from './art';
import * as words from './words';
import { shownProgress } from './progress';

interface Setup { version: string; installed: string | null; dark: boolean; mode: 'install' | 'check' }
interface Finish { state: words.Ending; code: number }
declare global {
  interface Window {
    SETUP?: Setup;
    ipc?: { postMessage(m: string): void };
    setupProgress?: (f: number) => void;
    setupFinish?: (f: Finish) => void;
    setupAsk?: () => void;
  }
}

const setup: Setup = window.SETUP ?? { version: '0.0.0', installed: null, dark: matchMedia('(prefers-color-scheme: dark)').matches, mode: 'install' };
const say = (m: string) => window.ipc?.postMessage(m);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const win = $('win');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
document.documentElement.dataset.theme = setup.dark ? 'dark' : 'light';

function text(prefix: string, line: words.Line) {
  $(`${prefix}-title`).textContent = line.title;
  $(`${prefix}-sub`).textContent = line.sub;
}
function state(s: 'loading' | 'installing' | 'done' | 'asking' | 'failed') {
  win.dataset.state = s;
  const button = s === 'asking' ? $('update') : s === 'failed' ? $('close') : null;
  button?.focus();
}

/* Dragging the window by anything that isn't a button. */
win.addEventListener('mousedown', e => {
  if (e.button === 0 && !(e.target as HTMLElement).closest('button')) say('drag');
});
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('keydown', e => { if (e.key === 'Escape') say('close'); });
$('x').addEventListener('click', () => say('close'));
$('close').addEventListener('click', () => say('close'));
$('not-now').addEventListener('click', () => say('not-now'));

let stops: (() => void)[] = [];
let target = 0, shown = 0, started = 0, finished: Finish | null = null;
/* Which walk is on: a walk that's been called off stops at its next frame. */
let walking = 0;

function stopAll() { stops.forEach(s => s()); stops = []; }

function walk(art: Art) {
  const walker = $<HTMLImageElement>('walker'), bar = $('bar'), line = $('line');
  stops.push(play(walker, art.poses.walk, reduced));
  if (art.faces === 'left') walker.classList.add('flip');
  started = performance.now();
  target = 0; shown = 0; finished = null;
  const mine = ++walking;
  const tick = (now: number) => {
    if (mine !== walking) return;
    shown = shownProgress(shown, target, now - started, finished?.state === 'done');
    bar.style.width = `${(shown * 100).toFixed(1)}%`;
    line.setAttribute('aria-valuenow', String(Math.round(shown * 100)));
    const room = line.clientWidth - walker.clientWidth;
    walker.style.translate = `${Math.max(0, room * shown).toFixed(1)}px 0`;
    if (finished?.state === 'done' && shown >= 1) return arrive(art);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function arrive(art: Art) {
  stopAll();
  stops.push(play($<HTMLImageElement>('happy'), art.poses.happy, reduced));
  state('done');
  setTimeout(() => say('close'), 1600);
}

function install(art: Art) {
  text('inst', words.installing(setup.version, setup.installed));
  state('installing');
  walk(art);
}

window.setupProgress = f => { if (Number.isFinite(f)) target = Math.max(target, Math.min(f, 0.95)); };
window.setupFinish = f => {
  say('shown'); // the window waits for this, and says the result itself if it never comes
  finished = f;
  if (f.state === 'done') return; // the walk finishes the line, then arrive()
  walking++;
  stopAll();
  text('fail', words.ended(f.state, f.code));
  state('failed');
};

async function fontsReady() {
  const want = ['DynaPuff', 'Lexend'];
  await Promise.all(want.map(f => document.fonts.load(`16px ${f}`).catch(() => [])));
  return Object.fromEntries(want.map(f => [f, document.fonts.check(`16px ${f}`)]));
}

async function main() {
  const [art, fonts] = await Promise.all([loadArt(), fontsReady()]);
  text('done', words.done);
  const ask = words.asking(setup.version, setup.installed);
  text('ask', ask);
  $('update').textContent = ask.yes;
  $('not-now').textContent = ask.no;
  $('close').textContent = words.close;
  if (art.credit) { const c = $('credit'); c.textContent = art.credit; c.hidden = false; }
  $('update').addEventListener('click', () => { stopAll(); say('update'); install(art); });
  const askNow = () => { stops.push(play($<HTMLImageElement>('waver'), art.poses.wave, reduced)); state('asking'); };
  window.setupAsk = () => { walking++; stopAll(); askNow(); };

  if (setup.mode === 'check') {
    const pictures = await Promise.all(Object.values(art.poses).flatMap(p => [...p.frames, p.still]).map(loads));
    const ok = Object.values(fonts).every(Boolean) && pictures.every(Boolean);
    say('ready:' + JSON.stringify({ ok, fonts, art: art.kind, pictures: pictures.length, theme: setup.dark ? 'dark' : 'light', title: words.installing(setup.version, setup.installed).title }));
    return;
  }
  install(art);
  say('ready:{}');
}

main();
