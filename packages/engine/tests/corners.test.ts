/* Round a window's outer corner near a screen's edge, where the usual swing has no room: she steps
   past the corner and tips over it. Measured on her turned box as drawn, over the turn, against how
   she's drawn the tick before it and once it's over (her climbing tips her into a wall a little
   anyway) and against the same corner with room all round. */
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { test, vi } from 'vitest';
import { corners, depthInto, label, layouts, oneRuns, run, sampled, scene, type Corner, type Run } from './corners';
import { mulberry32 } from './support';

/* every tick, whether she was drawn going round a corner, and stepping past it, and how far off the
   screen her ends reached as it was drawn: where she was drawn as it started, and where she is;
   the move that drew her, and how long it was to take from its first tick */
const seen = vi.hoisted(() => ({ corner: false, tip: false, ends: null as number | null, ease: null as object | null, due: 0 }));
vi.mock('../src/ease', async real => {
  const ease = await real<typeof import('../src/ease')>();
  /* how far a turned box reaches off the monitors, any point of it, as corners.ts measures her */
  const { offAll, boxAt } = await import('./off');
  const off = (m: { x: number; y: number }, rot: number, z: { w: number; h: number }, room: { x: number; y: number; w: number; h: number }[]) => offAll(boxAt(m, rot, z), room);
  const due = new WeakMap<object, number>();
  return { ...ease, eased: (...a: Parameters<typeof ease.eased>) => {
    const e = a[0], room = e.room ?? [];
    if (e.corner && room.length) seen.ends = Math.max(off(e.c, e.rot, e.size0 || a[4], room), off(a[2], a[3], a[4], room));
    const r = ease.eased(...a);
    if (r && e.corner) { if (!due.has(e)) due.set(e, ease.left(e, a[1])); seen.corner = true; seen.ease = e; seen.due = due.get(e)!; if (e.tip) seen.tip = true; }
    return r;
  } };
});
const { eased, left, parts, partFor } = await import('../src/ease');
const { asOne, boxAt, keptShown, offAll, shows, SHOWS } = await import('./off');
type Easing = import('../src/ease').Easing;
type Size = import('../src/ease').Size;

const key = (c: Corner) => `${c.way} ${c.side} ${c.size} ${c.shape} ${c.art}`;
const roomy = (c: Corner) => c.gap >= 5 * c.size && c.above >= 5 * c.size && c.below >= 5 * c.size;
let runs: Run[] | null = null;
/* every corner once, for all the tests below */
function all() {
  if (!runs) runs = corners({ both: true }).map(c => run(c, { easing: seen }));
  return runs;
}
const twins = () => new Map(all().filter(r => roomy(r.corner)).map(r => [key(r.corner), r]));
/* the window tucked into a screen's corner, with less room either way than her art needs to tip:
   g sin(a) + t cos(a) >= h + w sin(a) cos(a) at every turn a fails for art as wide as she is tall */
const boxedIn = (c: Corner) => c.gap < 5 * c.size && (c.above < 5 * c.size || c.below < 5 * c.size) && c.shape === 'square' && Math.min(c.gap, c.above, c.below) / c.size < 1.1;

test('round a window\'s corner near a screen\'s edge, she always goes round, and the turn is over before she\'s measured after it', () => {
  assert.deepStrictEqual(all().filter(r => !r.went || r.done < 0).map(r => label(r.corner)), []);
}, 120000);

test('near a screen\'s edge, she steps past the corner and tips over it: never into the window deeper than at either end or than with room', () => {
  const twin = twins(), seen: string[] = [];
  for (const r of all()) {
    if (roomy(r.corner) || boxedIn(r.corner)) continue;
    const bound = Math.max(r.ends.win, twin.get(key(r.corner))!.deepest), over = Math.max(...r.wins) - bound;
    /* A 25th of her size: 20.5 px for a 512 px buddy. Measured up to 0.033 of her size: drawn in
       from the screen's edge as the swing is, she goes a little into the window's corner. The swing
       she had went up to 0.15 of her size. */
    if (over > r.corner.size / 25) seen.push(`${label(r.corner)}: ${over.toFixed(1)} px deeper`);
  }
  assert.deepStrictEqual(seen, []);
}, 120000);

test('near a screen\'s edge, she\'s never drawn further off the screen than at either end', () => {
  const seen = all().filter(r => r.offs.some(d => d > r.ends.off + .5)).map(r => `${label(r.corner)}: ${Math.max(...r.offs).toFixed(1)} px off, ${r.ends.off.toFixed(1)} at the ends`);
  assert.deepStrictEqual(seen, []);
}, 120000);

/* The most she moves and turns in a tick round any corner with room, at her size: the bar for no
   snap. Her middle, the edge of her box that moves most, and her turn. */
function bar(size: number) {
  const room = all().filter(r => r.corner.size === size && roomy(r.corner));
  return { mid: Math.max(...room.map(r => r.mid)), move: Math.max(...room.map(r => r.move)), turn: Math.max(...room.map(r => r.turn)) };
}

/* Stepping past, she moves and turns no more in a tick than round any corner with room at her size.
   Measured at most 0.74 of that bar for her middle and 0.92 for her turn. */
test('stepping past and tipping over, she moves and turns in a tick no more than round any corner with room at her size', () => {
  const out: string[] = [];
  const tips = all().filter(r => r.tip);
  /* at a twentieth more than her size of room on one side, her turned art always steps past */
  assert.ok(tips.length >= 183, `${tips.length} stepped past`);
  /* on one monitor, keeping the way to all of them changes nothing: the same corners step past */
  assert.strictEqual(tips.length, 247);
  for (const r of tips) {
    const most = bar(r.corner.size);
    if (r.turn > most.turn) out.push(`${label(r.corner)}: turned ${r.turn.toFixed(2)} degrees in a tick, ${most.turn.toFixed(2)} with room`);
    if (r.mid > most.mid || r.move > most.move) out.push(`${label(r.corner)}: moved ${r.move.toFixed(1)} px, her middle ${r.mid.toFixed(1)}, in a tick, against ${most.move.toFixed(1)} and ${most.mid.toFixed(1)} with room`);
  }
  assert.deepStrictEqual(out, []);
}, 120000);

test('boxed into a screen\'s corner with no room to tip, she still goes round on the screen without a jump', () => {
  const out: string[] = [];
  for (const r of all().filter(r => boxedIn(r.corner))) {
    if (r.tip) out.push(`${label(r.corner)}: stepped past`);
    if (r.mid > Math.max(45, r.corner.size / 9)) out.push(`${label(r.corner)}: her middle moved ${r.mid.toFixed(1)} px in a tick`);
    /* On the screen beats clear of the window: drawn over its corner a moment, as she always was
       there. Measured up to 0.19 of her size past her ends. */
    if (Math.max(...r.wins) > r.corner.size / 5 + r.ends.win) out.push(`${label(r.corner)}: ${Math.max(...r.wins).toFixed(1)} px into the window`);
  }
  assert.deepStrictEqual(out, []);
}, 120000);

/* Rooms beside, above and below the window from just under her size to just over it: her ends
   reach a little off the screen, or just touch its edge, and her animation sways them past it. */
/* The swing's own envelope, which the corner tip had to keep. Before it (eb20dfc), round tight
   corners, the swing moved her up to 1.27 times and turned her up to 1.08 times the most round any
   corner with room at her size, relative to her window, and drew her at most 0.25 px further off
   the screen than her ends reached that same tick, her window still or moving: half a pixel. */
const ENVELOPE = { step: 1.3, turn: 1.1, past: .5 };
/* Codex and Carbon found snaps with ends that reach the screen's edge and windows that move: a
   window carried her toward the edge, or her animation swayed her far end past it, and the way,
   worked out again each tick against the screen, jumped. Planned once in the window's frame, she
   keeps the swing's envelope. Over the full sweep (13,824 runs) she's at most 0.25 px further off
   the screen than her ends that tick, as on eb20dfc, and never further than the same run there. */
test('round snug corners and under moving windows, stepping past keeps the swing\'s envelope: no snap, and no further off the screen', () => {
  const out: string[] = [], runs = oneRuns().map(({ c, move }) => ({ r: run(c, { easing: seen, move }), moving: !!move }));
  /* Against what 7c2e3c7 drew on the same runs (one-7c2e3c7.json): a run that doesn't step past
     draws the same frames, to the bit; one that does draws the same up to the tick before the turn
     and after it, and on the way her middle is at most 2.6 px from where it was. Stepping past now
     goes by time, and ends a tick sooner or later than it did; over every one-monitor run of the
     sweep (14,080, 3,052 stepping past) the most is 2.50 px, 3.83 at a corner of her box. */
  assert.strictEqual(runs.length, ONE.length);
  const hash = (fs: Run['frames']) => createHash('sha1').update(JSON.stringify(fs.map(f => [f.pts, f.rot]))).digest('hex').slice(0, 8);
  runs.forEach(({ r, moving }, i) => {
    const was = ONE[i]!, name = `${label(r.corner)}${moving ? ', her window moving' : ''}`;
    if (typeof was === 'string') { if (r.tip || hash(r.frames) !== was) out.push(`${name}: drawn otherwise than 7c2e3c7`); return; }
    const [[a, z], [before, after], d] = was;
    if (!r.tip || hash(r.frames.slice(0, a)) !== before || hash(r.frames.slice(z, z + 30)) !== after) return out.push(`${name}: drawn otherwise than 7c2e3c7 before or after the turn`);
    if (!d) return;
    /* where she was, how fast she went and how that changed, a tick at a time */
    let x = 0, y = 0, vx = 0, vy = 0, most = 0;
    for (let f = a, j = 0; f < z; f++, j += 2) {
      if (j < 4) { vx = d[j]!; vy = d[j + 1]!; } else { vx += d[j]!; vy += d[j + 1]!; }
      x += vx; y += vy;
      const p = r.frames[f]!.pts, mx = p.reduce((s, q) => s + q.x, 0) / 4, my = p.reduce((s, q) => s + q.y, 0) / 4;
      most = Math.max(most, Math.hypot(mx - x / 10, my - y / 10));
    }
    if (most > 2.6) out.push(`${name}: drawn ${most.toFixed(2)} px from where 7c2e3c7 drew her`);
  });
  /* the placements the moving sample took below 512 px */
  const placed = new Set(runs.filter(x => x.moving && x.r.corner.size < 512).map(x => x.r.corner.gap < 5 * x.r.corner.size ? (x.r.corner.above < 5 * x.r.corner.size || x.r.corner.below < 5 * x.r.corner.size ? 'both' : 'beside') : 'above or below'));
  assert.deepStrictEqual([...placed].sort(), ['above or below', 'beside', 'both']);
  let tips = 0;
  const twin = twins();
  for (const { r, moving } of runs) {
    const name = `${label(r.corner)}${moving ? ', her window moving' : ''}`;
    if (!r.went || r.done < 0) { out.push(`${name}: didn't go round`); continue; }
    if (r.past > ENVELOPE.past) out.push(`${name}: ${r.past.toFixed(1)} px further off the screen than her ends`);
    if (!r.tip) continue;
    tips++;
    const b = bar(r.corner.size);
    if (r.rel.mid > ENVELOPE.step * b.mid || r.rel.move > ENVELOPE.step * b.move) out.push(`${name}: moved ${r.rel.move.toFixed(1)} px, her middle ${r.rel.mid.toFixed(1)}, in a tick, against ${b.move.toFixed(1)} and ${b.mid.toFixed(1)} with room`);
    if (r.turn > ENVELOPE.turn * b.turn) out.push(`${name}: turned ${r.turn.toFixed(2)} degrees in a tick, against ${b.turn.toFixed(2)} with room`);
    /* Into the window no deeper than her ends, or the same corner with room, by more than a 25th of
       her size with her window still, as the corner tests allow, or a sixth with it moving. On the
       screen comes first: as a window carries the way toward the screen's edge, within() draws her
       in from it, toward the window, and what her far end does on its own comes in on top. Measured
       moving, 40 of 575 runs stepping past go deeper than a 25th, up to 0.150 of her size, and 22
       go more than 1 px deeper than the same run on eb20dfc; its swing went over a 25th in 488 of
       them, up to 0.212. */
    const deeper = Math.max(...r.wins) - Math.max(r.ends.win, twin.get(key(r.corner))!.deepest);
    if (!boxedIn(r.corner) && deeper > r.corner.size / (moving ? 6 : 25)) out.push(`${name}: ${deeper.toFixed(1)} px deeper into the window`);
  }
  assert.ok(tips >= 700, `${tips} stepped past`);
  /* on one monitor, as before keeping the way to all of them */
  assert.strictEqual(tips, 1091);
  assert.deepStrictEqual(out, []);
}, 300000);

/* More than one monitor, as people set them up (layouts in corners.ts): one screen split at the
   corner, in two or in three; a second one past the tight edge that steps at the corner or further
   from it, at the same scale or at 150%; a smaller one there; two apart with a gap between; or four
   round a small hole. A move round a corner keeps to one part of the monitors, the biggest
   rectangle on them that holds both her ends, chosen as it starts (ease.ts, parts). Off the
   monitors is measured exactly at any point of her turned box (shown.ts, the engine's own), and
   each overlay draws her at its own scale. Measured over every tight corner at every size with
   every layout, still and with the window moving across, back and drifting (28,672 runs), against
   7c2e3c7 on the same runs:
   - no jumps: she moves at most 1.29 and turns at most 1.08 times the most round any corner with
     room at her size, where 7c2e3c7 jumped in 2,747 runs (up to 29 times), 2,402 of them drawn
     at once where she was going. The one exception: a 64 px buddy whose window is dragged 6 px a
     tick past a step till she's wholly off the monitors is kept shown on the nearest, and moves
     up to 1.39 times as the nearest changes (4 runs; 7c2e3c7 drew her on none for 29 to 35 ticks);
   - every tick, some overlay's own drawing shows at least 8 CSS px of her on its monitor, still
     and moving, whatever moves her (look.ts, keptShown), where the monitors aren't one screen:
     7c2e3c7 showed less on every overlay in 479 of those runs;
   - still, never further off the monitors than her ends, 0.44 px at most, but over a gap or a hole
     between them, at most half its width;
   - where 7c2e3c7 drew her the whole way, still, no deeper into the window than it did by more
     than 1.6 px. Moving, a window carried toward a step takes her ends off the monitors, and the
     way is looked at again as it does: kept on the monitors, she goes deeper into the window than
     7c2e3c7 in 836 of 18,226 runs, up to 49.7 px and a tenth of her size, and less far off them.
   Stepping past now goes by time, so where a window drags her ends off the monitors as she
   finishes, a tick sooner or later puts her off them further than 7c2e3c7 did in 57 runs, up to
   21.3 px. The runs below are a draw of those, with what 7c2e3c7 drew on each recorded. */
const MULTI = { past: { 64: .56, 120: .34, 240: .28, 512: .13 } as Record<number, number>, into: 1 / 8 };
/* The first-frame scale snap on the runs below, as 7c2e3c7 draws them: on the tick the overlay
   under her middle changes scale, her middle moves more than the bar in 1 run, 3.01 times it. */
const SCALED = { runs: 1, most: 3.02 };
/* what 7c2e3c7 drew on each of the runs below, in order: how far past her ends off the monitors,
   how deep into the window, how deep her ends were, and whether it drew the turn at all */
const TODAY = (await import('./multi-7c2e3c7.json')).default as [number, number, number, number][];
/* what 7c2e3c7 drew on the one-monitor stepping-past test's runs, in order: a run that doesn't step
   past, a hash of its frames; one that does, the ticks of its turn and hashes of its frames before
   and after them, and on every third, her middle each tick of it in tenths of a pixel: where it is
   at the first tick, how far it goes at the second, and from then on how much more or less far
   than the tick before */
const ONE = (await import('./one-7c2e3c7.json')).default as (string | [[number, number], [string, string], number[]?])[];
test('on more than one monitor, she never jumps going round a corner, some of her is always on one, and she\'s no further off them or into the window than 7c2e3c7 drew her', () => {
  const out: string[] = [], twin = twins(), runs = sampled();
  assert.strictEqual(runs.length, TODAY.length);
  let moved = 0, still = 0, scaled = 0, scaledMost = 0;
  runs.forEach(({ c, name, layout, move }, i) => {
    const r = run(c, { easing: seen, monitors: layout.monitors, move }), [past, win, endsWin, drawn] = TODAY[i]!, moving = !!move;
    if (!r.went || r.done < 0) return out.push(`${name}: didn't go round`);
    /* a NaN would pass every comparison below */
    if (!r.frames.every(f => Number.isFinite(f.rot) && f.pts.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)))) return out.push(`${name}: drawn at a position or turn that isn't a number`);
    /* drawn going round, a tick for every tick of the turn's time */
    if (!r.eased) return out.push(`${name}: not drawn going round`);
    if (r.cut) out.push(`${name}: ${r.eased} ticks drawn of the turn's ${r.want}`);
    /* every tick, some overlay's own drawing shows enough of her on its own monitor, but where the
       monitors are one screen (split side by side), drawn as on one monitor, as the test above has */
    const { screen: sr, win: wr } = scene(c);
    if (r.unseen && !asOne(layout.monitors(sr, wr).map(m => ({ rect: m, scale: m.scale ?? 1 })))) out.push(`${name}: ${r.unseen} ticks shown on no overlay`);
    /* the tick the overlay measuring her changes scale, on its own */
    if (r.scale.mid > ENVELOPE.step * bar(c.size).mid) { scaled++; scaledMost = Math.max(scaledMost, r.scale.mid / bar(c.size).mid); }
    /* Over a gap between monitors she goes over it, up to half its width off them. Moving, a window
       carried into a step takes her ends off the monitors and her with them: no further than a
       share of her size, or than 7c2e3c7 drew her by more than 22 px: stepping past now goes by
       time, and ends a tick sooner or later than it did, which over the full sweep puts her off
       the monitors further than 7c2e3c7 in 57 dragged runs, up to 21.3 px. */
    const over = (layout.gap ?? 0) / 2;
    const bound = Math.max(moving ? Math.max(MULTI.past[c.size]! * c.size, past + 22) : ENVELOPE.past, over);
    if (r.past > bound + 1e-6) out.push(`${name}: ${r.past.toFixed(1)} px further off the monitors than her ends`);
    /* Moving over a gap or a hole, where 7c2e3c7 mostly drew her at once where she was going: no
       further off than it by more than 53 px (52 measured over the full sweep, 3,072 runs) */
    if (moving && layout.gap && r.past - past > 53) out.push(`${name}: ${(r.past - past).toFixed(1)} px further off the monitors than 7c2e3c7 drew her`);
    const b = bar(c.size);
    if (r.rel.mid > ENVELOPE.step * b.mid || r.rel.move > ENVELOPE.step * b.move || r.turn > ENVELOPE.turn * b.turn) out.push(`${name}: moved ${r.rel.move.toFixed(1)} px, her middle ${r.rel.mid.toFixed(1)}, turned ${r.turn.toFixed(2)} degrees in a tick, against ${b.move.toFixed(1)}, ${b.mid.toFixed(1)} and ${b.turn.toFixed(2)} with room`);
    const deepest = twin.get(key(c))!.deepest, deeper = Math.max(...r.wins) - Math.max(r.ends.win, deepest);
    if (drawn) {
      /* where 7c2e3c7 drew her the whole way: no deeper into the window than it, give or take 2 px
         still; moving, an eighth of her size, where a window carrying her ends toward a step keeps
         her on the monitors and so into the window (on them beats clear of the window) */
      const was = win - Math.max(endsWin, deepest), more = deeper - Math.max(0, was);
      if (more > (moving ? c.size / 8 : 2)) out.push(`${name}: ${more.toFixed(1)} px deeper into the window than 7c2e3c7 drew her`);
    } else if (!moving && !layout.gap && deeper > MULTI.into * c.size) out.push(`${name}: ${deeper.toFixed(1)} px deeper into the window, where 7c2e3c7 didn't draw the turn`);
    if (moving && r.carried) moved++;
    if (!moving) still++;
  });
  assert.ok(moved >= 500 && still >= 2000, `${moved} moving, ${still} still`);
  /* The first-frame scale snap (the mixed-scale known issue, older than this): on the tick the
     overlay under her middle changes scale she can move more than the bar, in no more runs and no
     further than on 7c2e3c7. */
  assert.ok(scaled <= SCALED.runs && scaledMost <= SCALED.most, `${scaled} runs over the bar on the tick the scale changes, up to ${scaledMost.toFixed(2)} times it`);
  assert.deepStrictEqual(out, []);
}, 600000);

/* the frames two runs drew, the same to the hundredth of a pixel and of a degree */
const same = (a: Run, b: Run) => a.frames.length === b.frames.length && a.frames.every((f, i) => f.pts.every((p, j) => Math.abs(p.x - b.frames[i]!.pts[j]!.x) < .01 && Math.abs(p.y - b.frames[i]!.pts[j]!.y) < .01) && Math.abs(f.rot - b.frames[i]!.rot) < .01);

/* Carbon's seam: a 120 px buddy over a window's top-right corner, 108 px from the seam between two
   monitors side by side, while the window moves 8 px a tick across it. The monitor under the
   corner's point changed as it crossed, and the edges she was drawn in from with it: she moved
   49 px in a tick, against 39 round the same corner with room. Side by side at the same height,
   the two are one screen to her, the seam no edge at all. */
test('two monitors side by side at the same height are one screen to her: a window carrying a corner across the seam draws her as on one', () => {
  const c: Corner = { way: 'top-side', side: 'right', size: 120, shape: 'square', art: 'main', gap: 428, above: 300, below: 120 };
  const move = { by: { x: 8, y: 0 }, after: 0, ticks: 40 };
  const two = run(c, { easing: seen, monitors: () => [{ x: 0, y: 0, w: 1600, h: 900 }, { x: 1600, y: 0, w: 1600, h: 900 }], move });
  const one = run(c, { easing: seen, monitors: () => [{ x: 0, y: 0, w: 3200, h: 900 }], move });
  assert.ok(two.went && two.done >= 0, 'went round');
  assert.ok(same(two, one), `drawn otherwise than on one screen: her middle ${two.rel.mid.toFixed(1)} px in a tick, against ${one.rel.mid.toFixed(1)}`);
}, 120000);

/* A seam near a window's corner was an edge to her: she was drawn in from it, over the window's
   corner (up to 0.395 of her size deeper than with room, 908 still runs over a 25th), and as a
   window carried the corner across it, the edges swapped under her and she jumped (up to 3.6
   times the most with room). Split in two or in three, the screen is still one screen to her. */
test('a screen split in two or three at a window\'s corner draws her round it as one screen does, still and with the window moving', () => {
  const out: string[] = [];
  for (const c of corners({ sizes: [120], rooms: [1.05] }).filter(c => !roomy(c))) {
    const splits = layouts(c).filter(l => l.name.startsWith('split') || l.name === 'three');
    for (const move of [undefined, { by: splits[0]!.across, after: 0, ticks: 20 }]) {
      const one = run(c, { easing: seen, move });
      for (const l of splits) if (!same(run(c, { easing: seen, monitors: l.monitors, move }), one)) out.push(`${label(c)} on ${l.name}${move ? ', her window moving' : ''}`);
    }
  }
  assert.deepStrictEqual(out, []);
}, 300000);

/* A monitor above, its edge half her size short of a window's top-right corner, which is a
   twentieth more than her size below the top. Going over the corner, her turned box reached past
   the lower monitor's top where the upper one doesn't reach, further than her ends, which lean
   onto the upper one: the swing wasn't drawn at all, and a 512 px buddy jumped 16.9 times the most
   round a corner with room. What of her ends' reach past the part she keeps to is onto another
   monitor isn't hers on the way: she swings on the monitors, a little over the window's corner. */
test('a monitor above, stepped by a window\'s corner: she swings round it on the monitors, no jump', () => {
  const c: Corner = { way: 'top-side', side: 'right', size: 512, shape: 'square', art: 'main', gap: 2560, above: 538, below: 2560 };
  const step = layouts(c).find(l => l.name === 'step -0.5')!;
  const r = run(c, { easing: seen, monitors: step.monitors }), b = bar(512), t = twins().get(key(c))!;
  assert.ok(r.went && r.done >= 0, 'went round');
  assert.ok(r.rel.mid <= ENVELOPE.step * b.mid && r.turn <= ENVELOPE.turn * b.turn, `her middle ${r.rel.mid.toFixed(1)} px, turned ${r.turn.toFixed(2)} degrees in a tick, against ${b.mid.toFixed(1)} and ${b.turn.toFixed(2)} with room`);
  assert.ok(r.past <= ENVELOPE.past, `${r.past.toFixed(1)} px further off the monitors than her ends`);
  const deeper = Math.max(...r.wins) - Math.max(r.ends.win, t.deepest);
  assert.ok(deeper <= MULTI.into * 512, `${deeper.toFixed(1)} px deeper into the window`);
}, 120000);

/* The same at 240 px, a monitor at 150% above, with her window dragged up into the step 6 px a
   tick, or down away from it: she jumped 7.6 times the most round a corner with room. */
test('a monitor at another scale above, stepped by a window\'s corner, the window dragged: no jump', () => {
  const c: Corner = { way: 'top-side', side: 'right', size: 240, shape: 'square', art: 'main', gap: 1200, above: 252, below: 1200 };
  const step = layouts(c).find(l => l.name === 'step-scale -0.5')!, b = bar(240);
  for (const dy of [-6, 6]) {
    const r = run(c, { easing: seen, monitors: step.monitors, move: { by: { x: 0, y: dy }, after: 0, ticks: 20 } });
    assert.ok(r.went && r.done >= 0, 'went round');
    assert.ok(r.rel.mid <= ENVELOPE.step * b.mid && r.turn <= ENVELOPE.turn * b.turn, `${dy}: her middle ${r.rel.mid.toFixed(1)} px, turned ${r.turn.toFixed(2)} degrees in a tick, against ${b.mid.toFixed(1)} and ${b.turn.toFixed(2)} with room`);
    assert.ok(r.past <= MULTI.past[240]! * 240, `${dy}: ${r.past.toFixed(1)} px further off the monitors than her ends`);
  }
}, 120000);

/* The trial's offset, at 240 px: two monitors side by side, the second 360 px lower, a window's
   top-right corner 234 px from the first one's edge and 46 px below the step. Her far end leans
   6 px onto the lower one. Stepping past was kept to the first monitor as far past its edge as her
   ends reach, and between two of its points the way ran through the gap past the step, where
   there's no monitor: 9.55 px past her ends (eb20dfc's swing went there too, and wasn't drawn at
   all: a 342.5 px jump). Measured along her box's edges, not only its corners, that way goes off
   the monitors, so she doesn't step past: she swings on them, as far over the window's corner as
   a fifth of her size. On the monitors beats clear of the window. */
test('a 240 px buddy by an offset between two monitors goes round on them, without a jump', () => {
  const c: Corner = { way: 'top-side', side: 'right', size: 240, shape: 'square', art: 'main', gap: 3840 - 1686, above: 406, below: 240 };
  const r = run(c, { easing: seen, monitors: () => [{ x: 0, y: 0, w: 1920, h: 1080 }, { x: 1920, y: 360, w: 1920, h: 1080 }] }), b = bar(240), t = twins().get(key(c))!;
  assert.ok(r.went && r.done >= 0, 'went round');
  assert.ok(r.rel.mid <= ENVELOPE.step * b.mid && r.rel.move <= ENVELOPE.step * b.move && r.turn <= ENVELOPE.turn * b.turn, `moved ${r.rel.move.toFixed(1)} px, her middle ${r.rel.mid.toFixed(1)}, turned ${r.turn.toFixed(2)} degrees in a tick`);
  assert.ok(r.past <= ENVELOPE.past, `${r.past.toFixed(1)} px further off the monitors than her ends`);
  const deeper = Math.max(...r.wins) - Math.max(r.ends.win, t.deepest);
  assert.ok(deeper <= 240 / 4, `${deeper.toFixed(1)} px deeper into the window`);
}, 120000);

/* The parts of the monitors a move keeps to. */
test('the parts of the monitors: one screen however it\'s split, three where two meet at a step, none across a gap or a hole bigger than asked', () => {
  const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
  const sorted = (bs: ReturnType<typeof box>[]) => [...bs].sort((a, b) => a.x - b.x || a.y - b.y || a.w - b.w || a.h - b.h);
  assert.deepStrictEqual(parts([box(0, 0, 1920, 1080)]), [box(0, 0, 1920, 1080)]);
  assert.deepStrictEqual(parts([box(0, 0, 1920, 1080), box(1920, 0, 1920, 1080)]), [box(0, 0, 3840, 1080)]);
  assert.deepStrictEqual(parts([box(0, 0, 800, 900), box(800, 0, 800, 900), box(1600, 0, 800, 900)]), [box(0, 0, 2400, 900)]);
  assert.deepStrictEqual(sorted(parts([box(0, 0, 1920, 1080), box(1920, 360, 1920, 1080)])), sorted([box(0, 0, 1920, 1080), box(1920, 360, 1920, 1080), box(0, 360, 3840, 720)]));
  /* one above the other, the lower narrower and inside the upper's width */
  assert.deepStrictEqual(sorted(parts([box(0, 0, 3440, 1440), box(720, 1440, 1920, 1080)])), sorted([box(0, 0, 3440, 1440), box(720, 0, 1920, 2520)]));
  /* a gap between them: each on its own */
  assert.deepStrictEqual(sorted(parts([box(0, 0, 1920, 1080), box(2000, 0, 1920, 1080)])), sorted([box(0, 0, 1920, 1080), box(2000, 0, 1920, 1080)]));
  /* a 16 px hole with monitors all round it: no part over it, unless it's as small as asked for */
  const hole = [box(0, 0, 1000, 2000), box(1016, 0, 1000, 2000), box(1000, 0, 16, 1000), box(1000, 1016, 16, 984)];
  assert.ok(!parts(hole).some(b => b.x < 1016 && b.x + b.w > 1000 && b.y < 1016 && b.y + b.h > 1000));
  assert.deepStrictEqual(parts(hole, 16), [box(0, 0, 2016, 2000)]);
  assert.ok(!parts(hole, 15).some(b => b.x < 1016 && b.x + b.w > 1000 && b.y < 1016 && b.y + b.h > 1000));
  /* a gap open to the outside isn't a hole, however small */
  assert.deepStrictEqual(sorted(parts([box(0, 0, 1000, 1000), box(1010, 0, 1000, 1000)], 16)), sorted([box(0, 0, 1000, 1000), box(1010, 0, 1000, 1000)]));
});

/* Carbon's offset: two monitors side by side, the second 360 px lower, a window's top-right corner
   108 px from the first one's edge at the height of the step. The way had room on the first
   monitor past her ends' reach, which there is no monitor at all: she was drawn 6.9 px off both
   with her ends on them. The swing refused that path and she jumped (170 px in a tick); now what of
   her ends' reach is onto the lower monitor isn't hers on the way, and she swings on them. */
test('a window by an offset between two monitors: she\'s never drawn off them with her ends on them', () => {
  const c: Corner = { way: 'top-side', side: 'right', size: 120, shape: 'square', art: 'main', gap: 1920 - 1812, above: 360, below: 240 };
  const r = run(c, { easing: seen, monitors: () => [{ x: 0, y: 0, w: 1920, h: 1080 }, { x: 1920, y: 360, w: 1920, h: 1080 }] });
  assert.ok(r.went && r.done >= 0, 'went round');
  assert.ok(r.furthest <= .5 && r.past <= ENVELOPE.past, `${r.furthest.toFixed(1)} px off the monitors, ${r.past.toFixed(1)} past her ends, which are ${r.ends.off.toFixed(1)} off`);
}, 120000);

/* The worst snap the sweep found with her window still: a 512 px buddy climbing down a window's
   side onto its underside, with less room than her size beside and below it. Her crawling swayed
   her far end past the screen's bottom, and the way, worked out again each tick, moved her middle
   109 px in one. */
test('a 512 px buddy round a snug corner by the screen\'s bottom steps past without a snap', () => {
  const r = run({ way: 'side-under', side: 'left', size: 512, shape: 'tall', art: 'main', gap: 486, above: 2560, below: 486 }, { easing: seen }), b = bar(512);
  assert.ok(r.went && r.done >= 0 && r.tip, 'stepped past');
  assert.ok(r.rel.mid <= ENVELOPE.step * b.mid && r.turn <= ENVELOPE.turn * b.turn, `moved her middle ${r.rel.mid.toFixed(1)} px and turned ${r.turn.toFixed(2)} degrees in a tick, against ${b.mid.toFixed(1)} and ${b.turn.toFixed(2)} with room`);
  assert.ok(r.past <= ENVELOPE.past, `${r.past.toFixed(1)} px further off the screen than her ends`);
}, 120000);

/* ---------- one corner, frame by frame ---------- */

/* An outer corner turning clockwise, from standing on a window's top onto its right side: its
   point, a buddy as wide as she is tall (120 px unless said), where she's drawn at the start and
   where she is. */
function corner(pivot: { x: number; y: number }, screen: { w: number; h: number }, px = 120) {
  const size: Size = { w: px, h: px, k: 1 };
  const k = { pivot: { ...pivot }, wind: 1, na: { x: 0, y: -1 }, nb: { x: 1, y: 0 }, inner: false };
  const c0 = { x: pivot.x - px / 2, y: pivot.y - px / 2 }, c1 = { x: pivot.x + px / 2, y: pivot.y + px / 2 };
  const e: Easing = { from: 0, n: 12, rot: 0, c: c0, d: { x: 0, y: 0 }, corner: k, on: 'w', room: [{ x: 0, y: 0, w: screen.w, h: screen.h }], size0: size };
  return { e, c1, size };
}
type Pt = { x: number; y: number };
/* Drives a turn tick by tick until it's over. `move` is how far the window goes each of the first
   `ticks` (a fixed step, or one for each tick), carrying the corner and both ends with it, as the
   look does; `on` how far she goes along the side each tick; `at` where she is on the side at each
   tick, from where she'd be standing still. */
/* Each tick is drawn as the look draws it: eased, then, where the monitors aren't one screen, kept
   shown on one of them (shown.ts, keptShown), each a 100% one here. `due`: how long the turn was to take from its first tick. */
function drive(e: Easing, c1: Pt, size: Size, o: { move?: Pt | ((t: number) => Pt); ticks?: number; on?: Pt; at?: (t: number) => Pt } = {}) {
  const out: { c: Pt; rot: number; to: Pt; from: Pt }[] = [], to = { ...c1 }, over = (e.room ?? []).map(rect => ({ rect, scale: 1 }));
  let due = 0;
  for (let now = 0; now < 600; now++) {
    const m = typeof o.move === 'function' ? o.move(now) : o.move;
    if (now && m && now <= (o.ticks ?? Infinity)) { e.corner!.pivot.x += m.x; e.corner!.pivot.y += m.y; e.c = { x: e.c.x + m.x, y: e.c.y + m.y }; to.x += m.x; to.y += m.y; }
    if (now && o.on) { to.x += o.on.x; to.y += o.on.y; }
    const d = o.at ? o.at(now) : { x: 0, y: 0 }, there = { x: to.x + d.x, y: to.y + d.y };
    const at = eased(e, now, there, 90, size);
    if (!at) return Object.assign(out, { due });
    if (!now) due = left(e, 0);
    const t = asOne(over) ? { x: 0, y: 0 } : keptShown(at.c, at.c, at.rot, size, size.k, over);
    out.push({ c: { x: at.c.x + t.x, y: at.c.y + t.y }, rot: at.rot, to: there, from: { ...e.c } });
  }
  throw new Error('the turn never ended');
}
const most = (seq: { c: { x: number; y: number }; rot: number }[]) => {
  let move = 0, turn = 0;
  for (let i = 1; i < seq.length; i++) { move = Math.max(move, Math.hypot(seq[i]!.c.x - seq[i - 1]!.c.x, seq[i]!.c.y - seq[i - 1]!.c.y)); turn = Math.max(turn, Math.abs(seq[i]!.rot - seq[i - 1]!.rot)); }
  return { move, turn };
};
/* how far her turned box, its middle at c, reaches past the screen's edges */
const offScreen = (c: { x: number; y: number }, rot: number, size: Size, w: number, h: number) => {
  const a = rot * Math.PI / 180, ex = Math.abs(Math.cos(a)) * size.w / 2 + Math.abs(Math.sin(a)) * size.h / 2, ey = Math.abs(Math.sin(a)) * size.w / 2 + Math.abs(Math.cos(a)) * size.h / 2;
  return Math.max(0, ex - c.x, c.x + ex - w, ey - c.y, c.y + ey - h);
};

test('stepping past starts where the swing starts and ends where it ends: where she was drawn, then where she is', () => {
  const { e, c1, size } = corner({ x: 1474, y: 300 }, { w: 1600, h: 900 }), c0 = { ...e.c };
  const seq = drive(e, c1, size);
  assert.ok(e.tip || seq.length, 'drawn');
  const first = seq[0]!, last = seq[seq.length - 1]!;
  assert.ok(Math.hypot(first.c.x - c0.x, first.c.y - c0.y) < 1e-6 && Math.abs(first.rot) < 1e-6, `first tick ${JSON.stringify(first)}`);
  /* the tick after the last is drawn where she is: the last is no further from it than a step */
  assert.ok(Math.hypot(last.c.x - c1.x, last.c.y - c1.y) <= 20 && Math.abs(last.rot - 90) <= 12, `last tick ${JSON.stringify(last)}`);
  /* the swing starts where she was drawn too */
  const room = corner({ x: 1474, y: 300 }, { w: 9000, h: 900 }), swing = eased(room.e, 0, room.c1, 90, room.size)!;
  assert.ok(!room.e.tip, 'with room she swings');
  assert.ok(Math.hypot(swing.c.x - c0.x, swing.c.y - c0.y) < 1e-6 && Math.abs(swing.rot) < 1e-6, `swing's first tick ${JSON.stringify(swing)}`);
});

test('stepping past, she moves and turns in a tick no more than the same corner\'s swing with room, her side moving on or not', () => {
  for (const on of [undefined, { x: 0, y: 2 }]) {
    const tight = corner({ x: 1474, y: 300 }, { w: 1600, h: 900 }), steps = most(drive(tight.e, tight.c1, tight.size, { on }));
    assert.ok(tight.e.tip !== undefined || steps.move > 0);
    const room = corner({ x: 1474, y: 300 }, { w: 9000, h: 900 }), swing = most(drive(room.e, room.c1, room.size, { on }));
    const name = on ? 'her side moving on' : 'standing';
    assert.ok(steps.move <= swing.move, `${name}: her middle moved ${steps.move.toFixed(2)} px in a tick, ${swing.move.toFixed(2)} with room`);
    assert.ok(steps.turn <= swing.turn, `${name}: turned ${steps.turn.toFixed(2)} degrees in a tick, ${swing.turn.toFixed(2)} with room`);
  }
});

test('stepping past while her window moves, into the screen\'s edge or away from it, she stays on the screen and never jumps', () => {
  for (const dy of [-1, 1]) {
    const { e, c1, size } = corner({ x: 1474, y: 130 }, { w: 1600, h: 1000 });
    const seq = drive(e, c1, size, { move: { x: 0, y: dy }, ticks: 10 }), name = dy < 0 ? 'up into the screen\'s top' : 'down, away from it';
    const off = Math.max(...seq.map(s => offScreen(s.c, s.rot, size, 1600, 1000)));
    /* both ends stay on the screen however far the window goes: 10 px up from 10 px below its top */
    assert.ok(off <= .5, `${name}: drawn ${off.toFixed(2)} px off the screen`);
    const s = most(seq), b = bar(120);
    assert.ok(s.move <= b.mid && s.turn <= b.turn, `${name}: moved ${s.move.toFixed(1)} px, turned ${s.turn.toFixed(1)} degrees in a tick, against ${b.mid.toFixed(1)} and ${b.turn.toFixed(1)} with room`);
  }
}, 120000);

/* Codex's case: a corner a twentieth more than her size from the screen's right edge, where she's
   going on the side wobbling 3 px from tick to tick, while her window stands, drifts down 1.5 px a
   tick, sways up and down by up to 2 px a tick, or drifts away from the edge 1 px a tick. (Towards
   the edge it would carry her ends off the screen, which no way round can help.) The way is planned
   once and goes with the window, and what her far end does on its own comes in as she goes, so as
   drawn she can move a little more than its own pace: the bar is no snap, steps and turns no
   bigger than round any corner with room at her size, on the screen. */
test('stepping past while her window moves and where she\'s going wobbles, at 120 and 512 px, she stays on the screen and never moves or turns more in a tick than with room', () => {
  const out: string[] = [];
  for (const px of [120, 512]) {
    const b = bar(px), pivot = { x: px === 512 ? 1083 : 1600 - 126, y: 600 };
    for (const [name, move] of [['standing', undefined], ['drifting down', { x: 0, y: 1.5 }], ['swaying', (t: number) => ({ x: 0, y: 2 * Math.sin(.15 * t) })], ['drifting away', { x: -1, y: 0 }]] as const) {
      const { e, c1, size } = corner(pivot, { w: 1600, h: 1600 }, px);
      const seq = drive(e, c1, size, { move, at: t => ({ x: 3 * Math.sin(.2 * t), y: 0 }) });
      if (!e.tip) out.push(`${px} ${name}: swung rather than stepping past`);
      const off = Math.max(...seq.map(s => offScreen(s.c, s.rot, size, 1600, 1600))), s = most(seq);
      if (off > .5) out.push(`${px} ${name}: drawn ${off.toFixed(2)} px off the screen`);
      if (s.move > b.mid || s.turn > b.turn) out.push(`${px} ${name}: moved ${s.move.toFixed(1)} px, turned ${s.turn.toFixed(2)} degrees in a tick, against ${b.mid.toFixed(1)} and ${b.turn.toFixed(2)} with room`);
    }
  }
  assert.deepStrictEqual(out, []);
}, 120000);

/* Carbon's case: a corner by the screen's right edge, turning clockwise from a window's top onto its
   side. For ten ticks the window moves 2 px a tick toward the edge (scaled with her), while where
   she's going settles 1 px in and 1 degree over a tick and she climbs on 2 px a tick, stopping with
   the window or going on. Worked out again each tick, the way had no room left, took her to a
   corner of the screen's room 229 px above the window and snapped 84 px back. */
test('Carbon\'s case: stepping past while her window moves toward the edge and where she\'s going settles, at 120 and 512 px, no detour and no snap', () => {
  const out: string[] = [];
  for (const px of [120, 512]) for (const on of [true, false]) {
    const k = px / 120, W = 1600 * k, H = 1000 * k, b = bar(px), name = `${px} px, ${on ? 'climbing on' : 'stopping'}`;
    const { e, size } = corner({ x: 1459 * k, y: 300 * k }, { w: W, h: H }, px), pivot = e.corner!.pivot;
    let was: { c: { x: number; y: number }; rot: number } | null = null, step = 0, turn = 0, off = 0, top = Infinity, ended = false, bad = 0;
    for (let now = 0; now < 600; now++) {
      const dx = now && now <= 10 ? 2 * k : 0, t = Math.min(now, 10);
      pivot.x += dx; e.c = { x: e.c.x + dx, y: e.c.y };
      const to = { x: (1529 + t) * k, y: (360 + 2 * (on ? now : t)) * k }, rot = 80 + t;
      const at = eased(e, now, to, rot, size), drawn = at ?? { c: to, rot };
      /* a NaN would pass every comparison below */
      if (![drawn.c.x, drawn.c.y, drawn.rot].every(Number.isFinite)) { bad++; break; }
      if (was) { step = Math.max(step, Math.hypot(drawn.c.x - was.c.x - dx, drawn.c.y - was.c.y)); turn = Math.max(turn, Math.abs(drawn.rot - was.rot)); }
      off = Math.max(off, offScreen(drawn.c, drawn.rot, size, W, H)); top = Math.min(top, drawn.c.y); was = drawn;
      if (!at) { ended = true; break; }
    }
    if (bad) out.push(`${name}: drawn at a position or turn that isn't a number`);
    if (!ended) out.push(`${name}: the turn never ended`);
    if (!e.tip) out.push(`${name}: swung rather than stepping past`);
    if (off > .5) out.push(`${name}: drawn ${off.toFixed(2)} px off the screen`);
    if (top < pivot.y - px) out.push(`${name}: her middle went ${(pivot.y - top).toFixed(0)} px above the window's top`);
    if (step > ENVELOPE.step * b.mid || turn > ENVELOPE.turn * b.turn) out.push(`${name}: moved ${step.toFixed(1)} px, turned ${turn.toFixed(2)} degrees in a tick, against ${b.mid.toFixed(1)} and ${b.turn.toFixed(2)} with room`);
  }
  assert.deepStrictEqual(out, []);
}, 120000);

/* The trial's F04: a 512 px buddy over a window's top-right corner, a twentieth more than her size
   below the screen's top, her far end climbing on 2 px a tick while she steps past. What her far
   end does on its own comes in as she goes, so for a while it carries her into the window: 44.7 px
   at its deepest, where the way worked out again each tick went 0.8. Her climbing is 0.85 px a tick
   times her speed (0.9 to 1.12) and her monitor's scale, so in the world it's at most about half
   that: 0.68 px a tick round this corner, 0.6 px deeper than her ends, and 13.9 px at most over
   every corner in the sweeps. Held to the bound for a moving window, a sixth of her size. */
test('her far end climbing on 2 px a tick as a 512 px buddy steps past: into the window no deeper than a sixth of her size', () => {
  const px = 512, size: Size = { w: px, h: px, k: 1 }, pivot = { x: 4000, y: 538 }, win = { x: 1952, y: 538, w: 2048, h: 2048 };
  const k = { pivot: { ...pivot }, wind: 1, na: { x: 0, y: -1 }, nb: { x: 1, y: 0 }, inner: false };
  const e: Easing = { from: 0, n: 56.8689, rot: 0, c: { x: pivot.x - px / 2, y: pivot.y - px / 2 }, d: { x: 0, y: 0 }, corner: k, on: 'w', room: [{ x: 0, y: 0, w: 7000, h: 7000 }], size0: size };
  const seq = drive(e, { x: pivot.x + px / 2, y: pivot.y + px / 2 }, size, { on: { x: 0, y: 2 } });
  assert.ok(e.tip, 'stepped past');
  const box = (c: Pt, rot: number) => { const r = rot * Math.PI / 180, u = { x: Math.sin(r) * px / 2, y: -Math.cos(r) * px / 2 }, v = { x: Math.cos(r) * px / 2, y: Math.sin(r) * px / 2 }; return [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([i, j]) => ({ x: c.x + i! * u.x + j! * v.x, y: c.y + i! * u.y + j! * v.y })); };
  const deepest = Math.max(...seq.map(s => depthInto(box(s.c, s.rot), win)));
  assert.ok(deepest <= px / 6, `${deepest.toFixed(1)} px into the window`);
});

/* The trial's F09: one monitor, a 512 px buddy over a window's top-right corner, the screen's left
   edge flush with her as the turn starts, and her animation making her box 1% wider and lower from
   that tick to the next (it does in about one turn in thirty). The check that the way stays on the
   monitors measured its first point, where she was drawn at her old size, at her new one: 2.56 px off
   the screen's edge, so she didn't step past and swung 65 px into the window. Now the first point is
   measured at the size she was drawn at, the rest at her size now, as the way is planned. Measuring
   each point at a size drawn between the two would be wrong: the way is planned at her size now, so
   a point measured at a bigger one can be refused for room the plan never claimed. */
test('her box a little different as the turn starts by a screen\'s edge: she still steps past, not into the window', () => {
  const size0: Size = { w: 512, h: 512, k: 1 }, size: Size = { w: 517.12, h: 506.88, k: 1 }, win = { x: 0, y: 538, w: 512, h: 2048 };
  const e: Easing = { from: 0, n: 57, rot: 0, c: { x: 256, y: 282 }, d: { x: 0, y: 0 }, corner: { pivot: { x: 512, y: 538 }, wind: 1, na: { x: 0, y: -1 }, nb: { x: 1, y: 0 }, inner: false }, on: 'w', room: [{ x: 0, y: 0, w: 1600, h: 3000 }], size0 };
  let deepest = 0;
  for (let now = 0; now < 400; now++) {
    const at = eased(e, now, { x: 765.44, y: 796 }, 90, size);
    if (!at) break;
    const r = at.rot * Math.PI / 180, u = { x: Math.sin(r) * size.h / 2, y: -Math.cos(r) * size.h / 2 }, v = { x: Math.cos(r) * size.w / 2, y: Math.sin(r) * size.w / 2 };
    deepest = Math.max(deepest, depthInto([[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([i, j]) => ({ x: at.c.x + i! * u.x + j! * v.x, y: at.c.y + i! * u.y + j! * v.y })), win));
  }
  assert.ok(e.tip, 'stepped past');
  assert.ok(deepest <= 1, `${deepest.toFixed(1)} px into the window`);
});

/* ---------- more than one monitor: the reviews' cases, frame by frame ---------- */

/* A turn from standing on a window's top onto its right side, round its top-right corner at
   `pivot`, from c0 to c1, with these monitors; her box `px` square, or `px0` as it starts. */
function turn(pivot: Pt, c0: Pt, c1: Pt, room: { x: number; y: number; w: number; h: number }[], px: number, px0 = px) {
  const size: Size = { w: px, h: px, k: 1 }, size0: Size = { w: px0, h: px0, k: 1 };
  const e: Easing = { from: 0, n: 12, rot: 0, c: { ...c0 }, d: { x: 0, y: 0 }, corner: { pivot: { ...pivot }, wind: 1, na: { x: 0, y: -1 }, nb: { x: 1, y: 0 }, inner: false }, on: 'w', room, size0 };
  return { e, c1: { ...c1 }, size, size0 };
}
/* every tick shows at least SHOWS px of her on one of the monitors */
const always = (seq: { c: Pt; rot: number }[], size: Size, room: { x: number; y: number; w: number; h: number }[]) => seq.map((f, i) => room.some(r => shows(boxAt(f.c, f.rot, size), r, SHOWS)) ? '' : `tick ${i}: not shown, at ${f.c.x.toFixed(1)}, ${f.c.y.toFixed(1)}`).filter(Boolean);
/* the ticks her middle moves more than `bound` in, relative to the window, and by how much */
const jumps = (seq: { c: Pt; rot: number }[], bound: number, move: (i: number) => Pt = () => ({ x: 0, y: 0 })) => seq.slice(1).map((f, i) => Math.hypot(f.c.x - seq[i]!.c.x - move(i + 1).x, f.c.y - seq[i]!.c.y - move(i + 1).y)).filter(d => d > bound);

/* A turn past a gap between two monitors, against the same turn on one monitor under all of it,
   whose biggest step in a tick, 1.3 times, is the bound. Drawn: not empty, every tick of its time,
   every tick shown on a monitor. Over a gap wider than she is she can't be shown on one and then
   the other without a jump: one, no bigger than the gap and her size. Over one narrower than she
   is, none. */
function overGap(room: { x: number; y: number; w: number; h: number }[], pivot: Pt, c0: Pt, c1: Pt, px: number, px0: number, gap: number, o: Parameters<typeof drive>[3] = {}) {
  const t = turn(pivot, c0, c1, room, px, px0), seq = drive(t.e, t.c1, t.size, o), out: string[] = [];
  const one = turn(pivot, c0, c1, [{ x: -1e4, y: -1e4, w: 2e4, h: 2e4 }], px, px0), whole = drive(one.e, one.c1, one.size, o);
  const step = (i: number) => { const m = typeof o.move === 'function' ? o.move(i) : o.move; return m && i <= (o.ticks ?? Infinity) ? m : { x: 0, y: 0 }; };
  const bound = 1.3 * Math.max(...jumps(whole, 0, step));
  if (!seq.length) return ['not drawn'];
  if (seq.length !== Math.floor(seq.due - 1e-6) + 1) out.push(`${seq.length} ticks drawn of ${seq.due.toFixed(2)}`);
  out.push(...always(seq, t.size, room));
  const big = jumps(seq, bound, step);
  if (gap > px ? big.length > 1 || big.some(d => d > gap + px) : big.length) out.push(`jumps of ${big.map(d => d.toFixed(1)).join(', ')} px against ${bound.toFixed(1)}`);
  return out;
}

test('past a gap between monitors, every tick of a turn shows her on one: two side by side, two stacked, and a gap narrower than she is', () => {
  /* Sol's: a 60 px gap between two monitors, a 20 px buddy turning from just left of it to 60 px past it */
  const side = [{ x: -2000, y: -1000, w: 2000, h: 2000 }, { x: 60, y: -1000, w: 2000, h: 2000 }];
  assert.deepStrictEqual(overGap(side, { x: 0, y: 0 }, { x: -10, y: -10 }, { x: 70, y: 12 }, 20, 20, 60), []);
  /* Astra's: her window dragged 25 px left as she turns, so where she's going is in the gap */
  assert.deepStrictEqual(overGap(side, { x: 0, y: 0 }, { x: -10, y: -10 }, { x: 70, y: 12 }, 20, 20, 60, { move: { x: -5, y: 0 }, ticks: 5 }), []);
  /* Astra's: an 80 px gap under the window's top, a 240 px pose standing on it turning into a 12 px one 118 px below the upper monitor */
  const stacked = [{ x: -3000, y: -3000, w: 6000, h: 3004 }, { x: -3000, y: 84, w: 6000, h: 3000 }];
  assert.deepStrictEqual(overGap(stacked, { x: 0, y: 0 }, { x: -120, y: -120 }, { x: 6, y: 122 }, 12, 240, 80), []);
  /* a 30 px gap, a 40 px buddy coming onto the window's side, over the gap and the next monitor */
  const narrow = [{ x: -2000, y: -1000, w: 2000, h: 2000 }, { x: 30, y: -1000, w: 2000, h: 2000 }];
  assert.deepStrictEqual(overGap(narrow, { x: 0, y: 0 }, { x: -20, y: -20 }, { x: 20, y: 20 }, 40, 40, 30), []);
});

test("monitors with no area don't stop a turn", () => {
  const none = [{ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: 0, h: 0 }];
  for (const room of [none, [...none, { x: -500, y: -500, w: 1000, h: 1000 }]]) {
    const t = turn({ x: 0, y: 0 }, { x: -50, y: -50 }, { x: 50, y: 50 }, room, 100);
    assert.ok(drive(t.e, t.c1, t.size).length > 0);
  }
});

test('stepping past, where she is along the way goes by time: one tick or two half ticks draw her at the same place', () => {
  const at = (step: number) => {
    const { e, c1, size } = corner({ x: 1474, y: 300 }, { w: 1600, h: 900 }), out: Pt[] = [];
    for (let i = 0; ; i++) {
      const now = i * step, d = eased(e, now, c1, 90, size);
      assert.ok(i === 0 || e.tip, 'stepped past');
      if (!d) return out;
      if (Number.isInteger(now)) out.push(d.c);
    }
  };
  const whole = at(1), halves = at(.5), quarters = at(.25);
  assert.ok(whole.length > 5);
  for (const other of [halves, quarters]) {
    assert.strictEqual(other.length, whole.length);
    other.forEach((p, i) => assert.ok(Math.hypot(p.x - whole[i]!.x, p.y - whole[i]!.y) < 1e-6, `tick ${i}: ${JSON.stringify(p)} against ${JSON.stringify(whole[i])}`));
  }
});

test("the part a turn is kept to holds her ends exactly: a quarter pixel short of one doesn't", () => {
  /* Astra's: a step, the turn well inside the left monitor, her start 0.25 px above the band across both */
  const room = [{ x: 0, y: 0, w: 2000, h: 2000 }, { x: 2000, y: 500, w: 2000, h: 1500 }], size: Size = { w: 100, h: 100, k: 1 };
  const b = partFor(room, [{ x: 1000, y: 549.75 }, 0, { x: 1100, y: 700 }, 90], size, size);
  assert.deepStrictEqual(b, { x: 0, y: 0, w: 2000, h: 2000 });
});

test('a window carrying both her ends onto the next monitor mid-turn takes her with it: no jump, and not left behind', () => {
  /* Astra's: a tall monitor on the left, a shorter one from the corner's point to the right; the
     window carries the corner 12 px right and 12 px down a tick for 10 ticks, from the third */
  const room = [{ x: -2000, y: -2000, w: 2000, h: 4000 }, { x: 0, y: 0, w: 2000, h: 2000 }];
  const t = turn({ x: 0, y: 0 }, { x: -60, y: -60 }, { x: 60, y: 60 }, room, 120);
  const move = (i: number) => i >= 3 && i < 13 ? { x: 12, y: 12 } : { x: 0, y: 0 };
  const seq = drive(t.e, t.c1, t.size, { move, ticks: 40 });
  let step = 0;
  for (let i = 1; i < seq.length; i++) { const m = move(i); step = Math.max(step, Math.hypot(seq[i]!.c.x - seq[i - 1]!.c.x - m.x, seq[i]!.c.y - seq[i - 1]!.c.y - m.y)); }
  assert.ok(step < 1.3 * 39.2, `moved ${step.toFixed(1)} px in a tick, relative to the window`);
  assert.deepStrictEqual(always(seq, t.size, room), []);
  const last = seq[seq.length - 1]!;
  assert.ok(Math.hypot(last.c.x - last.to.x, last.c.y - last.to.y) < 40, `drawn ${Math.hypot(last.c.x - last.to.x, last.c.y - last.to.y).toFixed(1)} px from where she is as the turn ends`);
});

test('a window moved mid-turn is looked at again: the rest of the way goes less far off the monitors than it did, without a jump', () => {
  /* Sol's: the seam at x = 0, the right monitor from y = 0, the left reaching above it; a 100 px
     buddy round a corner at (-150, 0), the window moved 100 px right in the first 5 of 13 ticks.
     7c2e3c7 drew her up to 29.0 px further off the monitors than her ends. Looked at again as the
     ends move, what of her end's reach is onto the right monitor comes off the way; only as fast
     as she can go without a jump, which in what's left of so short a turn is some of it: 23.2 px. */
  const room = [{ x: -3000, y: -2000, w: 3000, h: 4000 }, { x: 0, y: 0, w: 3000, h: 2000 }];
  const t = turn({ x: -150, y: 0 }, { x: -200, y: -50 }, { x: -100, y: 50 }, room, 100);
  const seq = drive(t.e, t.c1, t.size, { move: { x: 20, y: 0 }, ticks: 5 });
  const past = seq.map(f => offAll(boxAt(f.c, f.rot, t.size), room) - Math.max(offAll(boxAt(f.from, 0, t.size), room), offAll(boxAt(f.to, 90, t.size), room)));
  const worst = Math.max(...past);
  assert.ok(worst <= 24, `${worst.toFixed(1)} px further off the monitors than her ends`);
  let step = 0;
  for (let i = 1; i < seq.length; i++) step = Math.max(step, Math.hypot(seq[i]!.c.x - seq[i - 1]!.c.x - (i <= 5 ? 20 : 0), seq[i]!.c.y - seq[i - 1]!.c.y));
  assert.ok(step < 1.3 * 33, `moved ${step.toFixed(1)} px in a tick, relative to the window`);
});

/* Astra's: the sweep's window moved on a schedule from the first tick a turn was drawn eased, so
   where 7c2e3c7 drew her round a corner at once it never moved, and was compared still. It moves
   from the tick she's onto the side she's going round to, however she's drawn there. */
test('a dragged window moves on the same ticks whether she\'s drawn going round or put there at once', () => {
  const c: Corner = { way: 'top-side', side: 'right', size: 120, shape: 'tall', art: 'main', gap: 600, above: 600, below: 600 };
  const move = { by: { x: 2, y: 0 }, after: 3, ticks: 10 };
  const first = (r: Run) => r.frames.findIndex(f => f.dx || f.dy) - r.at;
  const eased = run(c, { easing: seen, move }), atOnce = run(c, { move });
  assert.ok(eased.went && atOnce.went);
  assert.strictEqual(eased.carried, move.ticks);
  assert.strictEqual(atOnce.carried, move.ticks);
  assert.strictEqual(first(atOnce), first(eased));
});
