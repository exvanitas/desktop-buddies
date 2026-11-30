/* The colour tokens each look really ships, read from the sheets, and WCAG's contrast sums. Shared by
   the contrast tests here and in maker-view. */
import fs from 'node:fs';
import type { Palette, Theme } from '../src/theme';

const peel = fs.readFileSync(new URL('../peel.css', import.meta.url), 'utf8');
const view = fs.readFileSync(new URL('../../view/src/view.css', import.meta.url), 'utf8');

export type Tokens = Record<string, string>;
export const LOOKS: { palette: Palette; mode: Theme; selector: string }[] = [
  { palette: 'classic', mode: 'dark', selector: ':root' },
  { palette: 'classic', mode: 'light', selector: ':root[data-theme="light"]' },
  { palette: 'warm', mode: 'dark', selector: ':root[data-palette="warm"]' },
  { palette: 'warm', mode: 'light', selector: ':root[data-palette="warm"][data-theme="light"]' }
];

/* The declarations of the one block with exactly this selector. */
export function block(css: string, selector: string): Tokens {
  const at = css.indexOf(`\n${selector} {`);
  if (at < 0) throw new Error(`no ${selector} block`);
  const open = css.indexOf('{', at), body = css.slice(open + 1, css.indexOf('}', open));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m => [m[1]!, m[2]!.trim()]));
}
export const tokensOf = (selector: string) => block(peel, selector);
/* The desktop's: Classic's on :root, and every other palette's own on top. One with none is a
   mistake, not Classic's colours. */
export const overlayOf = (palette: Palette, css = view): Tokens => {
  const base = block(`\n${css}`, ':root');
  return palette === 'classic' ? base : { ...base, ...block(`\n${css}`, `:root[data-palette="${palette}"]`) };
};

/* #rgb, #rrggbb, rgb() and rgba(), as CSS reads them */
export const rgb = (c: string): [number, number, number, number] => {
  if (/^#[0-9a-f]{3}$/i.test(c)) c = '#' + [...c.slice(1)].map(d => d + d).join('');
  if (/^#[0-9a-f]{6}$/i.test(c)) { const n = parseInt(c.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255, 1]; }
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) throw new Error(`not a colour: ${c}`);
  const [r, g, b, a = 1] = m[1]!.split(',').map(Number) as [number, number, number, number?];
  return [r, g, b, a];
};
/* A see-through colour as it lands on a solid one. */
export function over(top: string, base: string) {
  const [r, g, b, a] = rgb(top), under = rgb(base);
  return '#' + [r, g, b].map((v, i) => Math.round(v * a + under[i]! * (1 - a)).toString(16).padStart(2, '0')).join('');
}
const lum = (c: string) => {
  const part = (v: number) => { const x = v / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; };
  const [r, g, b] = rgb(c);
  return .2126 * part(r) + .7152 * part(g) + .0722 * part(b);
};
export const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (x + .05) / (y + .05); };

/* Every pair the tokens make that AA asks about: text 4.5, a control or the focus ring 3 against
   what's next to it. The desktop's name tag is measured over the drawn wallpaper, a white window and a dark one. */
export const WALLPAPER = '#5d7fa6', WINDOW = '#ffffff', DARK_WINDOW = '#202020';
export function pairs(t: Tokens, o: Tokens, mode: Theme): [string, string, string, number][] {
  const p: [string, string, string, number][] = [
    ['text on the window back', t.cream!, t.back!, 4.5],
    ['text on the sheet', t.cream!, t.sheet!, 4.5],
    ['text on a popover or button', t.cream!, t['sheet-2']!, 4.5],
    ['text on a tray button', t.cream!, t.chip!, 4.5],
    ['text on a tray button, hovered', t.cream!, t['edge-2']!, 4.5],
    ['dim on the window back', t.dim!, t.back!, 4.5],
    ['dim on the sheet', t.dim!, t.sheet!, 4.5],
    ['dim on a popover', t.dim!, t['sheet-2']!, 4.5],
    ['faint on the window back', t.faint!, t.back!, 4.5],
    ['faint on the sheet', t.faint!, t.sheet!, 4.5],
    ['status when out', t['out-ink']!, t.sheet!, 4.5],
    ['warning on the sheet', t.warn!, t.sheet!, 4.5],
    ['warning on a popover (Delete)', t.warn!, t['sheet-2']!, 4.5],
    ['menu item hovered', t.cream!, t.edge!, 4.5],
    ['Delete hovered', t.warn!, t.edge!, 4.5],
    ['on an accent button', t.ink!, t.sun!, 4.5],
    ['on an accent button, hovered', t.ink!, t['sun-up']!, 4.5],
    ['focus ring on the window back', t.ring!, t.back!, 3],
    ['focus ring on the sheet', t.ring!, t.sheet!, 3],
    ['focus ring on a popover', t.ring!, t['sheet-2']!, 3],
    ['menu item focus ring on its tint', t.ring!, t.edge!, 3],
    ['the Maker\'s chosen frame outline on the tray', t.ring!, t['sheet-2']!, 3],
    ['switch off: knob on track', t.knob!, t.track!, 3],
    ['switch on: knob on accent', t.ink!, t.sun!, 3],
    ['cut line dots on the pad', t.dot!, t.pad!, 3],
    ['cut line dots on the sheet', t.dot!, t.sheet!, 3],
    ['Maker paper: text', t['paper-ink']!, t.paper!, 4.5],
    ['Maker paper: dim', t['paper-dim']!, t.paper!, 4.5],
    ['Maker dark backing: text', t['bk-dark-ink']!, t['bk-dark']!, 4.5],
    ['Maker dark backing: dim', t['bk-dark-dim']!, t['bk-dark']!, 4.5],
    ['a toast', t.back!, t.cream!, 4.5],
    ['desktop: bubble text', o.ink!, '#ffffff', 4.5],
    ['desktop: From badge', o['from-ink']!, o.from!, 4.5],
    ['desktop: name tag on the wallpaper', '#ffffff', over(o.tag!, WALLPAPER), 4.5],
    ['desktop: name tag on a white window', '#ffffff', over(o.tag!, WINDOW), 4.5],
    ['desktop: name tag on a dark window', '#ffffff', over(o.tag!, DARK_WINDOW), 4.5]
  ];
  if (mode === 'dark') p.push(['white sticker edge on the sheet', t.die!, t.sheet!, 3]);
  else p.push(['hairline round the white edge', t.kiss!, t.die!, 3], ['hairline on the sheet', t.kiss!, t.sheet!, 3]);
  return p;
}
