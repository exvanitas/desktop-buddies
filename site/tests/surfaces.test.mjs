/* The rule every page's windows follow: a top within a buddy's height of the screen's top isn't ground to
   land on, but a window someone stands on keeps its top. */
import { describe, expect, it } from 'vitest';
import { surfaceRects } from '../stage/surfaces.ts';

const screen = { left: 0, top: 0, width: 1440, height: 852 };
const at = (top, more = {}) => ({ id: 'w', box: { left: 100, top, width: 400, height: 300 }, ...more });
const cutOf = (windows, where) => surfaceRects(windows, { root: screen, reach: 140, ...where }).filter(r => r.kind === 'window').map(r => r.cut);

describe('a window near the top of the page', () => {
  it('has no ground on top within her height of it, and has it below that', () => {
    expect(cutOf([at(0), at(58), at(139)])).toEqual([['top'], ['top'], ['top']]);
    expect(cutOf([at(140), at(400)])).toEqual([undefined, undefined]);
  });
  it('the band is her height: a taller buddy, a deeper band', () => {
    expect(cutOf([at(160)], { reach: 140 })).toEqual([undefined]);
    expect(cutOf([at(160)], { reach: 180 })).toEqual([['top']]);
  });
  it('is measured from the screen\'s top, so a card scrolled up near it is no ground for a new landing', () => {
    /* scrolled 600 down: a card 30 from the screen's top would put a new buddy half off the screen */
    expect(cutOf([at(30)])).toEqual([['top']]);
    expect(cutOf([at(58 - 600)])).toEqual([['top']]);
  });
  it('a window someone stands on keeps its top as the page scrolls it up, and only that one', () => {
    expect(cutOf([at(30, { id: 'card' }), at(30, { id: 'other' })], { riding: new Set(['card']) })).toEqual([undefined, ['top']]);
    /* a cut the page names stays cut, rider or not */
    expect(cutOf([at(30, { id: 'card', cut: 'top' })], { riding: new Set(['card']) })).toEqual([['top']]);
  });
  it('in a box on the page, is measured from the box\'s own top', () => {
    const box = { left: 0, top: 900, width: 600, height: 400 };
    const r = surfaceRects([at(950), at(1200)], { root: box, reach: 140 }).filter(x => x.kind === 'window');
    expect(r.map(x => [x.rect.y, x.cut])).toEqual([[50, ['top']], [300, undefined]]);
  });
  it('a page can keep a top as ground with data-ground="top"', () => {
    expect(cutOf([at(20, { ground: 'top' })])).toEqual([undefined]);
  });
  it('data-cut still names edges that are never ground, wherever the window is', () => {
    expect(cutOf([at(500, { cut: 'left right' })])).toEqual([['left', 'right']]);
    expect(cutOf([at(20, { cut: 'left' })])).toEqual([['top', 'left']]);
    expect(cutOf([at(500, { cut: 'top' })])).toEqual([['top']]);
    expect(cutOf([at(20, { cut: 'top', ground: 'top' })])).toEqual([['top']]);
    expect(cutOf([at(500, { cut: 'nonsense' })])).toEqual([undefined]);
  });
  it('keeps the screen, ids, places and order; skips windows with no size', () => {
    const r = surfaceRects([at(300, { id: 'a' }), { box: { left: 0, top: 0, width: 0, height: 0 } }, at(600, { id: undefined })], { root: { left: 10, top: 0, width: 800, height: 600 }, reach: 140 });
    expect(r.map(x => [x.id, x.kind, x.rect.x, x.rect.y, x.z])).toEqual([['page', 'screen', 0, 0, 0], ['a', 'window', 90, 300, 1], ['s2', 'window', 90, 600, 3]]);
  });
});
