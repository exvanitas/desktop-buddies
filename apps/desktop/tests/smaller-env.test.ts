/* What the page itself does for Make smaller (smaller-env.ts): the one request, and the playback budget.
   The request goes to the pinned URL only, follows no redirect, carries no cookies or referrer, and stops
   reading as soon as a file passes its pinned size. Playback holds half the overlay's decode budget, so a
   pose the Maker keeps is one the desktop plays. */
import assert from 'node:assert';
import { afterEach, test } from 'vitest';
import { DECODE_MS } from '@buddies/view/anim';
import { encoderIO, smallerDeps } from '../src/smaller-env';
import type { Shell } from '../src/shell';
import type { Pool } from '../src/encoder';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

test('the request: no redirects followed, no cookies, no referrer, nothing cached', async () => {
  let init: RequestInit | undefined;
  globalThis.fetch = (async (_: string, i: RequestInit) => { init = i; return new Response(new Uint8Array([1, 2, 3])); }) as typeof fetch;
  const r = await encoderIO({} as Shell).fetch('https://cdn.jsdelivr.net/gh/exvanitas/avif-sequence@v0.1.0/avif-sequence.js', new AbortController().signal);
  assert.deepStrictEqual(await r.bytes(() => {}, 3), new Uint8Array([1, 2, 3]));
  assert.strictEqual(init!.redirect, 'error');
  assert.strictEqual(init!.credentials, 'omit');
  assert.strictEqual(init!.referrerPolicy, 'no-referrer');
  assert.strictEqual(init!.cache, 'no-store');
});

test('a response past the pinned size is cut off where it passes, not read to its end', async () => {
  let pulled = 0, cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(c) { pulled++; c.enqueue(new Uint8Array(100)); if (pulled === 1000) c.close(); },
    cancel() { cancelled = true; }
  }, { highWaterMark: 0 });
  globalThis.fetch = (async () => new Response(body)) as typeof fetch;
  const r = await encoderIO({} as Shell).fetch('https://cdn.jsdelivr.net/gh/exvanitas/avif-sequence@v0.1.0/avif-sequence.wasm', new AbortController().signal);
  await assert.rejects(r.bytes(() => {}, 250), /more than the 250 bytes expected/);
  assert.ok(pulled <= 4, `read ${pulled} chunks`);
  assert.ok(cancelled, 'the rest is never asked for');
});

test('playback is held to half the overlay\'s decode budget', async () => {
  const asked: (number | undefined)[] = [];
  const decode = (async (_: Uint8Array, ms?: number) => { asked.push(ms); return []; }) as unknown as Parameters<typeof smallerDeps>[1];
  await smallerDeps({} as Pool, decode).playBack(new Uint8Array(), new AbortController().signal);
  assert.deepStrictEqual(asked, [DECODE_MS / 2]);
});
