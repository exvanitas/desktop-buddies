/* The window's own bar. The exe draws no frame here, so this drags the window. */
import { button, h } from '@buddies/peel/dom';
import { DRAG, windowControls } from '@buddies/peel/window';
import { ICON_SIZES, iconFile } from '../tray';

export interface BarIO { find: HTMLElement; importIt(anchor: HTMLElement): void; newBuddy(): void; minimize(): void; close(): void }

/* The mark before the name: the tray's pixel art, MARK_PX wide in the page. Pixel art stays sharp only
   when each of its pixels lands on a whole number of the screen's, so it's the drawing that goes into
   MARK_PX times the screen's scale a whole number of times, the bigger drawings first: the 32 at
   100%, the 20 doubled at 125%, the 24 doubled at 150%, the 32 doubled at 200%. Where none does, as at
   175%, it's the smallest one bigger, smoothly shrunk. */
export const MARK_PX = 32;
const WHOLE = [32, 24, 20, 16] as const;
export function markFor(scale: number): { file: string; exact: boolean } {
  const want = MARK_PX * (Number.isFinite(scale) && scale > 0 ? scale : 1);
  for (const n of WHOLE) {
    const k = want / n;
    if (k >= 1 && Math.abs(k - Math.round(k)) < 0.01) return { file: iconFile(n), exact: true };
  }
  return { file: iconFile(ICON_SIZES.find(n => n >= want) ?? ICON_SIZES[ICON_SIZES.length - 1]!), exact: false };
}

export function createTitlebar(io: BarIO, scale: number) {
  /* alt is empty: the name is right beside it. */
  const mark = h('img', { ...DRAG, class: 'mark', alt: '', width: MARK_PX, height: MARK_PX, draggable: 'false' });
  const title = h('h1', { ...DRAG, class: 'title' }, mark, 'Desktop Buddies');
  const importIt: HTMLButtonElement = button('Import', () => io.importIt(importIt), { class: 'btn' });
  const make = button('New buddy', io.newBuddy, { class: 'btn go' });
  const el = h('header', { ...DRAG, class: 'bar' }, title, io.find, h('span', { ...DRAG, class: 'grow' }), importIt, make,
    windowControls(io));
  /* Again whenever the screen's scale changes: another monitor, or another Windows setting. */
  function rescale(s: number) {
    const { file, exact } = markFor(s);
    if (mark.getAttribute('src') !== file) mark.setAttribute('src', file);
    mark.classList.toggle('exact', exact);
  }
  rescale(scale);
  return {
    el, importIt, rescale,
    update(o: { ready: boolean; maker: boolean; finding: boolean; importing: boolean }) {
      title.hidden = o.finding;
      importIt.disabled = !o.ready || o.importing;
      importIt.textContent = o.importing ? 'Importing' : 'Import';
      make.hidden = !o.maker;
      make.disabled = !o.ready;
    }
  };
}
