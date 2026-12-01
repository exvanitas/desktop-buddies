/* The AVIF header walk: what our own tooling writes passes, each cap holds at its edge (the value at
   the cap passes beside the one past it), and everything else is refused with a reason. */
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { AVIF_CAPS, AvifProblem, avifHeader, isAvif } from '../src/index';
import { avif, box, type AvifSpec } from './avif-make';

const RAMP = new Uint8Array(readFileSync(new URL('../../test-support/fixtures/ramp.avif', import.meta.url)));
const ok = (s: AvifSpec) => avifHeader(avif(s));
function refused(b: Uint8Array, code: string, words?: RegExp) {
  assert.throws(() => avifHeader(b), (e: unknown) => {
    assert.ok(e instanceof AvifProblem, String(e));
    assert.strictEqual(e.code, code, e.message);
    if (words) assert.match(e.message, words);
    return true;
  });
}
const no = (s: AvifSpec, code: string, words?: RegExp) => refused(avif(s), code, words);

test('our test animation, made by Pillow with libavif, reads as 8 pictures of 64 x 48 with alpha', () => {
  assert.deepStrictEqual(avifHeader(RAMP), { width: 64, height: 48, frames: 8, alpha: true });
});

test('the builder makes what passes: with and without alpha, with and without the still in front', () => {
  assert.deepStrictEqual(ok({ width: 30, height: 20, frames: 3, alpha: true }), { width: 30, height: 20, frames: 3, alpha: true });
  assert.deepStrictEqual(ok({ width: 30, height: 20, frames: 3 }), { width: 30, height: 20, frames: 3, alpha: false });
  assert.deepStrictEqual(ok({ width: 30, height: 20, frames: 1, meta: false }), { width: 30, height: 20, frames: 1, alpha: false });
});

test('isAvif looks for the avis brand only', () => {
  assert.ok(isAvif(RAMP));
  assert.ok(!isAvif(avif({ width: 8, height: 8, frames: 2, brand: 'avif' })));
  assert.ok(!isAvif(new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70])));
  no({ width: 8, height: 8, frames: 2, brand: 'avif' }, 'not-avif');
  refused(new Uint8Array(0), 'not-avif');
});

test('sides: 2048 passes, 2049 is too wide, whichever part says so', () => {
  ok({ width: 2048, height: 1, frames: 2 }); ok({ width: 1, height: 2048, frames: 2 });
  no({ width: 2049, height: 1, frames: 1 }, 'too-wide');
  no({ width: 1, height: 2049, frames: 1 }, 'too-wide');
  no({ width: 8, height: 8, frames: 1, meta: true, still: [2049, 8] }, 'too-wide');
});

test('pictures: 120 pass, 121 are too many', () => {
  ok({ width: 4, height: 4, frames: AVIF_CAPS.frames, alpha: true });
  no({ width: 4, height: 4, frames: AVIF_CAPS.frames + 1 }, 'too-many-frames');
});

test('decoded pixels per pose: at the cap passes, one picture more is over', () => {
  /* 2048 x 2048 x 2 is the cap exactly */
  ok({ width: 2048, height: 2048, frames: 2 });
  no({ width: 2048, height: 2048, frames: 3 }, 'image-pixels');
  ok({ width: 2048, height: 1024, frames: 4 });
  no({ width: 2048, height: 1024, frames: 5 }, 'image-pixels');
});

test('the size a decoder allocates from, the AV1 sequence header, must agree with the boxes', () => {
  no({ width: 64, height: 64, frames: 2, seq: [60000, 60000] }, 'malformed', /pictures are 60000 x 60000/);
  no({ width: 64, height: 64, frames: 2, seq: [65, 64] }, 'malformed');
  no({ width: 64, height: 64, frames: 2, entry: [64, 63] }, 'malformed');
  no({ width: 64, height: 64, frames: 2, alpha: true, alphaSize: [32, 32] }, 'malformed');
  no({ width: 64, height: 64, frames: 2, still: [64, 32] }, 'malformed');
  no({ width: 64, height: 64, frames: 2, noSequenceHeader: true }, 'malformed', /no AV1 sequence header/);
});

test('8 bits a channel only', () => {
  no({ width: 8, height: 8, frames: 2, bits: 10 }, 'avif-profile');
});

test('an alpha track must match its colour track', () => {
  no({ width: 8, height: 8, frames: 3, alpha: true, alphaFrames: 2 }, 'malformed');
  no({ width: 8, height: 8, frames: 3, alpha: true, alphaInColour: true }, 'malformed');
});

test('media data must be in the file: a reference to anywhere else is refused', () => {
  no({ width: 8, height: 8, frames: 2, externalData: true }, 'avif-profile', /outside the file/);
});

test('boxes this app does not take are refused, at the top and inside', () => {
  no({ width: 8, height: 8, frames: 2, extraTop: box('free', [1, 2, 3]) }, 'avif-profile');
  no({ width: 8, height: 8, frames: 2, extraTop: box('uuid', new Array(16).fill(0)) }, 'avif-profile');
  no({ width: 8, height: 8, frames: 2, extraStbl: box('sgpd', [0, 0, 0, 0]) }, 'avif-profile');
});

test('counts and lengths have to add up', () => {
  no({ width: 8, height: 8, frames: 3, stszCount: 2 }, 'malformed');
  no({ width: 8, height: 8, frames: 3, after: [0, 0, 0, 9, 0x6d, 0x64, 0x61, 0x74, 1] }, 'malformed');
  refused(avif({ width: 8, height: 8, frames: 2, after: [1, 2, 3] }), 'truncated');
  const b = avif({ width: 8, height: 8, frames: 2 });
  refused(b.subarray(0, b.length - 1), 'truncated');
});

/* where the top-level box `type` starts */
function topBox(b: Uint8Array, type: string) {
  for (let at = 0; at < b.length;) {
    const size = (b[at]! << 24 | b[at + 1]! << 16 | b[at + 2]! << 8 | b[at + 3]!) >>> 0;
    if (String.fromCharCode(...b.subarray(at + 4, at + 8)) === type) return at;
    at += size;
  }
  throw new Error('no ' + type);
}

test('a box that runs to the end of the file is refused', () => {
  const b = avif({ width: 8, height: 8, frames: 2 }), c = b.slice(), at = topBox(b, 'mdat');
  c.set([0, 0, 0, 0], at);
  refused(c, 'avif-profile', /runs to the end/);
});

test('the decoder config must say what the pictures say: its fixed fields, and a sequence header inside it', () => {
  ok({ width: 32, height: 32, frames: 2, configSeq: [32, 32] });
  no({ width: 32, height: 32, frames: 2, configSeq: [4096, 4096] }, 'malformed', /decoder config/);
  no({ width: 32, height: 32, frames: 2, configSeq: [33, 32] }, 'malformed', /decoder config/);
  /* profile 1 in the config, 0 in the pictures */
  no({ width: 32, height: 32, frames: 2, config: [0x81, 0x28, 0x0c, 0] }, 'malformed', /decoder config/);
  /* 4:4:4 in the config, 4:2:0 in the pictures */
  no({ width: 32, height: 32, frames: 2, config: [0x81, 0x08, 0x00, 0] }, 'malformed', /decoder config/);
  /* grey in the config, colour in the pictures */
  no({ width: 32, height: 32, frames: 2, config: [0x81, 0x08, 0x1c, 0] }, 'malformed', /decoder config/);
});

test('the track header is read at its version\'s offsets, and has its version\'s length', () => {
  assert.deepStrictEqual(ok({ width: 40, height: 30, frames: 2, tkhdVersion: 1 }), { width: 40, height: 30, frames: 2, alpha: false });
  /* padded: the last 8 bytes would say 0 x 0, the real fields 40 x 30 */
  no({ width: 40, height: 30, frames: 2, tkhdPad: 8 }, 'malformed', /track header of the wrong length/);
  no({ width: 40, height: 30, frames: 2, tkhdVersion: 1, tkhdPad: 4 }, 'malformed', /track header of the wrong length/);
});

test('each picture is exactly one shown frame of one layer, the first a key frame', () => {
  /* show_existing_frame: a frame shown again */
  no({ width: 8, height: 8, frames: 2, frameByte: i => i ? 0x80 : 0x10 }, 'avif-profile', /shows an earlier frame again/);
  /* show_frame 0: a hidden frame, decoded and never counted */
  no({ width: 8, height: 8, frames: 2, frameByte: i => i ? 0x20 : 0x10 }, 'avif-profile', /hidden frame/);
  no({ width: 8, height: 8, frames: 2, twoFrames: true }, 'malformed', /2 AV1 frames/);
  no({ width: 8, height: 8, frames: 2, extension: true }, 'avif-profile', /more than one layer/);
  /* inter in the first picture */
  no({ width: 8, height: 8, frames: 2, frameByte: () => 0x30 }, 'malformed', /key frame/);
  /* metadata, tile lists, padding: not what our encoder writes */
  for (const kind of [5, 8, 15]) no({ width: 8, height: 8, frames: 2, extraObu: [kind << 3 | 2, 1, 0] }, 'avif-profile', new RegExp(`kind ${kind}`));
  /* tiles with no frame header to belong to */
  no({ width: 8, height: 8, frames: 2, extraObu: [4 << 3 | 2, 1, 0] }, 'malformed', /tiles with no frame header/);
  /* our own: every picture key or inter, shown */
  ok({ width: 8, height: 8, frames: 3, frameByte: i => i === 1 ? 0x10 : i ? 0x30 : 0x10 });
});

test('the alpha belongs to the colour track by its number, and every table is whole', () => {
  ok({ width: 8, height: 8, frames: 2, alpha: true, auxl: 1 });
  no({ width: 8, height: 8, frames: 2, alpha: true, auxl: 7 }, 'malformed', /doesn't belong to its colour track/);
  no({ width: 8, height: 8, frames: 2, sttsCut: true }, 'malformed', /time table/);
  no({ width: 8, height: 8, frames: 2, edtsJunk: true }, 'avif-profile', /free in the edits/);
  no({ width: 8, height: 8, frames: 2, secondIloc: true }, 'malformed', /two iloc/);
});

test('the still\'s tables are walked whole: its properties, its references, and its own decoder config', () => {
  ok({ width: 8, height: 8, frames: 2, iref: { type: 'auxl', from: 1, to: 1 } });
  no({ width: 8, height: 8, frames: 2, ipmaCut: true }, 'truncated');
  no({ width: 8, height: 8, frames: 2, iref: { type: 'auxl', from: 1, to: 9 } }, 'malformed', /item 9, which isn't there/);
  no({ width: 8, height: 8, frames: 2, iref: { type: 'dimg', from: 1, to: 1 } }, 'avif-profile', /dimg/);
  /* the still's own config says 4:4:4 while its picture is 4:2:0: matching a track's doesn't save it */
  no({ width: 8, height: 8, frames: 2, stillConfig: [0x81, 0x08, 0x00, 0] }, 'malformed', /decoder config for item 1/);
});

test('every still has its bytes, its own sequence header agreeing with av1C\'s, and a pixel layout like its config', () => {
  /* an item listed with no location: a picture with no bytes */
  no({ width: 8, height: 8, frames: 2, noIloc: true }, 'malformed', /item 1 with no location/);
  /* its sequence header only in av1C: a still carries its own, as a sync sample does */
  no({ width: 8, height: 8, frames: 2, stillSeqInConfig: true }, 'malformed', /0 AV1 sequence headers in item 1/);
  /* a copy in av1C that says another size than the still's own */
  ok({ width: 8, height: 8, frames: 2, stillConfigSeq: [8, 8] });
  no({ width: 8, height: 8, frames: 2, stillConfigSeq: [16, 16] }, 'malformed', /decoder config for item 1/);
  /* pixi: three 8-bit channels for a colour still */
  ok({ width: 8, height: 8, frames: 2, pixi: [8, 8, 8] });
  no({ width: 8, height: 8, frames: 2, pixi: [8] }, 'malformed', /1 channels for item 1/);
  no({ width: 8, height: 8, frames: 2, pixi: [10, 10, 10] }, 'malformed', /pixel layout for item 1/);
});

test('level, tier and chroma sample position must agree too', () => {
  /* level 9 in the config, 8 in the pictures */
  no({ width: 8, height: 8, frames: 2, config: [0x81, 0x09, 0x0c, 0] }, 'malformed', /decoder config/);
  /* high tier in the config */
  no({ width: 8, height: 8, frames: 2, config: [0x81, 0x08, 0x8c, 0] }, 'malformed', /decoder config/);
  /* chroma sample position 1 in the config, 0 in the pictures */
  no({ width: 8, height: 8, frames: 2, config: [0x81, 0x08, 0x0d, 0] }, 'malformed', /decoder config/);
});

test('every refusal is an AvifProblem, never anything else, on cut and flipped bytes', () => {
  const b = avif({ width: 16, height: 16, frames: 3, alpha: true });
  for (const src of [b, RAMP]) {
    for (let cut = 0; cut < src.length; cut += 7) {
      try { avifHeader(src.subarray(0, cut)); } catch (e) { assert.ok(e instanceof AvifProblem, `cut at ${cut}: ${e}`); }
    }
    for (let i = 0; i < src.length; i++) {
      for (const x of [0x00, 0xff, 0x80]) {
        const c = src.slice(); c[i] = x;
        try { avifHeader(c); } catch (e) { assert.ok(e instanceof AvifProblem, `byte ${i} = ${x}: ${e}`); }
      }
    }
  }
});
