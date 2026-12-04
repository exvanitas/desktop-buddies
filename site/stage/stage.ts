/* Buddies on the site's own pages, with the app's engine, terrain and view. The page's cards are the
   windows: a buddy walks on them, climbs their sides, hangs under them and rides along as the page
   scrolls, as she does on a desktop when a window moves. The layer they're drawn on is the screen.

   Built by site/build.mjs into one classic script, `BuddyStage`. Nothing here reaches past the page's
   own origin: the buddy's data and pictures come from the site, by the paths in her JSON. */
import { createSim, type BuddyData, type Chatter } from '@buddies/engine';
import { createTerrain } from '@buddies/terrain';
import { createView } from '@buddies/view';
import { LIMIT } from '@buddies/buddy-file';
import { band, surfaceRects, tallest } from './surfaces';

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

  /* the tallest buddy out, as drawn: a window top within her height of the screen's top isn't ground.
     With nobody out, the page's own buddy, or the size the page gives. */
  const empty = buddy ? tallest(buddy) : o.size ?? 150;
  let reach = empty;
  const fixed = getComputedStyle(root).position === 'fixed';
  /* the windows someone stands on now: they keep their tops, so a rider rides on as the page scrolls.
     The terrain is made again whenever that set changes, so the exception ends when she leaves. A second
     buddy can land on a top kept for a rider while the rider is there: a known gap, left as it is. */
  let live: ReturnType<typeof createSim> | null = null;
  const riding = () => {
    const on = new Set<string>();
    for (const p of live?.pets.values() ?? []) { const s = p.here(); if (s && s.kind === 'floor') on.add(s.owner); }
    return [...on].sort().join(' ');
  };
  let rode = '';
  const rects = () => {
    rode = riding();
    return surfaceRects(
      [...root.ownerDocument.querySelectorAll<HTMLElement>(o.surfaces)].map(el => ({ id: el.dataset.surface, box: el.getBoundingClientRect(), cut: el.dataset.cut, ground: el.dataset.ground })),
      { root: root.getBoundingClientRect(), reach, riding: new Set(rode ? rode.split(' ') : []) }
    );
  };
  const sim = createSim({
    terrain: createTerrain(rects()), random: Math.random, now: () => performance.now(),
    after: (ms, f) => setTimeout(f, ms) as unknown as number, cancel: id => clearTimeout(id)
  });
  live = sim;
  /* Format 3 poses: each AVIF is fetched from the site when she first needs it. One this browser can't
     play is left out, and she does what she'd do without it (Safari can't decode animated AVIF yet). */
  const broken = new Set<string>();
  const view = createView({
    root, input: sim.input, viewport: PAGE,
    /* an AVIF over the reader's cap for one image is refused before a byte of it is decoded; the view
       then walks its header against the same caps the app uses (avifHeader) before its decoder sees it */
    avif: async src => {
      const res = await fetch(src, { credentials: 'omit' });
      if (!res.ok || Number(res.headers.get('content-length') || 0) > LIMIT.image) throw new Error(`${src}: not served, or over ${LIMIT.image} bytes`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > LIMIT.image) throw new Error(`${src}: over ${LIMIT.image} bytes`);
      return bytes;
    },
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
  if (!fixed) new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; sim.world.paused = !seen; }).observe(root);
  const frame = (now: number) => {
    sim.advance(now);
    if (riding() !== rode) moved();
    if (seen) view.apply(sim.frame(PAGE));
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  let pets: BuddyData[] = [];
  const max = o.max ?? 4;
  function sync() { sim.sync({ pets: pets.map(playable), chatter: o.chatter ?? 'low', names: o.names ?? false, bubbles: true }); }
  /* the band follows who's out: it grows when a taller buddy comes out and shrinks when she goes home */
  const fit = () => {
    const next = band(pets, empty);
    if (next !== reach) { reach = next; sim.setRects(rects()); }
  };
  const add = (b: Omit<BuddyData, 'id'> | null) => {
    if (!b || pets.length >= max) return false;
    pets = [...pets, { ...b, id: uid() }]; fit(); sync(); return true;
  };
  /* another copy of the page's own buddy */
  const call = () => add(buddy);
  if (buddy) for (let i = 0; i < (o.copies ?? 1); i++) call();
  return {
    call,
    /* another buddy, by her JSON's address on the site: fetched the first time, then out she comes */
    bring: async (url: string) => add(await load(url)),
    count: () => pets.length,
    max,
    home() { pets = []; sync(); fit(); },
    /* the page moved a card itself, as a dragged window */
    moved,
    act: (what: 'chase' | 'dance' | 'wave') => sim.actAll(what)
  };
}
