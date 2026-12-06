/* Other apps: the questions they ask, at the top of the sheet (may this app ask at all, and which
   buddy should it drive), and the setting that lets them ask, with each app the person has answered,
   its switches and the buddies bound to it. Names and labels are only text. */
import type { BindAsk, Binding } from '../api2/bindings';
import type { ApiApp, Scope } from '../manager-api';
import { button, h } from '@buddies/peel/dom';

export interface AskingIO { answer(app: string, allow: boolean): void; bind(ask: string, buddy: string | null): void }
export interface ApiSettingIO { setOn(on: boolean): void; forget(app: string): void; scope(app: string, scope: Scope, on: boolean): void; unbind(buddy: string): void; badge(buddy: string, on: boolean): void }
/* `live`: false in stress mode, where the API is off entirely and nothing of it shows. */
export interface ApiView { on: boolean; apps: ApiApp[]; asking: string[]; bindings: Binding[]; binds: BindAsk[]; ready: boolean; buddies: { id: string; name: string }[]; live?: boolean }

export const askWords = (app: string) => `${app} wants your buddies to wave and talk`;
export const bindWords = (app: string, label: string) => `${app} asks for a buddy to drive, as ${label}`;
export const SETTING = 'Let other apps ask buddies to do things';
export const SCOPES: { scope: Scope; words: string }[] = [
  { scope: 'talk', words: 'Lines and waves' },
  { scope: 'events', words: 'Hears clicks and changes' },
  { scope: 'bind', words: 'Asks for buddies' }
];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function createAsking(io: AskingIO) {
  const el = h('div', { class: 'asking' });
  let shown = '';
  /* The buddy picked in each open question, by its id, so a redraw keeps the person's pick. A pick
     lasts as long as its question, however that ends (answered here or elsewhere, Not now, the app's
     asking or the API turned off, the app removed): every update keeps only the questions shown. */
  const picked = new Map<string, string>();
  return {
    el,
    /* For tests: how many picks are kept. */
    get picks() { return picked.size; },
    update(v: ApiView) {
      const asks = v.on && v.live !== false, now = asks ? v.asking : [], binds = asks ? v.binds : [];
      for (const k of [...picked.keys()]) if (!binds.some(a => a.ask === k)) picked.delete(k);
      el.hidden = !now.length && !binds.length;
      const key = JSON.stringify([now, binds, v.bindings, v.buddies, v.ready]);
      if (key === shown) return;
      shown = key;
      const appAsks = now.map(app => h('div', { class: 'ask', role: 'alert', 'data-app': app },
        h('p', {}, h('b', { dir: 'auto' }, askWords(app)), 'Any app can use any name, so allow only one you started.'),
        button('Allow', () => io.answer(app, true), { class: 'btn sm go' }),
        button('Not now', () => io.answer(app, false), { class: 'btn sm' })));
      el.replaceChildren(...appAsks, ...binds.map(a => bindAsk(a, v)));
    }
  };
  /* Pick or confirm a buddy for this label. One already bound says to which app, and picking her moves
     her: that app loses her and is told. */
  function bindAsk(a: BindAsk, v: ApiView) {
    const k = a.ask;
    const free = v.buddies.filter(b => !v.bindings.some(x => x.buddy === b.id));
    const first = picked.get(k) ?? (a.buddy && v.buddies.some(b => b.id === a.buddy) ? a.buddy : free[0]?.id ?? v.buddies[0]?.id ?? '');
    const pick = h('select', { class: 'bind-pick', 'aria-label': `Buddy for ${a.label}` }, ...v.buddies.map(b => {
      const owner = v.bindings.find(x => x.buddy === b.id);
      return h('option', { value: b.id }, owner ? same(owner.app, a.app) ? `${b.name}, now ${owner.label}` : `${b.name}, with ${owner.app}` : b.name);
    }));
    pick.value = first;
    pick.addEventListener('change', () => picked.set(k, pick.value));
    return h('div', { class: 'ask bind', role: 'alert', 'data-app': a.app, 'data-label': a.label },
      h('p', {}, h('b', { dir: 'auto' }, bindWords(a.app, a.label)),
        'It can play her poses and hold her in one for a minute at a time. You can take her back any time in Settings.'),
      v.buddies.length ? pick : h('small', {}, 'There are no buddies to give it.'),
      button('Bind', () => io.bind(a.ask, pick.value), { class: 'btn sm go', disabled: !v.ready || !v.buddies.length }),
      button('Not now', () => io.bind(a.ask, null), { class: 'btn sm', disabled: !v.ready }));
  }
}

/* Made once and carried from panel to panel, like Walk on windows. It shows what the hub says. */
export function createApiSetting(io: ApiSettingIO) {
  let now: ApiView = { on: false, apps: [], asking: [], bindings: [], binds: [], ready: false, buddies: [] }, shown = '';
  const master = button(h('i'), () => io.setOn(!now.on), { class: 'tg', role: 'switch', 'aria-checked': 'false', 'aria-label': SETTING });
  const list = h('div', { class: 'api-apps' }), head = h('p', { class: 'api-head' }, 'Apps that asked');
  const el = h('div', { class: 'api-setting' }, h('div', { class: 'setting' }, h('span', {}, SETTING), master),
    h('p', { class: 'api-head' }, 'They can wave and say a line. A buddy you bind to one, it can pose and hold in a pose. Nothing else.'), head, list);
  const flip = (words: string, on: boolean, f: () => void, ready: boolean) =>
    button(h('i'), f, { class: 'tg', role: 'switch', 'aria-checked': String(on), 'aria-label': words, disabled: !ready });
  return {
    el,
    update(v: ApiView) {
      now = v;
      el.hidden = v.live === false;
      master.setAttribute('aria-checked', String(v.on));
      master.disabled = !v.ready;
      const key = JSON.stringify([v.apps, v.bindings, v.buddies, v.ready]);
      head.hidden = list.hidden = !v.apps.length;
      if (key === shown) return;
      shown = key;
      const had = document.activeElement instanceof HTMLElement && list.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
      list.replaceChildren(...v.apps.map(a => {
        const row = h('div', { class: 'setting', 'data-app': a.name },
          h('span', { title: a.name }, a.name, h('small', {}, a.allow ? ' Allowed' : ' Not allowed')),
          button('Remove', () => io.forget(a.name), { class: 'btn sm', 'aria-label': `Remove ${a.name}`, disabled: !v.ready }));
        if (!a.allow) return row;
        const scopes = SCOPES.map(({ scope, words }) => h('div', { class: 'setting' }, h('span', {}, words),
          flip(`${words} for ${a.name}`, a[scope] !== false, () => io.scope(a.name, scope, a[scope] === false), v.ready)));
        const bound = v.bindings.filter(b => same(b.app, a.name)).map(b => {
          const name = v.buddies.find(x => x.id === b.buddy)?.name ?? b.buddy;
          return h('div', { class: 'setting bound', 'data-buddy': b.buddy },
            h('span', { title: `${name} as ${b.label}`, dir: 'auto' }, `${name} as ${b.label}`),
            flip(`Badge on ${name}`, b.badge, () => io.badge(b.buddy, !b.badge), v.ready),
            button('Unbind', () => io.unbind(b.buddy), { class: 'btn sm', 'aria-label': `Unbind ${name}`, disabled: !v.ready }));
        });
        return h('div', { class: 'api-app', 'data-app': a.name }, row, h('div', { class: 'api-app-more' }, ...scopes, ...bound));
      }));
      if (had) list.querySelector<HTMLElement>(`[aria-label="${CSS.escape(had)}"]`)?.focus();
    }
  };
}
