/* The web host: joins the simulation to a page. Everything it needs from the browser comes
   through `env`, so tests can run it with a fake one. */
import { createSim, type Pace } from '@buddies/engine';
import { createTerrain, type Rectangle } from '@buddies/terrain';
import { createView } from '@buddies/view';
import type { decodeAvif } from '@buddies/view/anim';

export interface PageEnv {
  random(): number;
  now(): number;
  after(ms: number, f: () => void): number;
  cancel(id: number): void;
  frame(f: (now: number) => void): void;
  listen(type: string, f: (e: never) => void, o?: AddEventListenerOptions): void;
}
export interface WorldOptions {
  root: HTMLElement;
  bounds(): { w: number; h: number };
  onMenu?: (id: string, x: number, y: number) => void;
  pace?: Pace;
  env?: PageEnv;
  /* the page's one-at-a-time decoder (createDecoder), shared with the Maker's previews; without one, the view's own */
  decode?: typeof decodeAvif;
}

const browser = (): PageEnv => ({
  random: () => Math.random(), now: () => performance.now(),
  after: (ms, f) => setTimeout(f, ms) as unknown as number, cancel: id => clearTimeout(id),
  frame: f => { requestAnimationFrame(f); },
  listen: (type, f, o) => addEventListener(type, f as EventListener, o)
});

const PAGE = { x: 0, y: 0, scale: 1 };

export function createWorld(opt: WorldOptions) {
  const root = opt.root, env = opt.env || browser();
  const page = (): Rectangle[] => { const b = opt.bounds(); return [{ id: 'page', kind: 'screen', rect: { x: 0, y: 0, w: b.w, h: b.h }, z: 0, terrain: true, scale: 1 }]; };
  const sim = createSim({ terrain: createTerrain(page()), pace: opt.pace, random: env.random, now: env.now, after: env.after, cancel: env.cancel });
  /* Format 3 poses play here too: each AVIF, held in its data URL, goes to the engine by a short name,
     and a pose this page can't decode is left out, so she falls back as with an empty slot. One whose
     data URL doesn't even convert is left out the same way, alone. Only AVIFs some buddy still has
     are held: the rest are let go at each sync. */
  const names = new Map<string, string>(), bytes = new Map<string, Uint8Array>(), broken = new Set<string>();
  let last: Parameters<typeof sim.sync>[0] | null = null, made = 0;
  const nameOf = (src: string) => {
    let n = names.get(src);
    if (!n) {
      n = `p${made++}.avif`; names.set(src, n);
      try { const bin = atob(src.slice(src.indexOf(',') + 1)); bytes.set(n, Uint8Array.from(bin, c => c.charCodeAt(0))); }
      catch { broken.add(n); }
    }
    return n;
  };
  const view = createView({ root, input: sim.input, viewport: PAGE, onMenu: opt.onMenu,
    avif: async n => bytes.get(n)!, decode: opt.decode, broken: n => { broken.add(n); if (last) sync(last); } });
  const world = Object.assign(sim.world, { root, onMenu: opt.onMenu || null });

  env.listen('resize', () => sim.setRects(page()));
  env.listen('pointermove', (e: PointerEvent) => {
    const r = root.getBoundingClientRect();
    sim.input.pointer(e.clientX - r.left, e.clientY - r.top);
  }, { passive: true });

  function frame(now: number) {
    sim.advance(now);
    view.apply(sim.frame(PAGE));
    env.frame(frame);
  }
  env.frame(frame);

  const sync: typeof sim.sync = state => {
    last = state;
    const used = new Set<string>();
    sim.sync({ ...state, pets: state.pets.map(p => !Object.values(p.poses).some(x => x && x.anim) ? p : { ...p, poses: Object.fromEntries(Object.entries(p.poses).flatMap(([k, x]) => {
      if (!x || !x.anim) return [[k, x]];
      const n = nameOf(x.anim.src); used.add(x.anim.src);
      return broken.has(n) ? [] : [[k, { ...x, anim: { ...x.anim, src: n } }]];
    })) }) });
    for (const [src, n] of names) if (!used.has(src)) { names.delete(src); bytes.delete(n); broken.delete(n); }
  };
  return {
    world, sync, act: sim.act, actAll: sim.actAll,
    /* debugging: advance n frames by hand, inspect buddies */
    step: sim.step, pets: sim.pets,
    pause(v = true) { world.paused = v; },
    poof: sim.poof,
    /* for tests: how many AVIFs it holds */
    held: () => ({ names: names.size, bytes: bytes.size })
  };
}
export type World = ReturnType<typeof createWorld>;
