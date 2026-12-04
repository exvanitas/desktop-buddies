/* The page's windows as the terrain's rectangles: which edges a buddy may stand, climb and hang on.

   One rule for every page: a window whose top is at or near the top of the page, within a buddy's height
   of it, has no ground on top. She'd stand there out of the way, half off the screen, as she would on a
   desktop window pushed up against a monitor's top edge, where the app's terrain cuts it the same way.
   "The top of the page" is where the page starts, not where it's scrolled to, so the rule doesn't change as
   you scroll: a card that carries her up as you read down keeps carrying her.

   A page can say otherwise on a window: data-ground="top" keeps its top as ground however near the top it
   is. data-cut names edges that are never ground, wherever the window is (data-cut="top left"). */
import type { Rectangle } from '@buddies/terrain';

/* How tall she's drawn, at most, in CSS pixels above her feet: her size times her biggest pose's scale.
   The band at the top of the page that isn't ground is the tallest buddy out.
   With no size of her own she's the engine's 120 (create-pet.ts). */
export const tallest = (b: { size?: number; poses?: Partial<Record<string, { scale?: number }>> }) =>
  (b.size || 120) * Math.max(1, ...Object.values(b.poses || {}).map(p => p?.scale ?? 1));

export type Edge = NonNullable<Rectangle['cut']>[number];
const EDGES: Edge[] = ['top', 'bottom', 'left', 'right'];
const edges = (s: string | undefined) => (s || '').split(/\s+/).filter((e): e is Edge => EDGES.includes(e as Edge));

/* One window as measured on the page: its box in the viewport, and its data-surface, data-cut and data-ground. */
export interface Measured { id?: string; box: { left: number; top: number; width: number; height: number }; cut?: string; ground?: string }

export interface Where {
  /* the stage's box in the viewport */
  root: { left: number; top: number; width: number; height: number };
  /* fixed over the viewport (its world is the screen, and the page scrolls under it), or a box in the page */
  fixed: boolean;
  /* how far the page is scrolled down */
  scrollY: number;
  /* the tallest buddy out or loaded, drawn (tallest()): the band at the top of the page that isn't ground */
  reach: number;
}

export function surfaceRects(windows: Measured[], w: Where): Rectangle[] {
  const list: Rectangle[] = [{ id: 'page', kind: 'screen', rect: { x: 0, y: 0, w: w.root.width, h: w.root.height }, z: 0, terrain: true, scale: 1 }];
  windows.forEach((el, i) => {
    const b = el.box;
    if (b.width < 1 || b.height < 1) return;
    const y = b.top - w.root.top;
    /* where its top is when the page is at its start: on a fixed stage the page scrolls under it */
    const fromStart = w.fixed ? y + w.scrollY : y;
    const cut = new Set(edges(el.cut));
    if (fromStart < w.reach && !edges(el.ground).includes('top')) cut.add('top');
    list.push({ id: el.id || `s${i}`, kind: 'window', rect: { x: b.left - w.root.left, y, w: b.width, h: b.height }, z: i + 1, terrain: true, scale: 1, ...(cut.size ? { cut: EDGES.filter(e => cut.has(e)) } : {}) });
  });
  return list;
}
