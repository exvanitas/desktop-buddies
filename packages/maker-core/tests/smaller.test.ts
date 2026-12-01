/* Make smaller's logic (smaller.ts), with a stand-in page: pictures decode to RGBA tagged with where
   they came from, the encoder is a real AVIF header of the right size (the walk's own builder), and
   playing back gives one preview per picture. What's decided: which poses, which pictures in which
   order, what's kept and why, and that nothing changes until it's all done. */
import assert from 'node:assert';
import { avifHeader, imageHeader, read, write, type Buddy, type Frame, type Pose } from '@buddies/buddy-file';
import { test } from 'vitest';
import { avif } from '../../buddy-file/tests/avif-make';
import { actl, chunk, fctl, fdat, png as pngBytes } from '../../validate-buddy/tests/make';
import { applySmaller, makeSmaller, smallerPlan, type Pixels, type SmallerDeps } from '../src';
import { REF, buddy, started } from './harness';

const box = { x0: 0, y0: 0, x1: 1, y1: 1 };
const url = (type: string, b: Uint8Array) => `data:${type};base64,${Buffer.from(b).toString('base64')}`;
/* a real PNG header of this size, padded to about `bytes`, and told apart by `tag` */
const pic = (tag: string, w = 64, h = 48, bytes = 2000) => url('image/png', pngBytes(w, h, { extra: [chunk('tEXt', new TextEncoder().encode(`t\0${tag}${'.'.repeat(bytes)}`))] }));
const AVIF = (n: number, w = 64, h = 48) => url('image/avif', avif({ width: w, height: h, frames: n }));
const own = (src: string): Frame => ({ src, bb: box });
const at = (i: number): Frame => ({ src: '', bb: box, at: i });

/* The stand-in page. `encoded` holds what each encode was given; `fail` names a width the encoder refuses;
   an AVIF it made reads back as the very pictures it was given, unless `off` says how far to move them;
   `during` runs once an encode has begun, as an edit made meanwhile. */
function page(o: { fail?: number; slow?: boolean; off?: number; during?: () => void } = {}) {
  const encoded: { tags: string[]; width: number; height: number }[] = [], made = new Map<Uint8Array, Uint8Array[]>();
  let running = 0, most = 0;
  const tagOf = (src: string) => { const t = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64').toString('latin1'); return /tEXtt\0([^.]*)/.exec(t)?.[1] ?? '?'; };
  const deps: SmallerDeps = {
    avifPixels: async bytes => {
      const h = avifHeader(bytes), mine = made.get(bytes);
      return Array.from({ length: h.frames }, (_, i): Pixels => ({ width: h.width, height: h.height, data: mine ? mine[i]!.map(v => Math.min(255, v + (o.off ?? 0))) : new Uint8Array(h.width * h.height * 4).fill(200 + i) }));
    },
    pixels: async src => { const t = tagOf(src), { width, height } = imageHeader(Buffer.from(src.slice(src.indexOf(',') + 1), 'base64')), d = new Uint8Array(width * height * 4); d[0] = t.charCodeAt(0); return { width, height, data: d }; },
    async encode(pictures, width, height, e) {
      running++; most = Math.max(most, running);
      try {
        o.during?.();
        for (let i = 0; i < pictures.length; i++) { await new Promise(r => setTimeout(r, o.slow ? 20 : 0)); if (e.signal.aborted) throw new Error('cancelled'); e.onPicture(i + 1); }
        if (width === o.fail) throw new Error(`can't encode ${width} wide`);
        encoded.push({ tags: pictures.map(p => p[0]! >= 200 ? `avif${p[0]! - 200}` : String.fromCharCode(p[0]!)), width, height });
        const out = avif({ width, height, frames: pictures.length });
        made.set(out, pictures.map(p => p.slice()));
        return out;
      } finally { running--; }
    },
    playBack: async bytes => Array.from({ length: avifHeader(bytes).frames }, (_, i) => `data:image/webp;base64,shown${i}`)
  };
  return { deps, encoded, get most() { return most; } };
}
/* her, with a real main image: her whole file is checked before anything is put in */
const her = (poses: Buddy['poses'], more: Partial<Buddy> & { id?: string } = {}) => buddy({ base: own(pic('base', 64, 48, 10)), ...more, poses });
const run = (b: Pick<Buddy, 'poses'>, deps: SmallerDeps, signal = new AbortController().signal, concurrency?: number) => makeSmaller(b, deps, { signal, ...concurrency ? { concurrency } : {} });

test('which poses: frames of their own or mixed, two or more pictures of one size; never an AVIF already whole', () => {
  const poses: Buddy['poses'] = {
    walk: { frames: [own(pic('a')), own(pic('b')), own(pic('a'))] },
    sit: { frames: [own(pic('s'))] },
    run: { frames: [own(pic('a')), own(pic('b', 32, 32))] },
    wave: { frames: [own(url('image/png', pngBytes(64, 48, { extra: [actl(2), fctl(0, 64, 48)], post: [fctl(1, 64, 48), fdat(2)] }))), own(pic('w'))] },
    dance: { frames: [at(0), at(1)], anim: { src: AVIF(2), n: 2 } },
    cry: { frames: [at(1), own(pic('c')), at(1)], anim: { src: AVIF(3), n: 3 } },
    stand: { frames: [] }
  };
  const { jobs, skipped } = smallerPlan({ poses });
  assert.deepStrictEqual(jobs.map(j => j.key), ['walk', 'cry']);
  assert.deepStrictEqual(skipped, [
    { key: 'sit', why: 'it has one picture' },
    { key: 'run', why: 'its pictures are different sizes' },
    { key: 'wave', why: 'a picture of it is animated' }
  ]);
  /* distinct pictures once, in the order first used; each frame's slot points at its picture */
  assert.deepStrictEqual(jobs[0]!.slot, [0, 1, 0]);
  assert.deepStrictEqual(jobs[1]!.pictures, [{ at: 1 }, { src: poses.cry!.frames[1]!.src }]);
  assert.deepStrictEqual(jobs[1]!.slot, [0, 1, 0]);
});

test('the caps: a picture past the side cap, or too many pixels for one AVIF, is kept as it is', () => {
  const wide = { frames: [own(pic('a', 2049, 8)), own(pic('b', 2049, 8))] };
  const many: Pose = { frames: Array.from({ length: 120 }, (_, i) => own(pic(`p${i}`, 400, 200, 10))) };
  const { jobs, skipped } = smallerPlan({ poses: { walk: wide, run: many } });
  assert.strictEqual(jobs.length, 0);
  assert.deepStrictEqual(skipped.map(s => s.why), ["a picture can't be read: is 2049 x 8 px, more than 2048 a side", 'it has too many pixels for one AVIF']);
});

test('a pose that gains becomes one AVIF: each picture once, frames point at it, boxes, fps and scale kept', async () => {
  const b = her({ walk: { frames: [own(pic('a')), own(pic('b')), own(pic('a')), own(pic('c'))], fps: 7, scale: 1.5 } });
  const was = b.poses.walk!, pg = page(), r = run(b, pg.deps), made = await r.done;
  assert.strictEqual(b.poses.walk, was, 'nothing changes before apply');
  assert.deepStrictEqual(pg.encoded, [{ tags: ['a', 'b', 'c'], width: 64, height: 48 }]);
  assert.deepStrictEqual(applySmaller(b, made), { changed: ['walk'], edited: [], refused: null });
  const p = b.poses.walk!;
  assert.deepStrictEqual([p.anim!.n, p.fps, p.scale], [3, 7, 1.5]);
  assert.deepStrictEqual(p.frames.map(f => [f.at, f.src]), [[0, 'data:image/webp;base64,shown0'], [1, 'data:image/webp;base64,shown1'], [0, 'data:image/webp;base64,shown0'], [2, 'data:image/webp;base64,shown2']]);
  assert.deepStrictEqual(r.notes.map(n => [n.key, n.state, n.done, n.pictures]), [['walk', 'smaller', 3, 3]]);
  /* and the file holds it as format 3, read back whole */
  const back = read(write(b));
  assert.deepStrictEqual(back.poses.walk!.frames.map(f => f.at), [0, 1, 0, 2]);
  assert.strictEqual(back.poses.walk!.anim!.n, 3);
});

test('a mixed pose is re-packed: its AVIF\'s pictures and its own in one AVIF, unused pictures dropped', async () => {
  const b = her({ cry: { frames: [at(2), own(pic('x')), at(2), at(0)], anim: { src: AVIF(4), n: 4 } } });
  const pg = page(), made = await run(b, pg.deps).done;
  assert.deepStrictEqual(pg.encoded[0]!.tags, ['avif2', 'x', 'avif0']); /* the AVIF's picture 2, then x, then its picture 0 */
  applySmaller(b, made);
  assert.deepStrictEqual(b.poses.cry!.frames.map(f => f.at), [0, 1, 0, 2]);
  assert.strictEqual(b.poses.cry!.anim!.n, 3);
});

test('kept as it was, with a reason: an encode that fails, an AVIF no smaller, one that plays back wrong', async () => {
  const b = her({
    walk: { frames: [own(pic('a', 32, 32)), own(pic('b', 32, 32))] },
    run: { frames: [own(pic('a', 64, 48, 10)), own(pic('b', 64, 48, 10))] },
    sit: { frames: [own(pic('a')), own(pic('b'))] }
  });
  const before = JSON.stringify(b.poses), pg = page({ fail: 32 });
  /* sit plays back one picture short */
  const deps = { ...pg.deps, playBack: async (bytes: Uint8Array) => avifHeader(bytes).frames === 2 ? ['only one'] : [] };
  const r = run(b, deps), made = await r.done;
  assert.deepStrictEqual(made, []);
  assert.deepStrictEqual(applySmaller(b, made), { changed: [], edited: [], refused: null });
  assert.strictEqual(JSON.stringify(b.poses), before);
  assert.deepStrictEqual(r.notes.map(n => [n.key, n.state, n.why]), [
    ['walk', 'kept', "can't encode 32 wide"],
    ['run', 'kept', 'it would make her file no smaller'],
    ['sit', 'kept', 'it played back 1 pictures, not 2']
  ]);
});

test('Cancel: it stops, and nothing about her changes', async () => {
  const b = her({ walk: { frames: [own(pic('a')), own(pic('b')), own(pic('c'))] }, run: { frames: [own(pic('d')), own(pic('e'))] } });
  const before = JSON.stringify(b.poses), stop = new AbortController(), pg = page({ slow: true });
  const r = makeSmaller(b, pg.deps, { signal: stop.signal, changed: n => { if (n.done === 1) stop.abort(); } });
  await assert.rejects(r.done, /cancelled/);
  assert.strictEqual(JSON.stringify(b.poses), before);
});

test('at most `concurrency` poses at once', async () => {
  const poses: Buddy['poses'] = {};
  for (const k of ['walk', 'run', 'sit', 'sleep', 'jump', 'fall', 'land'] as const) poses[k] = { frames: [own(pic(k + '1')), own(pic(k + '2'))] };
  const pg = page({ slow: true });
  await run({ poses }, pg.deps, undefined, 4).done;
  assert.strictEqual(pg.most, 4);
  assert.strictEqual(pg.encoded.length, 7);
});

test('an edit while it runs wins: a frame replaced, or one added, leaves that pose as it is now', async () => {
  for (const edit of ['replaced', 'added'] as const) {
    const b = her({ walk: { frames: [own(pic('a')), own(pic('b'))] }, run: { frames: [own(pic('c')), own(pic('d'))] } });
    let once = false;
    const pg = page({ during: () => {
      if (once) return; once = true;
      if (edit === 'replaced') b.poses.walk!.frames[1] = own(pic('z'));
      else b.poses.walk!.frames.push(own(pic('e')));
    } });
    const made = await run(b, pg.deps, undefined, 1).done;
    const walk = JSON.stringify(b.poses.walk);
    assert.deepStrictEqual(applySmaller(b, made), { changed: ['run'], edited: ['walk'], refused: null }, edit);
    assert.strictEqual(JSON.stringify(b.poses.walk), walk, `${edit}: walk is as the edit left it`);
    assert.ok(b.poses.walk!.frames.every(f => f.at === undefined && f.src.startsWith('data:image/png')), edit);
    assert.ok(b.poses.run!.anim);
  }
});

test('an edit to a box after it ran wins too; a speed or scale set meanwhile is kept', async () => {
  const b = her({ walk: { frames: [own(pic('a')), own(pic('b'))], fps: 6 }, run: { frames: [own(pic('c')), own(pic('d'))] } });
  const made = await run(b, page().deps).done;
  b.poses.walk!.frames[0] = { ...b.poses.walk!.frames[0]!, bb: { ...box, y1: .9 } };
  b.poses.run!.fps = 12; b.poses.run!.scale = 2;
  assert.deepStrictEqual(applySmaller(b, made), { changed: ['run'], edited: ['walk'], refused: null });
  assert.ok(!b.poses.walk!.anim);
  assert.deepStrictEqual([b.poses.run!.fps, b.poses.run!.scale, b.poses.run!.anim!.n], [12, 2, 2]);
});

test('an AVIF whose pictures come back too different from hers, as the app shows them, is kept out', async () => {
  const b = her({ walk: { frames: [own(pic('a')), own(pic('b'))] } }), was = b.poses.walk;
  const r = run(b, page({ off: 60 }).deps), made = await r.done;
  assert.deepStrictEqual(made, []);
  assert.match(r.notes[0]!.why!, /^it would look too different \(its worst picture comes back at \d+\.\d dB, under 30\)$/);
  assert.strictEqual(b.poses.walk, was);
  /* a small change is fine */
  assert.strictEqual((await run(b, page({ off: 2 }).deps).done).length, 1);
});

test('smaller means her saved file is smaller: frames that point further in can outweigh a smaller AVIF', async () => {
  /* AVIF pictures 11..0 once each, then picture 0 107 times, and one small picture of its own: 120 frames. Re-packed
     in first-use order, picture 0 becomes 11: 107 frames each a digit longer. */
  const frames = [...Array.from({ length: 12 }, (_, i) => at(11 - i)), ...Array.from({ length: 107 }, () => at(0)), own(url('image/png', pngBytes(64, 48)))];
  const pose: Pose = { frames, anim: { src: AVIF(12), n: 12 } };
  const b = her({ cry: pose });
  /* what raw picture bytes would have said */
  const raw = (src: string) => Buffer.from(src.slice(src.indexOf(',') + 1), 'base64').length;
  const rawBefore = raw(pose.anim!.src) + raw(frames.at(-1)!.src), rawAfter = avif({ width: 64, height: 48, frames: 13 }).length;
  assert.ok(rawAfter < rawBefore, `raw bytes go down: ${rawBefore} to ${rawAfter}`);
  const r = run(b, page().deps), made = await r.done;
  assert.deepStrictEqual(made, []);
  assert.strictEqual(r.notes[0]!.why, 'it would make her file no smaller');
  assert.ok(r.notes[0]!.after! >= r.notes[0]!.before, JSON.stringify(r.notes[0]));
});

test('if her whole file wouldn\'t be readable with them (a main image past the caps), nothing is put in', async () => {
  const b = her({ walk: { frames: [own(pic('a')), own(pic('b'))] } }, { base: own(pic('wide', 3000, 8, 10)) });
  const before = write(b), made = await run(b, page().deps).done;
  assert.strictEqual(made.length, 1, 'the pose itself came out smaller');
  const r = applySmaller(b, made);
  assert.deepStrictEqual(r.changed, []);
  assert.match(r.refused!, /main image|base|2048/);
  assert.strictEqual(write(b), before);
  /* and in the Maker, nothing is saved and there's nothing to undo */
  const h = await started([her({ walk: { frames: [own(pic('a')), own(pic('b'))] } }, { base: own(pic('wide', 3000, 8, 10)) })]);
  const p = h.maker.state.pets[0]!, saves = h.saves();
  const said = h.maker.applySmaller(p, await run(p, page().deps).done);
  assert.ok(said.refused && !said.changed.length);
  assert.strictEqual(h.saves(), saves);
  assert.strictEqual(h.maker.smallerUndo(p), null);
});

test('in the Maker: applySmaller saves her once, as format 3, and nothing is saved before', async () => {
  const pet = her({ walk: { frames: [own(pic('a')), own(pic('b'))] } }, { ref: REF });
  const h = await started([pet]);
  const p = h.maker.state.pets[0]!, saves = h.saves();
  const made = await run(p, page().deps).done;
  assert.strictEqual(h.saves(), saves, 'making it saves nothing');
  assert.deepStrictEqual(h.maker.applySmaller(p, made).changed, ['walk']);
  assert.strictEqual(h.saves(), saves + 1);
  const last = (await h.store.load()).pets![0]!;
  assert.strictEqual(read(write(last)).poses.walk!.anim!.n, 2);
  assert.deepStrictEqual(h.maker.applySmaller(p, []).changed, [], 'nothing to put in');
  assert.strictEqual(h.saves(), saves + 1, 'and nothing saved for it');
});

test('Undo: every pose Make smaller changed comes back as the very objects it was, so her file is the same text', async () => {
  const mixed: Pose = { frames: [at(1), own(pic('m')), at(1)], anim: { src: AVIF(2), n: 2 } };
  const pet = her({ walk: { frames: [own(pic('a')), own(pic('b'))], fps: 8 }, run: { frames: [own(pic('c')), own(pic('d'))] }, cry: mixed, sit: { frames: [own(pic('s'))] } });
  const h = await started([pet]);
  const p = h.maker.state.pets[0]!, file = write(p), was = { ...p.poses };
  assert.strictEqual(h.maker.smallerUndo(p), null, 'nothing to undo yet');
  h.maker.applySmaller(p, await run(p, page().deps).done);
  assert.notStrictEqual(write(p), file);
  assert.deepStrictEqual(h.maker.smallerUndo(p), { poses: ['walk', 'run', 'cry'], edited: [] });
  const saves = h.saves();
  assert.deepStrictEqual(h.maker.undoSmaller(p), { ok: true });
  assert.strictEqual(h.saves(), saves + 1, 'Undo saves at once');
  for (const k of ['walk', 'run', 'cry', 'sit'] as const) assert.strictEqual(p.poses[k], was[k], k);
  assert.strictEqual(write(p), file);
  assert.strictEqual(write((await h.store.load()).pets![0]!), file, 'and the store has her as she was');
  assert.strictEqual(h.maker.smallerUndo(p), null);
  assert.deepStrictEqual(h.maker.undoSmaller(p), { ok: false, why: 'There\'s nothing to undo.' }, 'once');
});

test('Undo covers only the latest run: convert, add a frame, convert again, and Undo keeps the new frame', async () => {
  const h = await started([her({ walk: { frames: [own(pic('a')), own(pic('b'))] }, run: { frames: [own(pic('c')), own(pic('d'))] } })]);
  const p = h.maker.state.pets[0]!;
  h.maker.applySmaller(p, await run(p, page().deps).done);
  const runAvif = p.poses.run;
  /* a new picture beside walk's AVIF pictures, as the Maker adds one */
  p.poses.walk = { ...p.poses.walk!, frames: [...p.poses.walk!.frames, own(pic('new'))] };
  const added = p.poses.walk;
  h.maker.applySmaller(p, await run(p, page().deps).done);
  assert.deepStrictEqual(h.maker.smallerUndo(p), { poses: ['walk'], edited: [] }, 'the second run replaced the first\'s record');
  assert.deepStrictEqual(h.maker.undoSmaller(p), { ok: true });
  assert.strictEqual(p.poses.walk, added, 'walk as it was before the second run, new frame and all');
  assert.strictEqual(p.poses.run, runAvif, 'run, from the first run, stays as it is');
});

test('Undo isn\'t possible once a pose it would bring back has been changed since: it says which, and changes nothing', async () => {
  const h = await started([her({ walk: { frames: [own(pic('a')), own(pic('b'))] }, run: { frames: [own(pic('c')), own(pic('d'))] } })]);
  const p = h.maker.state.pets[0]!;
  h.maker.applySmaller(p, await run(p, page().deps).done);
  p.poses.walk!.frames[0] = { ...p.poses.walk!.frames[0]!, bb: { ...box, y1: .8 } };
  assert.deepStrictEqual(h.maker.smallerUndo(p)!.edited, ['walk'], 'a frame changed in place counts');
  p.poses.run!.fps = 11;
  assert.deepStrictEqual(h.maker.smallerUndo(p)!.edited, ['walk', 'run'], 'and so does its speed');
  const file = write(p), saves = h.saves();
  assert.deepStrictEqual(h.maker.undoSmaller(p), { ok: false, why: 'Undo isn\'t possible: you\'ve changed Walk and Run since.' });
  assert.strictEqual(write(p), file);
  assert.strictEqual(h.saves(), saves);
});

test('Undo isn\'t possible if her file with those poses back wouldn\'t be one this app can read', async () => {
  /* cry is an AVIF pose she keeps either way, so she stays format 3, held to its caps whole */
  const h = await started([her({ walk: { frames: [own(pic('a')), own(pic('b'))] }, cry: { frames: [at(0), at(1)], anim: { src: AVIF(2), n: 2 } } })]);
  const p = h.maker.state.pets[0]!;
  h.maker.applySmaller(p, await run(p, page().deps).done);
  p.base = own(pic('wide', 3000, 8, 10));
  const file = write(p), saves = h.saves(), said = h.maker.undoSmaller(p);
  assert.ok(!said.ok && /^Undo isn't possible: with those poses back her file wouldn't be one this app can open \(.+\)\.$/.test(said.why), JSON.stringify(said));
  assert.strictEqual(write(p), file);
  assert.strictEqual(h.saves(), saves);
});

test('a buddy gone can\'t be undone', async () => {
  const h = await started([her({ walk: { frames: [own(pic('a')), own(pic('b'))] } }, { id: 'y' })]);
  const q = h.maker.state.pets[0]!;
  h.maker.applySmaller(q, await run(q, page().deps).done);
  h.maker.remove();
  assert.strictEqual(h.maker.undoSmaller(q).ok, false);
});
