/* The tray menu, enough to use the app with no Manager. All its words live here, not in the exe,
   which only adds Quit. */
import type { MenuItem, Monitor } from './shell';

export interface TrayState {
  buddies: { id: string; name: string; out: boolean }[];
  hidden: boolean; paused: boolean; autostart: boolean;
}
export const BUDDY = 'buddy:';

export function menu(s: TrayState): MenuItem[] {
  const buddies: MenuItem[] = s.buddies.map(b => ({ id: BUDDY + b.id, label: b.name, checked: b.out }));
  return [
    { id: 'manager', label: 'Open Manager' },
    { separator: true },
    { label: 'Buddies', enabled: buddies.length > 0, items: buddies.length ? buddies : [{ id: 'none', label: 'None yet', enabled: false }] },
    /* also reopens the overlays, for one stuck behind windows */
    { id: 'bring', label: 'Bring everyone here' },
    { separator: true },
    { id: 'hide', label: 'Hide all', checked: s.hidden },
    { id: 'pause', label: 'Pause', checked: s.paused },
    { separator: true },
    { id: 'library', label: 'Open library folder' },
    { id: 'autostart', label: 'Start with Windows', checked: s.autostart }
  ];
}

/* The tray icon: the mascot's head in pixel art, drawn at 16, 20, 24 and 32 px (NOTICE says whose
   it is). 48 and 64 are 24 and 32 doubled, pixel for pixel. The exe hands Windows one picture, and
   Windows stretches it to 16 px times the main monitor's scale. So she's given at that size where
   she's drawn at it, or else the smallest bigger one, so Windows only ever shrinks her: 100% gets 16,
   125% 20, 150% 24, 175% and 200% 32, 250% and 300% 48, and 400% 64. */
export const ICON_SIZES = [16, 20, 24, 32, 48, 64] as const;
export const iconFile = (px: number) => `tray-${px}.png`;
/* The main monitor's scale, or the first's if none says main. 1 when there's none, or nonsense. */
export function mainScale(monitors: readonly Pick<Monitor, 'primary' | 'scale'>[]): number {
  const scale = (monitors.find(m => m.primary) ?? monitors[0])?.scale;
  return scale !== undefined && Number.isFinite(scale) && scale > 0 ? scale : 1;
}
export function iconFor(monitors: readonly Pick<Monitor, 'primary' | 'scale'>[]): string {
  const want = Math.round(16 * mainScale(monitors));
  return iconFile(ICON_SIZES.find(n => n >= want) ?? ICON_SIZES[ICON_SIZES.length - 1]!);
}
