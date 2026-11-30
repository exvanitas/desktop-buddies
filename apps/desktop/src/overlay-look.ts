/* An overlay's look: the one this app last saved, at once, then the hub's on the menu's channel, asked
   for once it listens and heard whenever it changes, or when the hub first knows it. The palette tints
   her From badge and name tag; the mode goes on the page too. */
import { lookOf, readLook, saveLook, showLook, type Store } from '@buddies/peel/theme';
import type { Said } from './manager-api';
import type { Wire } from './wire';

export function followLook(wire: Wire<Said>, store: Store) {
  showLook(readLook(store));
  wire.listen(m => {
    const l = m.k === 'look' ? lookOf(m.look) : null;
    if (l) { saveLook(store, l); showLook(l); }
  });
  wire.post({ k: 'look-ask' });
}
