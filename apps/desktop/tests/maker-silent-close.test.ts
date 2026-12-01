// @vitest-environment happy-dom
/* The smoke's maker.silent, here, with the real view: a Maker page whose wire goes nowhere, so the hub
   never answers it. Its open fails while the state is still loading, and the view, told so, asks who's
   selected: that must not make the store's read fail, or the Maker takes its store for unread, saves
   nothing, and closes at once with the edit lost instead of asking. Asked to close with an unsaved
   edit, it has to ask within CLOSE_ASK_MS. */
import assert from 'node:assert';
import { test } from 'vitest';
import { CLOSE_ASK_MS } from '../src/maker-page';
import { write } from '@buddies/buddy-file';
import { createDisk, frame, hubOn, makerOn, small } from './maker-harness';

const deaf = () => ({ post() {}, listen() { return () => {}; }, close() {} }) as never;

test('a page the hub never hears asks within CLOSE_ASK_MS when closed with an edit', async () => {
  const exe = createDisk(), r = await hubOn(exe, write(small('cseed', 'Seed')));
  const page = await makerOn(r, 'cseed', { wireOf: deaf, dom: true });
  /* its open goes unanswered: the store gives up on it, and the Maker starts empty */
  await page.pass(30000);
  await page.settled();
  page.maker.addPet({ name: 'Unheard', base: frame('u'), poses: {} }, true);
  await page.pass(100);
  page.close();
  await page.pass(CLOSE_ASK_MS);
  const labels = [...document.querySelectorAll('dialog.closing button')].map(b => b.textContent);
  assert.ok(labels.includes('Keep editing'), `${labels.join()} | toasts: ${page.toasts.join(' / ')} | phase ${page.closer.phase}`);
});
