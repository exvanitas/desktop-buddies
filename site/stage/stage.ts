/* Buddies on the site's own pages, with the app's engine, terrain and view. The page's cards are the
   windows: a buddy walks on them, climbs their sides, hangs under them and rides along as the page
   scrolls, as she does on a desktop when a window moves. The layer they're drawn on is the screen.

   Built by site/build.mjs into one classic script, `BuddyStage`. Nothing here reaches past the page's
   own origin: the buddy's data and pictures come from the site, by the paths in her JSON. */
import { createSim, type BuddyData, type Chatter } from '@buddies/engine';
import { createTerrain, type Rectangle } from '@buddies/terrain';
import { createView } from '@buddies/view';

export interface StageOptions {
  /* the layer buddies are drawn on, and the bounds of their world: fixed over the page, or a box in it */
  root: HTMLElement;
  /* the elements they treat as windows */
  surfaces: string;
  /* the buddy's JSON, made by the build from a .buddy file. Left out, the stage starts empty, and
     `bring` lets buddies out one at a time (the gallery). */
  buddy?: string;
  copies?: number; max?: number;
  /* her height in CSS pixels, before her own poses' scale; her file's own size when left out */
  size?: number;
  chatter?: Chatter; names?: boolean;
}

const PAGE = { x: 0, y: 0, scale: 1 };
type Edge = NonNullable<Rectangle['cut']>[number];
const EDGES: Edge[] = ['top', 'bottom', 'left', 'right'];
let made = 0;
const uid = () => `site${++made}`;

export async function start(o: StageOptions) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  /* each buddy's JSON once, however many copies of her come out */
  const files = new Map<string, Promise<Omit<BuddyData, 'id'> | null>>();
  const load = (url: string) => {
    let p = files.get(url);
    if (!p) {
      p = fetch(url, { credentials: 'omit' }).then(r => r.ok ? r.json() as Promise<Omit<BuddyData, 'id'>> : null).catch(() => null)
        .then(f => f && { ...f, ...(o.size ? { size: o.size } : {}) });
      files.set(url, p);
    }
    return p;
  };
  const buddy = o.buddy ? await load(o.buddy) : null;
  if (o.buddy && !buddy) return null;
  const root = o.root;

  const rects = (): Rectangle[] => {
    const r = root.getBoundingClientRect();
    const list: Rectangle[] = [{ id: 'page', kind: 'screen', rect: { x: 0, y: 0, w: r.width, h: r.height }, z: 0, terrain: true, scale: 1 }];
    root.ownerDocument.querySelectorAll<HTMLElement>(o.surfaces).forEach((el, i) => {
      const b = el.getBoundingClientRect();
      if (b.width < 1 || b.height < 1) return;
      /* data-cut names edges that aren't ground, as the app's terrain cuts a window at a monitor's edge:
         the hero's top is the page's top, so she'd stand there out of the way, half off the screen */
      const cut = (el.dataset.cut || '').split(/\s+/).filter((e): e is Edge => EDGES.includes(e as Edge));
      list.push({ id: el.dataset.surface || `s${i}`, kind: 'window', rect: { x: b.left - r.left, y: b.top - r.top, w: b.width, h: b.height }, z: i + 1, terrain: true, scale: 1, ...(cut.length ? { cut } : {}) });
    });
    return list;
  };
  const sim = createSim({
    terrain: createTerrain(rects()), random: Math.random, now: () => performance.now(),
    after: (ms, f) => setTimeout(f, ms) as unknown as number, cancel: id => clearTimeout(id)
  });
  /* Format 3 poses: each AVIF is fetched from the site when she first needs it. One this browser can't
     play is left out, and she does what she'd do without it (Safari can't decode animated AVIF yet). */
  const broken = new Set<string>();
  const view = createView({
    root, input: sim.input, viewport: PAGE,
    avif: async src => new Uint8Array(await (await fetch(src, { credentials: 'omit' })).arrayBuffer()),
    broken: src => { broken.add(src); sync(); }
  });
  const playable = (b: BuddyData): BuddyData => !broken.size ? b
    : { ...b, poses: Object.fromEntries(Object.entries(b.poses).filter(([, p]) => !p?.anim || !broken.has(p.anim.src))) };

  /* The cards move as the page scrolls or reflows: their windows move with them, carrying whoever's on top. */
  let queued = false;
  const moved = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; sim.setRects(rects()); }); };
  addEventListener('scroll', moved, { passive: true });
  addEventListener('resize', moved);
  new ResizeObserver(moved).observe(root.ownerDocument.body);
  addEventListener('pointermove', e => {
    const r = root.getBoundingClientRect();
    sim.input.pointer(e.clientX - r.left, e.clientY - r.top);
  }, { passive: true });

  /* A box on the page stops when it's out of sight, and so does every world when the tab is hidden. */
  let seen = true;
  if (getComputedStyle(root).position !== 'fixed') new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; sim.world.paused = !seen; }).observe(root);
  const frame = (now: number) => { sim.advance(now); if (seen) view.apply(sim.frame(PAGE)); requestAnimationFrame(frame); };
  requestAnimationFrame(frame);

  let pets: BuddyData[] = [];
  const max = o.max ?? 4;
  function sync() { sim.sync({ pets: pets.map(playable), chatter: o.chatter ?? 'low', names: o.names ?? false, bubbles: true }); }
  const add = (b: Omit<BuddyData, 'id'> | null) => { if (!b || pets.length >= max) return false; pets = [...pets, { ...b, id: uid() }]; sync(); return true; };
  /* another copy of the page's own buddy */
  const call = () => add(buddy);
  if (buddy) for (let i = 0; i < (o.copies ?? 1); i++) call();
  return {
    call,
    /* another buddy, by her JSON's address on the site: fetched the first time, then out she comes */
    bring: async (url: string) => add(await load(url)),
    count: () => pets.length,
    max,
    home() { pets = []; sync(); },
    /* the page moved a card itself, as a dragged window */
    moved,
    act: (what: 'chase' | 'dance' | 'wave') => sim.actAll(what)
  };
}
