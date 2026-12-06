/* The hub page: hidden, and open for the whole run. It keeps the SharedWorker alive through
   monitor changes. Its logic is in hub-core.ts. */
import { createHub } from './hub-core';
import type { FromWorld, Message } from './host';
import { cspSeen, errorSeen, rejectionSeen } from './log-safe';
import { createShell } from './shell';
import { MENU_CHANNEL, broadcastWire } from './wire';
import { savedTheme } from '@buddies/peel/theme';

(async () => {
  const shell = createShell(window.__TAURI__);
  const worker = new SharedWorker('world.js', { name: 'world' }), world = worker.port;
  const hub = createHub({
    shell, send: (m: Message) => world.postMessage(m), wire: broadcastWire(), menuWire: broadcastWire(MENU_CHANNEL),
    /* No seed.json in the app folder: this build seeds no one. */
    seed: async () => { const r = await fetch('seed.json').catch(() => null); return r?.ok ? r.text() : null; },
    after: (ms, f) => { const t = setTimeout(f, ms); return () => clearTimeout(t); },
    /* Every page of the app shares this storage, so it holds what the Manager and the Maker saved
       before the hub kept the look. */
    pageTheme: () => savedTheme(() => localStorage)
  });
  /* Every line this page logs, the world's among them, goes through the hub's one log gate. */
  addEventListener('error', e => { hub.note(`error ${errorSeen(e)}`); });
  addEventListener('unhandledrejection', e => { hub.note(`rejected ${rejectionSeen(e)}`); });
  addEventListener('securitypolicyviolation', e => { hub.note(`error csp ${cspSeen(e)}`); });
  worker.onerror = e => { hub.note(`error world ${errorSeen(e as ErrorEvent)}`); };
  world.onmessage = (e: MessageEvent<FromWorld>) => { hub.world(e.data); };
  world.start();
  await hub.start();
})();
