// @vitest-environment happy-dom
/* The Manager's bind questions: the buddy picked in each is kept only as long as the question. */
import assert from 'node:assert';
import { test } from 'vitest';
import { createApiSetting, createAsking, type ApiView } from '../src/manager/asking';

const base: ApiView = { on: true, apps: [], asking: [], bindings: [], binds: [], ready: true, buddies: [{ id: 'olive', name: 'Olive' }, { id: 'pip', name: 'Pip' }] };
const pickIn = (el: HTMLElement) => el.querySelector('select.bind-pick') as HTMLSelectElement;
const choose = (el: HTMLElement, id: string) => { const p = pickIn(el); p.value = id; p.dispatchEvent(new Event('change')); };

/* Round 2 (Sol, Astra): pick a buddy, then turn the app's asking off, back on, and again: each
   question's pick stayed for good. Rule 5: it ends with its question, however that ends. */
test('rule 5: a pick lasts as long as its question, however the question ends', () => {
  const a = createAsking({ answer() {}, bind() {} });
  document.body.append(a.el);
  for (let i = 0; i < 40; i++) {
    a.update({ ...base, binds: [{ ask: `b${i}`, app: 'Familiar', label: 'Antares' }] });
    choose(a.el, 'pip');
    /* asking turned off, the app removed, the API off, or answered elsewhere: the question just goes */
    a.update(i % 3 === 0 ? { ...base, on: false } : { ...base, binds: [] });
  }
  assert.strictEqual(a.picks, 0);
});

test('rule 5: while its question waits, a pick survives every redraw', () => {
  const a = createAsking({ answer() {}, bind() {} });
  const q = { ask: 'b1', app: 'Familiar', label: 'Antares' };
  a.update({ ...base, binds: [q] });
  choose(a.el, 'pip');
  a.update({ ...base, binds: [q], buddies: [...base.buddies, { id: 'zed', name: 'Zed' }] });
  assert.strictEqual(pickIn(a.el).value, 'pip');
  assert.strictEqual(a.picks, 1);
});

/* Round 3 (Sol, Astra): with --buddies the Manager still offered Unbind. Rule 9: nothing of the API shows. */
test('rule 9: in stress mode the API setting and its questions are hidden', () => {
  const s = createApiSetting({ setOn() {}, forget() {}, scope() {}, unbind() {}, badge() {} });
  const a = createAsking({ answer() {}, bind() {} });
  const v = { ...base, apps: [{ name: 'Familiar', allow: true }], bindings: [{ app: 'Familiar', label: 'Antares', buddy: 'olive', badge: true }], binds: [{ ask: 'b1', app: 'Familiar', label: 'Pip' }] };
  s.update(v); a.update(v);
  assert.ok(!s.el.hidden && !a.el.hidden);
  s.update({ ...v, live: false }); a.update({ ...v, live: false });
  assert.ok(s.el.hidden, 'the setting, Unbind with it');
  assert.ok(a.el.hidden, 'and the questions');
});
