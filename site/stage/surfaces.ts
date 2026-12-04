/* The page's windows as the terrain's rectangles: which edges a buddy may stand, climb and hang on.

   One rule for every page: a window whose top is at or near the top of the screen, within a buddy's
   height of it, has no ground on top for a buddy to land on. She'd stand there out of the way, half off
   the screen, as she would on a desktop window pushed up against a monitor's top edge, where the app's
   terrain cuts it the same way. A buddy already standing on a window keeps it, though: a card that
   carries her up as you read down keeps carrying her. "The screen" is the stage's own box.

   A page can say otherwise on a window: data-ground="top" keeps its top as ground however near the top it
   is. data-cut names edges that are never ground, wherever the window is (data-cut="top left"). */
import type { Rectangle } from '@buddies/terrain';

/* How tall she's drawn, at most, in CSS pixels above her feet: her size times her biggest pose's scale,
   plus her lift off a floor (a share of her size, look.ts) when it raises her. The band at the top of the
   screen that isn't ground is the tallest buddy out. With no size of her own she's the engine's 120
   (create-pet.ts). */
export const tallest = (b: { size?: number; lift?: { floor?: number }; poses?: Partial<Record<string, { scale?: number }>> }) =>
  (b.size || 120) * (Math.max(1, ...Object.values(b.poses || {}).map(p => p?.scale ?? 1)) + Math.max(0, b.lift?.floor ?? 0));

/* The band at the top of the screen that isn't ground: the tallest of the buddies out, or `empty` when
   nobody is. It follows who's out, so it shrinks when a tall buddy goes home. */
export const band = (out: Parameters<typeof tallest>[0][], empty: number) => out.length ? Math.max(...out.map(tallest)) : empty;

export type Edge = NonNullable<Rectangle['cut']>[number];
const EDGES: Edge[] = ['top', 'bottom', 'left', 'right'];
const edges = (s: string | undefined) => (s || '').split(/\s+/).filter((e): e is Edge => EDGES.includes(e as Edge));

/* One window as measured on the page: its box in the viewport, and its data-surface, data-cut and data-ground. */
export interface Measured { id?: string; box: { left: number; top: number; width: number; height: number }; cut?: string; ground?: string }

export interface Where {
  /* the stage's box in the viewport: her world, the screen */
  root: { left: number; top: number; width: number; height: number };
  /* the windows a buddy stands on now, by id: their tops stay ground wherever they are */
  riding?: ReadonlySet<string>;
  /* the tallest buddy out or loaded, drawn (tallest()): the band at the top of the page that isn't ground */
  reach: number;
}

export function surfaceRects(windows: Measured[], w: Where): Rectangle[] {
  const list: Rectangle[] = [{ id: 'page', kind: 'screen', rect: { x: 0, y: 0, w: w.root.width, h: w.root.height }, z: 0, terrain: true, scale: 1 }];
  windows.forEach((el, i) => {
    const b = el.box;
    if (b.width < 1 || b.height < 1) return;
    const y = b.top - w.root.top, id = el.id || `s${i}`;
    const cut = new Set(edges(el.cut));
    if (y < w.reach && !edges(el.ground).includes('top') && !w.riding?.has(id)) cut.add('top');
    list.push({ id, kind: 'window', rect: { x: b.left - w.root.left, y, w: b.width, h: b.height }, z: i + 1, terrain: true, scale: 1, ...(cut.size ? { cut: EDGES.filter(e => cut.has(e)) } : {}) });
  });
  return list;
}
