/* The local API, version 2: the request schema. Exact keys, exact kinds, sizes checked first, and a
   reply only ever holds the fields docs/local-api.md lists. */
import assert from 'node:assert';
import { test } from 'vitest';
import { API_POSES, LIMITS, MESSAGES, PLAY_OF, REPLY_KEYS, parse2, refused, validLabel } from '../src/api2/schema';
import { readRequest } from '../src/local-api';
import { BOOK } from '@buddies/engine';

const ok = { v: 2, id: 'abcdefgh-1', app: 'Familiar' };
const req = (o: object) => JSON.stringify({ ...ok, ...o });
const error = (raw: string) => { const p = parse2(raw); return p.ok ? 'ok' : p.error; };

test('every action, with what it must have and what it may', () => {
  const good: [object, object][] = [
    [{ do: 'hello' }, { do: 'hello' }],
    [{ do: 'list' }, { do: 'list' }],
    [{ do: 'bind', label: 'Antares' }, { do: 'bind', label: 'Antares' }],
    [{ do: 'bind', label: 'Antares', buddy: 'olive' }, { do: 'bind', label: 'Antares', buddy: 'olive' }],
    [{ do: 'unbind', buddy: 'olive' }, { do: 'unbind', buddy: 'olive' }],
    [{ do: 'pose', buddy: 'olive', pose: 'wave' }, { do: 'pose', buddy: 'olive', pose: 'wave' }],
    [{ do: 'hold', buddy: 'olive', pose: 'think' }, { do: 'hold', buddy: 'olive', pose: 'think', lease: 60 }],
    [{ do: 'hold', buddy: 'olive', pose: 'think', lease: 20 }, { do: 'hold', buddy: 'olive', pose: 'think', lease: 20 }],
    [{ do: 'release', buddy: 'olive' }, { do: 'release', buddy: 'olive' }],
    [{ do: 'say', buddy: 'olive', text: 'Done!' }, { do: 'say', buddy: 'olive', text: 'Done!' }],
    [{ do: 'say', buddy: 'olive', text: '  Setting a\ntimer… ', bubble: 'timer-1', seconds: 15 }, { do: 'say', buddy: 'olive', text: 'Setting a timer…', bubble: 'timer-1', seconds: 15 }],
    [{ do: 'clear', buddy: 'olive' }, { do: 'clear', buddy: 'olive' }],
    [{ do: 'clear', buddy: 'olive', bubble: 'timer-1' }, { do: 'clear', buddy: 'olive', bubble: 'timer-1' }]
  ];
  for (const [body, want] of good) {
    const p = parse2(req(body));
    assert.ok(p.ok, JSON.stringify(body));
    assert.deepStrictEqual(p.req, { id: ok.id, app: ok.app, ...want });
  }
});

test('every refusal of a request\'s shape, with the id kept when it can be replied to', () => {
  const cases: [string, string][] = [
    ['', 'bad-request'], ['nope', 'bad-request'], ['[]', 'bad-request'], ['null', 'bad-request'], ['"x"', 'bad-request'],
    [req({ do: 'hello', v: 1 }), 'bad-request'], [req({ do: 'hello', v: '2' }), 'bad-request'], [JSON.stringify({ v: 2, app: 'A', do: 'hello' }), 'bad-request'],
    [req({ do: 'hello', id: 'short' }), 'bad-request'], [req({ do: 'hello', id: 'UPPERCASE-1' }), 'bad-request'], [req({ do: 'hello', id: 7 }), 'bad-request'],
    [req({ do: 'hello', app: '' }), 'bad-request'], [req({ do: 'hello', app: 'a'.repeat(41) }), 'bad-request'], [req({ do: 'hello', app: 'Fam‮iliar' }), 'bad-request'],
    [req({ do: 5 }), 'bad-request'], [req({}), 'bad-request'],
    [req({ do: 'move' }), 'unknown-action'], [req({ do: 'callOut' }), 'unknown-action'], [req({ do: 'hide' }), 'unknown-action'], [req({ do: 'menu' }), 'unknown-action'],
    [req({ do: 'profile' }), 'unknown-action'], [req({ do: 'toString' }), 'unknown-action'], [req({ do: '__proto__' }), 'unknown-action'], [req({ do: 'act' }), 'unknown-action'],
    [req({ do: 'hello', extra: 1 }), 'bad-request'], [req({ do: 'list', buddy: 'olive' }), 'bad-request'],
    [req({ do: 'bind' }), 'bad-request'], [req({ do: 'bind', label: '' }), 'bad-request'], [req({ do: 'bind', label: 'x'.repeat(41) }), 'bad-request'],
    [req({ do: 'bind', label: 'two  spaces' }), 'bad-request'], [req({ do: 'bind', label: ' lead' }), 'bad-request'], [req({ do: 'bind', label: 'a​b' }), 'bad-request'],
    [req({ do: 'bind', label: 'a‮b' }), 'bad-request'], [req({ do: 'bind', label: '<b>' }), 'bad-request'], [req({ do: 'bind', label: 'a\nb' }), 'bad-request'],
    [req({ do: 'bind', label: 7 }), 'bad-request'], [req({ do: 'bind', label: 'A', buddy: '../x' }), 'bad-request'], [req({ do: 'bind', label: 'A', buddy: 3 }), 'bad-request'],
    [req({ do: 'unbind' }), 'bad-request'], [req({ do: 'unbind', buddy: 'a/b' }), 'bad-request'], [req({ do: 'unbind', buddy: 'x'.repeat(65) }), 'bad-request'],
    [req({ do: 'pose', buddy: 'olive' }), 'bad-request'], [req({ do: 'pose', buddy: 'olive', pose: 'walk' }), 'unknown-action'], [req({ do: 'pose', buddy: 'olive', pose: 'posed' }), 'unknown-action'],
    [req({ do: 'pose', buddy: 'olive', pose: 'drag' }), 'unknown-action'], [req({ do: 'pose', buddy: 'olive', pose: 'climb' }), 'unknown-action'], [req({ do: 'pose', buddy: 'olive', pose: 1 }), 'bad-request'],
    [req({ do: 'pose', buddy: 'olive', pose: 'wave', lease: 10 }), 'bad-request'],
    [req({ do: 'hold', buddy: 'olive', pose: 'think', lease: 4 }), 'bad-request'], [req({ do: 'hold', buddy: 'olive', pose: 'think', lease: 61 }), 'bad-request'],
    [req({ do: 'hold', buddy: 'olive', pose: 'think', lease: 10.5 }), 'bad-request'], [req({ do: 'hold', buddy: 'olive', pose: 'think', lease: '10' }), 'bad-request'],
    [req({ do: 'release', buddy: 'olive', pose: 'think' }), 'bad-request'],
    [req({ do: 'say', buddy: 'olive' }), 'bad-request'], [req({ do: 'say', buddy: 'olive', text: 1 }), 'bad-request'], [req({ do: 'say', buddy: 'olive', text: '' }), 'empty'],
    [req({ do: 'say', buddy: 'olive', text: 'x'.repeat(121) }), 'too-long'], [req({ do: 'say', buddy: 'olive', text: 'see example.com' }), 'link'],
    [req({ do: 'say', buddy: 'olive', text: 'hi', seconds: 1 }), 'bad-request'], [req({ do: 'say', buddy: 'olive', text: 'hi', seconds: 16 }), 'bad-request'],
    [req({ do: 'say', buddy: 'olive', text: 'hi', bubble: 'UP' }), 'bad-request'], [req({ do: 'say', buddy: 'olive', text: 'hi', bubble: 'x'.repeat(33) }), 'bad-request'],
    [req({ do: 'say', buddy: 'olive', text: 'hi', bubble: '' }), 'bad-request'], [req({ do: 'clear', buddy: 'olive', text: 'hi' }), 'bad-request'],
    ['{"v":2,"id":"abcdefgh-1","app":"Familiar","do":"hello","__proto__":{"x":1}}', 'bad-request'],
    [req({ do: 'hello', pad: 'x'.repeat(LIMITS.bytes) }), 'too-big']
  ];
  for (const [raw, want] of cases) assert.strictEqual(error(raw), want, raw.slice(0, 120));
  /* an id is kept for the reply only when it's usable */
  const p = parse2(req({ do: 'move' }));
  assert.ok(!p.ok && p.id === ok.id);
  const q = parse2(JSON.stringify({ ...ok, id: 'CON', do: 'move' }));
  assert.ok(!q.ok && q.id === undefined);
  /* too big is never read for its id */
  const big = parse2(req({ do: 'hello', pad: 'x'.repeat(LIMITS.bytes) }));
  assert.ok(!big.ok && big.id === undefined);
});

test('labels: any script, shown as text, with nothing invisible or direction-changing', () => {
  for (const l of ['Antares', 'Zoë', 'Олива', 'オリーブ', 'agent-7', 'v1.2 build', 'a_b']) assert.ok(validLabel(l), l);
  for (const l of ['', ' a', 'a ', 'a  b', 'a\tb', 'a‍b', 'a⁦b', 'a﻿b', 'a/b', 'a:b', '😀', 'x'.repeat(41)]) assert.ok(!validLabel(l), JSON.stringify(l));
  /* marks that show nothing, a mark on nothing, a pile of them, and letters that are invisible */
  for (const l of ['a\u034fb', 'Ante\u034f', '\u0301a', 'a\u0301\u0301\u0301\u0301\u0301', 'a\u3164b', 'a\u115fb', 'a\ufe0fb', 'a\u180bb']) assert.ok(!validLabel(l), JSON.stringify(l));
  for (const l of ['Zoe\u0308', 'Ti\u1ebfng', 'हिंदी']) assert.ok(validLabel(l.normalize('NFC')), l);
  assert.ok(!validLabel('Zoe\u0308'), 'only as NFC');
});

test('a bind\'s label is kept as NFC, so two that look the same are one', () => {
  const a = parse2(req({ do: 'bind', label: 'Zoe\u0308' })), b = parse2(req({ do: 'bind', label: 'Zo\u00eb' }));
  assert.ok(a.ok && b.ok && a.req.do === 'bind' && b.req.do === 'bind');
  assert.strictEqual(a.req.label, b.req.label);
  assert.strictEqual(a.req.label, 'Zo\u00eb');
});

test('a key twice, however it\'s spelt, or anything nested, is refused: no first value slips past a check', () => {
  const head = '{"v":2,"id":"abcdefgh-1","app":"Familiar","do":"hold","buddy":"olive","pose":"think",';
  assert.strictEqual(error(head + '"lease":30}'), 'ok');
  assert.strictEqual(error(head + '"lease":"x","lease":30}'), 'bad-request');
  assert.strictEqual(error(head + '"lease":999,"le\\u0061se":30}'), 'bad-request');
  assert.strictEqual(error('{"v":2,"v":2,"id":"abcdefgh-1","app":"Familiar","do":"hello"}'), 'bad-request');
  assert.strictEqual(error('{"v":2,"id":"abcdefgh-1","app":"Familiar","do":"say","buddy":"olive","text":"a \\"lease\\": 1, \\"text\\": b"}'), 'ok', 'keys in a string are only text');
  assert.strictEqual(error(req({ do: 'say', buddy: 'olive', text: { a: 1 } })), 'bad-request');
  assert.strictEqual(error(req({ do: 'hold', buddy: 'olive', pose: 'think', lease: [30] })), 'bad-request');
});

test('the version a request is answered in, read once for both', () => {
  assert.strictEqual(readRequest(req({ do: 'hello' })).v, 2);
  assert.strictEqual(readRequest('{"v":1}').v, 1);
  for (const raw of ['', 'x', '[2]', '2', 'null', '{"v":2'.padEnd(5000, ' ')]) assert.deepStrictEqual(readRequest(raw).v, 1, raw.slice(0, 20));
});

test('poses an app may ask for are her own art\'s, and each plays a behaviour that shows it', () => {
  for (const p of API_POSES) {
    const b = BOOK.behaviours[PLAY_OF[p]];
    assert.ok(b, p);
    assert.strictEqual(b.main.pose, p === 'happy' ? 'happy' : p, `${p} plays ${PLAY_OF[p]}`);
    assert.ok(!b.main.motion, `${p}: nothing that moves her`);
    assert.deepStrictEqual(b.on, ['floor']);
  }
});

test('a refusal says what in plain words, from one list', () => {
  for (const [e, m] of Object.entries(MESSAGES)) {
    assert.ok(m.length > 5 && !/https?:|\//.test(m), e);
    assert.deepStrictEqual(Object.keys(refused('abcdefgh', e as keyof typeof MESSAGES)), ['v', 'id', 'ok', 'error', 'message']);
  }
  assert.ok(REPLY_KEYS.length > 10);
});

test('fuzz: whatever comes in, parse never throws, and only a usable id is ever kept', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const values = [null, true, 0, -1, 1.5, 2, 60, '', 'x', 'olive', 'wave', 'think', '../x', 'a'.repeat(200), [], {}, { a: 1 }, '‮', 'hello'];
  const keys = ['v', 'id', 'app', 'do', 'buddy', 'pose', 'lease', 'label', 'text', 'bubble', 'seconds', 'extra', '__proto__', 'constructor'];
  for (let i = 0; i < 3000; i++) {
    const o: Record<string, unknown> = { v: 2, id: 'abcdefgh-1', app: 'Familiar' };
    for (let k = 0; k < 1 + rnd() * 5; k++) o[keys[rnd() * keys.length | 0]!] = values[rnd() * values.length | 0];
    const p = parse2(JSON.stringify(o));
    if (!p.ok && p.id !== undefined) assert.ok(/^[a-z0-9_-]{8,64}$/.test(p.id));
    if (p.ok) assert.ok(['hello', 'list', 'bind', 'unbind', 'pose', 'hold', 'release', 'say', 'clear'].includes(p.req.do));
  }
});
