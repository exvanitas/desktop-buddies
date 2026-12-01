/* The one decode gate (packages/view/src/gate.ts), with a store in memory and a stand-in decode: what
   it decodes, in what order, inside which marker, and what it reports. */
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { test } from 'vitest';
import { Refused, avifHash, createGate, type GateStore } from '@buddies/view/gate';

function store(failed: string[] = [], passed: string[] = [], o: { markFails?: boolean } = {}) {
  const log: string[] = [];
  let marker: string | null = null;
  const s: GateStore = {
    sets: async () => ({ failed: new Set(failed), passed: new Set(passed) }),
    mark: async h => { if (o.markFails) throw new Error('read-only'); marker = h; log.push(`mark ${h}`); },
    unmark: async () => { marker = null; log.push('unmark'); },
    pass: h => { passed.push(h); log.push(`pass ${h}`); }
  };
  return { s, log, get marker() { return marker; } };
}
const bytes = (t: string) => new TextEncoder().encode(t);
const hashOf = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 32) + '.avif';

test('the hash is of the bytes read, as the library names them', async () => {
  assert.strictEqual(await avifHash(bytes('abc')), hashOf('abc'));
});

test('bytes not passed yet: a marker, the decode, the marker gone, then the pass; played or not, the marker goes', async () => {
  const m = store();
  const gate = createGate(m.s, { decode: (async () => { m.log.push(`decode with ${m.marker}`); return []; }) as never });
  await gate.decode(bytes('a'));
  assert.deepStrictEqual(m.log, [`mark ${hashOf('a')}`, `decode with ${hashOf('a')}`, 'unmark', `pass ${hashOf('a')}`]);
  const f = store(), failing = createGate(f.s, { decode: (async () => { throw new Error('broken'); }) as never });
  await assert.rejects(failing.decode(bytes('b')), /broken/);
  assert.deepStrictEqual(f.log, [`mark ${hashOf('b')}`, 'unmark'], 'no pass');
});

test('bytes turned off are never decoded; passed bytes decode with no marker', async () => {
  let decoded = 0;
  const off = store([hashOf('a')]), gate = createGate(off.s, { decode: (async () => { decoded++; return []; }) as never });
  await assert.rejects(gate.decode(bytes('a')), (e: unknown) => e instanceof Refused && /turned off/.test(String(e)));
  assert.strictEqual(decoded, 0);
  const ok = store([], [hashOf('p')]), g2 = createGate(ok.s, { decode: (async () => { decoded++; return []; }) as never });
  await g2.decode(bytes('p'));
  assert.deepStrictEqual(ok.log, []);
  assert.strictEqual(decoded, 1);
});

test('passedOnly decodes nothing not played here before; a marker that can\'t be written means no decode', async () => {
  let decoded = 0;
  const m = store(), gate = createGate(m.s, { decode: (async () => { decoded++; return []; }) as never });
  await assert.rejects(gate.passedOnly(bytes('a')), /hasn't been played here yet/);
  const n = store([], [], { markFails: true }), g2 = createGate(n.s, { decode: (async () => { decoded++; return []; }) as never });
  await assert.rejects(g2.decode(bytes('a')), /no marker could be written/);
  assert.strictEqual(decoded, 0);
});

test('one decode at a time on the page, in the order asked, a failure not holding up the next', async () => {
  const m = store(), order: string[] = [];
  let release: (() => void) | null = null;
  const gate = createGate(m.s, { decode: (async (b: Uint8Array) => { const t = new TextDecoder().decode(b); order.push(`start ${t}`); if (t === 'a') await new Promise<void>(r => { release = r; }); if (t === 'b') throw new Error('bad'); order.push(`end ${t}`); return []; }) as never });
  const a = gate.decode(bytes('a')), b = gate.decode(bytes('b')).catch(() => 'failed'), c = gate.decode(bytes('c'));
  await new Promise(r => setTimeout(r, 10));
  assert.deepStrictEqual(order, ['start a']);
  release!();
  await Promise.all([a, b, c]);
  assert.deepStrictEqual(order, ['start a', 'end a', 'start b', 'start c', 'end c']);
});
