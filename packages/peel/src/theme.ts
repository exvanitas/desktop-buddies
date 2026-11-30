/* The look: a palette, and a mode: dark, light, or System, which follows the computer's own setting
   (Windows' app setting in the app) as it changes. In the app the hub keeps it in settings.json, so
   every window agrees, and a page keeps the last one it was told in its own storage only to draw its
   first frame in it. The web Maker has no hub, so its own storage is all it has. If that fails, the
   window is Classic and dark. */
/* What a page is drawn in. */
export type Theme = 'dark' | 'light';
/* What a person picks. */
export type Mode = 'system' | Theme;
/* `warm`: the second palette's slot in the code, shown as Mural: colours drawn from the banner.
   Settings and settings.json keep the slot's name, so a later palette can take it. */
export type Palette = 'classic' | 'warm';
export interface Look { palette: Palette; mode: Mode }
export const PALETTES: readonly Palette[] = ['classic', 'warm'];
export const MODES: readonly Mode[] = ['system', 'dark', 'light'];
export const CLASSIC: Look = { palette: 'classic', mode: 'dark' };
export const THEME_KEY = 'theme', PALETTE_KEY = 'palette';
/* What the page's storage does, or throws. */
export type Store = () => Pick<Storage, 'getItem' | 'setItem'>;

const isPalette = (v: unknown): v is Palette => PALETTES.includes(v as Palette);
const isMode = (v: unknown): v is Mode => MODES.includes(v as Mode);
/* A look from anywhere, settings.json included: a real one, or null. */
export function lookOf(v: unknown): Look | null {
  if (v === null || typeof v !== 'object') return null;
  const { palette, mode } = v as Record<string, unknown>;
  return isPalette(palette) && isMode(mode) ? { palette, mode } : null;
}
/* What a pick changes: the palette, the mode, or both, and nothing that makes no sense. A window sends
   only what it changed, so a Theme pick in one window and a Mode pick in another both stand. */
export function lookChange(v: unknown): Partial<Look> | null {
  if (v === null || typeof v !== 'object') return null;
  const { palette, mode } = v as Record<string, unknown>;
  if ((palette !== undefined && !isPalette(palette)) || (mode !== undefined && !isMode(mode)) || (palette === undefined && mode === undefined)) return null;
  return { ...(palette !== undefined ? { palette } : {}), ...(mode !== undefined ? { mode } : {}) };
}
export const sameLook = (a: Look, b: Look) => a.palette === b.palette && a.mode === b.mode;

/* Dark or light as a page of 1.0.0 saved it, or null if it never did, or can't say. The hub reads it
   once, to keep an old install's mode. */
export function storedTheme(store: Store): Theme | null {
  try { const t = store().getItem(THEME_KEY); return t === 'light' || t === 'dark' ? t : null; }
  catch { return null; }
}
/* Whatever a page saved as its theme, any value, or null if none ever did, or it can't say. */
export function savedTheme(store: Store): string | null {
  try { return store().getItem(THEME_KEY); }
  catch { return null; }
}
/* The look this page last saved, or null if it never saved one, or can't say. */
export function storedLook(store: Store): Look | null {
  try { return lookOf({ palette: store().getItem(PALETTE_KEY), mode: store().getItem(THEME_KEY) }); }
  catch { return null; }
}
export function readLook(store: Store): Look {
  const saved = storedLook(store);
  if (saved) return saved;
  let palette: Palette = 'classic', mode: Mode = 'dark';
  try { const s = store(); if (s.getItem(PALETTE_KEY) === 'warm') palette = 'warm'; const m = s.getItem(THEME_KEY); if (isMode(m)) mode = m; }
  catch { /* Classic and dark, then */ }
  return { palette, mode };
}
export function saveLook(store: Store, look: Look) {
  try { store().setItem(PALETTE_KEY, look.palette); store().setItem(THEME_KEY, look.mode); }
  catch { /* it just won't be remembered */ }
}
/* The computer's own setting now; dark where a page can't ask. */
const media = () => typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
export const systemTheme = (): Theme => media()?.matches ? 'light' : 'dark';
export const themeOf = (mode: Mode): Theme => mode === 'system' ? systemTheme() : mode;
/* Shows a look on this page. On System it follows the computer's setting while it changes. */
let shown: Look | null = null, following = false;
export const showLook = (look: Look) => {
  shown = look;
  const d = document.documentElement.dataset;
  d.palette = look.palette; d.theme = themeOf(look.mode);
  const m = media();
  if (!following && m) {
    following = true;
    m.addEventListener('change', () => { if (shown?.mode === 'system') document.documentElement.dataset.theme = systemTheme(); });
  }
};

/* The words a choice shows. */
export const PALETTE_WORDS: Record<Palette, string> = { classic: 'Classic', warm: 'Mural' };
export const MODE_WORDS: Record<Mode, string> = { system: 'System', dark: 'Dark', light: 'Light' };
