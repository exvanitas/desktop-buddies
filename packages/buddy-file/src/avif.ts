/* An animated AVIF's size and picture count, read from its bytes alone: no pixel is decoded. A pose
   can hold its pictures as one animated AVIF (format 3), so this is the gate in front of every decoder
   that will see one: the validator, every import (unpack), and a page before it decodes.

   It takes only what our own tooling writes, and refuses everything else, so a later version can still
   allow more: an ISOBMFF file branded `avis`, one AV1 colour track and at most one AV1 alpha track,
   8-bit, every sample and item inside the file, nothing after the last box. The size a decoder would
   allocate from is the AV1 sequence header inside the samples, not the boxes around them, so every
   sequence header is read, in the samples, the items and the decoder config (av1C), and all of them
   must say what the boxes say. The work a decode does is bounded too: each sample and item is exactly
   one shown AV1 frame, one layer (no OBU extension headers), with no hidden frames and no frame shown
   again, so the pictures counted are the pictures decoded. Each walk moves forward through bounded
   lengths, so it ends; sizes are checked against the caps as soon as they're known. */

export const AVIF_CAPS = {
  /* width or height */
  side: 2048,
  /* pictures in one AVIF: a pose's frames point into it, and a pose has at most 120 frames */
  frames: 120,
  /* width x height x pictures: what one pose costs decoded, 33.5 MB */
  pixels: 2048 * 2048 * 2,
  /* boxes and OBUs walked */
  segments: 65536,
  /* boxes inside boxes; ours go 6 deep */
  depth: 8
};
export type AvifCaps = typeof AVIF_CAPS;
export interface AvifHeader { width: number; height: number; frames: number; alpha: boolean }
export type AvifCode = 'not-avif' | 'avif-profile' | 'truncated' | 'malformed' | 'trailing' | 'too-wide' | 'too-many-frames' | 'image-pixels' | 'too-many-segments';
export class AvifProblem extends Error {
  code: AvifCode;
  constructor(code: AvifCode, message: string) { super(message); this.code = code; }
}
const bad = (code: AvifCode, message: string): never => { throw new AvifProblem(code, message); };

const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
/* Does it start like an animated AVIF? A first look only: avifHeader() is the check. */
export function isAvif(b: Uint8Array) {
  if (b.length < 16 || fourcc(b, 4) !== 'ftyp') return false;
  const size = (b[0]! << 24 | b[1]! << 16 | b[2]! << 8 | b[3]!) >>> 0;
  if (size < 16 || size > b.length || size % 4) return false;
  for (let at = 8; at < size; at += 4) if (at !== 12 && fourcc(b, at) === 'avis') return true;
  return false;
}

interface Box { type: string; start: number; body: number; end: number }

/* Bounds-checked reads: past the end of what's allowed is always `truncated`. */
class Reader {
  b: Uint8Array; count = 0; caps: AvifCaps;
  constructor(b: Uint8Array, caps: AvifCaps) { this.b = b; this.caps = caps; }
  need(at: number, n: number, end: number, what: string) { if (at < 0 || n < 0 || at + n > end) bad('truncated', `ends inside ${what}`); }
  u8(at: number, end: number, what: string) { this.need(at, 1, end, what); return this.b[at]!; }
  u16(at: number, end: number, what: string) { this.need(at, 2, end, what); return this.b[at]! << 8 | this.b[at + 1]!; }
  u32(at: number, end: number, what: string) { this.need(at, 4, end, what); return this.b[at]! * 0x1000000 + (this.b[at + 1]! << 16 | this.b[at + 2]! << 8 | this.b[at + 3]!); }
  /* up to 2^53, as offsets in a file of at most 64 MB never need more */
  uN(at: number, n: number, end: number, what: string) {
    if (n === 0) return 0;
    if (n === 4) return this.u32(at, end, what);
    if (n !== 8) return bad('malformed', `has a ${n}-byte field in ${what}`);
    const hi = this.u32(at, end, what);
    if (hi >= 0x200000) bad('malformed', `has an impossible offset in ${what}`);
    return hi * 0x100000000 + this.u32(at + 4, end, what);
  }
  segment() { if (++this.count > this.caps.segments) bad('too-many-segments', `has more than ${this.caps.segments} boxes or OBUs`); }
  /* The boxes from `from` to `to`, each exactly inside. */
  boxes(from: number, to: number, depth: number): Box[] {
    if (depth > this.caps.depth) bad('malformed', `nests boxes deeper than ${this.caps.depth}`);
    const out: Box[] = [];
    let at = from;
    while (at < to) {
      this.segment();
      let size = this.u32(at, to, 'a box header'), body = at + 8;
      const type = (this.need(at + 4, 4, to, 'a box header'), fourcc(this.b, at + 4));
      if (!/^[a-zA-Z0-9 ]{4}$/.test(type)) bad('malformed', 'has a box with no name');
      if (size === 1) { size = this.uN(at + 8, 8, to, `box ${type}`); body = at + 16; }
      else if (size === 0) bad('avif-profile', `has a box ${type} that runs to the end of the file`);
      if (size < body - at) bad('malformed', `has a box ${type} shorter than its header`);
      if (at + size > to) bad('truncated', `ends inside box ${type}`);
      out.push({ type, start: at, body, end: at + size });
      at += size;
    }
    return out;
  }
}

/* Bit reads for the AV1 sequence header, inside its OBU. */
class Bits {
  b: Uint8Array; at: number; end: number;
  constructor(b: Uint8Array, at: number, end: number) { this.b = b; this.at = at * 8; this.end = end * 8; }
  f(n: number) {
    if (this.at + n > this.end) bad('truncated', 'ends inside an AV1 sequence header');
    let v = 0;
    for (let i = 0; i < n; i++, this.at++) v = v * 2 + (this.b[this.at >> 3]! >> (7 - (this.at & 7)) & 1);
    return v;
  }
  uvlc() {
    let zeros = 0;
    while (!this.f(1)) if (++zeros >= 32) bad('malformed', 'has an AV1 number too long to read');
    return zeros ? this.f(zeros) : 0;
  }
}
/* What a decoder is configured with: the sequence header's fields that size and shape its buffers. */
interface Sequence { profile: number; level: number; tier: number; width: number; height: number; bits: number; mono: boolean; ssx: number; ssy: number; csp: number }
const same = (a: Sequence, b: Sequence) => a.profile === b.profile && a.level === b.level && a.tier === b.tier && a.width === b.width && a.height === b.height && a.bits === b.bits && a.mono === b.mono && a.ssx === b.ssx && a.ssy === b.ssy && a.csp === b.csp;
const said = (s: Sequence) => `${s.width} x ${s.height}, profile ${s.profile}, ${s.bits} bits${s.mono ? ', grey' : ''}`;
/* AV1 5.5: as far as the colour config. A reduced header is for one still picture, which this app never
   takes, so it's refused. */
function sequenceHeader(b: Uint8Array, at: number, end: number): Sequence {
  const r = new Bits(b, at, end);
  const profile = r.f(3), still = r.f(1), reduced = r.f(1);
  if (profile > 2) bad('malformed', `has AV1 profile ${profile}`);
  if (reduced) bad('avif-profile', 'has a reduced AV1 sequence header');
  void still;
  let decoderModel = 0, bufferDelay = 0;
  if (r.f(1)) { /* timing info */
    r.f(32); r.f(32);
    if (r.f(1)) r.uvlc();
    decoderModel = r.f(1);
    if (decoderModel) { bufferDelay = r.f(5) + 1; r.f(32); r.f(5); r.f(5); }
  }
  const initialDelay = r.f(1), points = r.f(5) + 1;
  let level = 0, tier = 0;
  for (let i = 0; i < points; i++) {
    r.f(12);
    const l = r.f(5), t = l > 7 ? r.f(1) : 0;
    if (!i) { level = l; tier = t; }
    if (decoderModel && r.f(1)) { r.f(bufferDelay); r.f(bufferDelay); r.f(1); }
    if (initialDelay && r.f(1)) r.f(4);
  }
  const wBits = r.f(4) + 1, hBits = r.f(4) + 1, width = r.f(wBits) + 1, height = r.f(hBits) + 1;
  if (r.f(1)) { r.f(4); r.f(3); } /* frame ids */
  r.f(1); r.f(1); r.f(1); /* 128x128 superblocks, filter intra, intra edge */
  r.f(1); r.f(1); r.f(1); r.f(1); /* interintra, masked, warped, dual filter */
  const orderHint = r.f(1);
  if (orderHint) { r.f(1); r.f(1); }
  const screen = r.f(1) ? 2 : r.f(1);
  if (screen > 0 && !r.f(1)) r.f(1);
  if (orderHint) r.f(3);
  r.f(1); r.f(1); r.f(1); /* superres, cdef, restoration */
  /* colour config */
  const high = r.f(1), bits = profile === 2 && high ? (r.f(1) ? 12 : 10) : high ? 10 : 8;
  const mono = profile === 1 ? false : !!r.f(1);
  let cp = 2, tc = 2, mc = 2, ssx = 1, ssy = 1, csp = 0;
  if (r.f(1)) { cp = r.f(8); tc = r.f(8); mc = r.f(8); }
  if (mono) r.f(1); /* colour range */
  else if (cp === 1 && tc === 13 && mc === 0) { ssx = 0; ssy = 0; }
  else {
    r.f(1); /* colour range */
    if (profile === 0) { ssx = 1; ssy = 1; }
    else if (profile === 1) { ssx = 0; ssy = 0; }
    else if (bits === 12) { ssx = r.f(1); ssy = ssx ? r.f(1) : 0; }
    else { ssx = 1; ssy = 0; }
    if (ssx && ssy) csp = r.f(2);
  }
  return { profile, level, tier, width, height, bits, mono, ssx, ssy, csp };
}
/* What av1C says the stream is, in its fixed fields (ISO/IEC 23008-12 and the AV1 ISOBMFF binding). */
function configOf(r: Reader, box: Box, what: string): { fixed: Omit<Sequence, 'width' | 'height'>; seq: Sequence | null } {
  const len = box.end - box.body;
  if (len < 4) bad('truncated', `ends inside the AV1 config of ${what}`);
  if (r.b[box.body] !== 0x81) bad('avif-profile', `has an AV1 config of a version this app doesn't take in ${what}`);
  const p = r.b[box.body + 1]!, q = r.b[box.body + 2]!;
  const profile = p >> 5, high = q >> 6 & 1, twelve = q >> 5 & 1;
  const fixed = { profile, level: p & 31, tier: q >> 7, bits: profile === 2 && high ? (twelve ? 12 : 10) : high ? 10 : 8, mono: !!(q >> 4 & 1), ssx: q >> 3 & 1, ssy: q >> 2 & 1, csp: q & 3 };
  if (fixed.bits !== 8) bad('avif-profile', `is more than 8 bits a channel in ${what}`);
  let seq: Sequence | null = null;
  if (len > 4) {
    const f = units(r, box.body + 4, box.end, `the AV1 config of ${what}`);
    if (f.frames.length) bad('malformed', `has a picture inside the AV1 config of ${what}`);
    if (f.seqs.length > 1) bad('malformed', `has two sequence headers in the AV1 config of ${what}`);
    seq = f.seqs[0] ?? null;
  }
  return { fixed, seq };
}
const fitsConfig = (s: Sequence, c: ReturnType<typeof configOf>) => s.profile === c.fixed.profile && s.level === c.fixed.level && s.tier === c.fixed.tier && s.bits === c.fixed.bits && s.mono === c.fixed.mono && s.ssx === c.fixed.ssx && s.ssy === c.fixed.ssy && s.csp === c.fixed.csp && (!c.seq || same(s, c.seq));

/* The AV1 units of one sample, item or config: each inside its piece and none with an extension header
   (one layer), only the kinds our encoder writes, the sequence headers read, and each frame's first
   bits: whether it's shown again (show_existing_frame), its type, and whether it's shown. */
const OBU = { seq: 1, td: 2, frameHeader: 3, tiles: 4, frame: 6 };
interface Units { seqs: Sequence[]; frames: { type: number; shown: boolean; again: boolean }[]; tiles: number }
function units(r: Reader, at: number, end: number, what: string): Units {
  const out: Units = { seqs: [], frames: [], tiles: 0 };
  let first = true;
  while (at < end) {
    r.segment();
    const h = r.u8(at, end, what);
    if (h & 0x80) bad('malformed', `has an AV1 unit with its forbidden bit set in ${what}`);
    const type = h >> 3 & 15, ext = h >> 2 & 1, sized = h >> 1 & 1;
    if (ext) bad('avif-profile', `has an AV1 unit of more than one layer in ${what}`);
    let p = at + 1, size: number;
    if (sized) {
      size = 0;
      for (let i = 0; ; i++) {
        if (i === 8) bad('malformed', `has an AV1 size too long in ${what}`);
        const byte = r.u8(p++, end, what);
        size += (byte & 127) * 2 ** (7 * i);
        if (!(byte & 128)) break;
      }
    } else size = end - p;
    r.need(p, size, end, `an AV1 unit in ${what}`);
    if (type === OBU.td) { if (!first) bad('malformed', `has a temporal delimiter inside ${what}`); }
    else if (type === OBU.seq) seq(out, sequenceHeader(r.b, p, p + size));
    else if (type === OBU.frame || type === OBU.frameHeader) {
      const x = r.u8(p, p + size, `a frame header in ${what}`);
      out.frames.push({ again: !!(x >> 7), type: x >> 5 & 3, shown: !!(x >> 4 & 1) });
      if (type === OBU.frameHeader) out.tiles = -1; /* tile groups to follow */
    } else if (type === OBU.tiles) {
      if (out.tiles === 0 || !out.frames.length) bad('malformed', `has tiles with no frame header before them in ${what}`);
      out.tiles = 1;
    } else bad('avif-profile', `has an AV1 unit of kind ${type} in ${what}, which this app doesn't take`);
    first = false;
    at = p + size;
  }
  if (out.tiles === -1) bad('malformed', `has a frame header with no tiles in ${what}`);
  return out;
  function seq(u: Units, s: Sequence) { u.seqs.push(s); }
}
/* One picture: exactly one frame, shown, not a frame shown again, and a key frame where it must be. */
function onePicture(u: Units, what: string, key: boolean) {
  if (u.frames.length !== 1) bad('malformed', `has ${u.frames.length} AV1 frames in ${what}, not one`);
  const f = u.frames[0]!;
  if (f.again) bad('avif-profile', `shows an earlier frame again in ${what}`);
  if (!f.shown) bad('avif-profile', `has a hidden frame in ${what}`);
  if (key && f.type !== 0) bad('malformed', `doesn't start with a key frame in ${what}`);
}

const TOP = new Set(['ftyp', 'meta', 'moov', 'mdat']);
const STBL = new Set(['stsd', 'stts', 'stsc', 'stsz', 'stco', 'co64', 'stss']);
const ENTRY = new Set(['av1C', 'colr', 'ccst', 'auxi', 'pasp', 'btrt']);
const PROPS = new Set(['ispe', 'pixi', 'av1C', 'colr', 'auxC', 'pasp']);

interface Track { id: number; kind: 'pict' | 'auxv'; width: number; height: number; samples: [number, number][]; auxOf: number[]; seq: Sequence }

export function avifHeader(b: Uint8Array, caps: AvifCaps = AVIF_CAPS): AvifHeader {
  if (!isAvif(b)) return bad('not-avif', 'is not an animated AVIF');
  const r = new Reader(b, caps), top = r.boxes(0, b.length, 0);
  const one = (list: Box[], type: string, where: string, need = true) => {
    const all = list.filter(x => x.type === type);
    if (all.length > 1) bad('malformed', `has two ${type} boxes in ${where}`);
    if (need && !all.length) bad('malformed', `has no ${type} in ${where}`);
    return all[0];
  };
  const only = (list: Box[], allowed: Set<string>, where: string) => { for (const x of list) if (!allowed.has(x.type)) bad('avif-profile', `has a box ${x.type} in ${where} that this app doesn't take`); };
  if (top[0]!.type !== 'ftyp') bad('malformed', 'does not start with ftyp');
  only(top, TOP, 'the file');
  one(top, 'ftyp', 'the file');
  const mdat = one(top, 'mdat', 'the file')!;
  const inData = (at: number, len: number, what: string) => { if (at < mdat.body || at + len > mdat.end) bad('malformed', `has ${what} outside its media data`); };

  /* the tracks: what a decoder playing it reads */
  const moov = one(top, 'moov', 'the file')!, inMoov = r.boxes(moov.body, moov.end, 1);
  only(inMoov, new Set(['mvhd', 'trak']), 'moov');
  one(inMoov, 'mvhd', 'moov');
  const traks = inMoov.filter(x => x.type === 'trak');
  if (traks.length > 2) bad('avif-profile', `has ${traks.length} tracks, more than a colour and an alpha`);
  const tracks: Track[] = traks.map((t, ti) => {
    const what = `track ${ti + 1}`, kids = r.boxes(t.body, t.end, 2);
    only(kids, new Set(['tkhd', 'tref', 'edts', 'mdia']), what);
    /* the track header, read at its version's offsets: 84 bytes for version 0, 96 for version 1 */
    const tkhd = one(kids, 'tkhd', what)!, v = r.u8(tkhd.body, tkhd.end, what);
    if (v > 1) bad('malformed', `has a track header of version ${v} in ${what}`);
    if (tkhd.end - tkhd.body !== (v ? 96 : 84)) bad('malformed', `has a track header of the wrong length in ${what}`);
    const id = r.u32(tkhd.body + (v ? 20 : 12), tkhd.end, what), dims = tkhd.body + (v ? 88 : 76);
    if (!id) bad('malformed', `has a track numbered 0 in ${what}`);
    const width = r.u32(dims, tkhd.end, what) / 65536, height = r.u32(dims + 4, tkhd.end, what) / 65536;
    if (!(Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1)) bad('malformed', `says it is ${width} x ${height} px in ${what}`);
    if (width > caps.side || height > caps.side) bad('too-wide', `is ${width} x ${height} px, more than ${caps.side} a side`);
    /* references: only auxl, a list of the tracks this one belongs to */
    const tref = one(kids, 'tref', what, false), auxOf: number[] = [];
    if (tref) for (const x of r.boxes(tref.body, tref.end, 3)) {
      if (x.type !== 'auxl') bad('avif-profile', `has a ${x.type} reference in ${what}`);
      if ((x.end - x.body) % 4 || x.end === x.body) bad('malformed', `has an auxl reference of the wrong length in ${what}`);
      for (let at = x.body; at < x.end; at += 4) auxOf.push(r.u32(at, x.end, what));
    }
    /* the edit list, walked: one elst, its entries whole */
    const edts = one(kids, 'edts', what, false);
    if (edts) {
      const inEdts = r.boxes(edts.body, edts.end, 3);
      only(inEdts, new Set(['elst']), `the edits of ${what}`);
      const elst = one(inEdts, 'elst', `the edits of ${what}`)!, ev = r.u8(elst.body, elst.end, what);
      if (ev > 1) bad('malformed', `has an edit list of version ${ev} in ${what}`);
      const n = r.u32(elst.body + 4, elst.end, what);
      if (elst.end - elst.body !== 8 + n * (ev ? 20 : 12)) bad('malformed', `has an edit list that doesn't add up in ${what}`);
    }
    const mdia = one(kids, 'mdia', what)!, inMdia = r.boxes(mdia.body, mdia.end, 3);
    only(inMdia, new Set(['mdhd', 'hdlr', 'minf']), `the media of ${what}`);
    one(inMdia, 'mdhd', what);
    const hdlr = one(inMdia, 'hdlr', what)!;
    r.need(hdlr.body + 8, 4, hdlr.end, `the handler of ${what}`);
    const kind = fourcc(b, hdlr.body + 8) as Track['kind'];
    if (kind !== 'pict' && kind !== 'auxv') bad('avif-profile', `has a ${kind} track`);
    const minf = one(inMdia, 'minf', what)!, inMinf = r.boxes(minf.body, minf.end, 4);
    only(inMinf, new Set(['vmhd', 'nmhd', 'dinf', 'stbl']), `the media of ${what}`);
    /* a data reference must be this file: one that names another would make a decoder fetch it */
    const dinf = one(inMinf, 'dinf', what)!, inDinf = r.boxes(dinf.body, dinf.end, 5);
    only(inDinf, new Set(['dref']), `the data of ${what}`);
    const dref = one(inDinf, 'dref', what)!;
    const refs = r.boxes(dref.body + 8, dref.end, 6);
    if (r.u32(dref.body + 4, dref.end, what) !== refs.length || !refs.length) bad('malformed', `has a data reference count that doesn't match in ${what}`);
    for (const x of refs) if (x.type !== 'url ' || !(r.u32(x.body, x.end, what) & 1) || x.end - x.body !== 4) bad('avif-profile', `has media data outside the file in ${what}`);

    const stbl = one(inMinf, 'stbl', what)!, inStbl = r.boxes(stbl.body, stbl.end, 5);
    only(inStbl, STBL, `the sample table of ${what}`);
    for (const k of STBL) one(inStbl, k, `the sample table of ${what}`, false);
    const stsd = one(inStbl, 'stsd', what)!, entries = r.boxes(stsd.body + 8, stsd.end, 6);
    if (entries.length !== 1 || r.u32(stsd.body + 4, stsd.end, what) !== 1) bad('avif-profile', `has more than one kind of sample in ${what}`);
    const av01 = entries[0]!;
    if (av01.type !== 'av01') bad('avif-profile', `has ${av01.type} samples, not AV1`);
    r.need(av01.body, 78, av01.end, `the sample entry of ${what}`);
    const ew = r.u16(av01.body + 24, av01.end, what), eh = r.u16(av01.body + 26, av01.end, what);
    const inEntry = r.boxes(av01.body + 78, av01.end, 7);
    only(inEntry, ENTRY, `the sample entry of ${what}`);
    for (const k of ENTRY) one(inEntry, k, `the sample entry of ${what}`, false);
    const config = configOf(r, one(inEntry, 'av1C', what)!, what);
    if (ew !== width || eh !== height) bad('malformed', `says ${width} x ${height} and ${ew} x ${eh} in ${what}`);

    /* where every sample is: sizes, chunks, and how many samples each chunk holds */
    const stsz = one(inStbl, 'stsz', what)!, fixed = r.u32(stsz.body + 4, stsz.end, what), n = r.u32(stsz.body + 8, stsz.end, what);
    if (!n) bad('malformed', `has no pictures in ${what}`);
    if (n > caps.frames) bad('too-many-frames', `has ${n} pictures, more than ${caps.frames}`);
    if (stsz.end - stsz.body !== 12 + (fixed ? 0 : 4 * n)) bad('malformed', `has sample sizes that don't add up in ${what}`);
    const sizes = Array.from({ length: n }, (_, i) => fixed || r.u32(stsz.body + 12 + 4 * i, stsz.end, what));
    const stco = one(inStbl, 'stco', what, false), co64 = one(inStbl, 'co64', what, false);
    if (!stco === !co64) bad('malformed', `has ${stco ? 'two' : 'no'} chunk offset tables in ${what}`);
    const co = (stco ?? co64)!, wide = co.type === 'co64' ? 8 : 4, chunks = r.u32(co.body + 4, co.end, what);
    if (!chunks || chunks > n) bad('malformed', `has ${chunks} chunks for ${n} pictures in ${what}`);
    if (co.end - co.body !== 8 + wide * chunks) bad('malformed', `has chunk offsets that don't add up in ${what}`);
    const stsc = one(inStbl, 'stsc', what)!, runs = r.u32(stsc.body + 4, stsc.end, what);
    if (!runs || runs > chunks) bad('malformed', `has ${runs} sample-to-chunk entries for ${chunks} chunks in ${what}`);
    if (stsc.end - stsc.body !== 8 + 12 * runs) bad('malformed', `has a sample-to-chunk table that doesn't add up in ${what}`);
    const samples: [number, number][] = [];
    for (let i = 0; i < runs; i++) {
      const first = r.u32(stsc.body + 8 + 12 * i, stsc.end, what), per = r.u32(stsc.body + 12 + 12 * i, stsc.end, what);
      const next = i + 1 < runs ? r.u32(stsc.body + 20 + 12 * i, stsc.end, what) : chunks + 1;
      if (first !== (i ? first : 1) || first < 1 || next <= first || next > chunks + 1 || !per || per > n) bad('malformed', `has a sample-to-chunk table that doesn't add up in ${what}`);
      if (r.u32(stsc.body + 16 + 12 * i, stsc.end, what) !== 1) bad('malformed', `points at a sample entry that isn't there in ${what}`);
      for (let c = first; c < next; c++) {
        let at = r.uN(co.body + 8 + wide * (c - 1), wide, co.end, what);
        for (let k = 0; k < per; k++) {
          if (samples.length >= n) bad('malformed', `has chunks holding more than its ${n} pictures in ${what}`);
          const len = sizes[samples.length]!;
          inData(at, len, `picture ${samples.length + 1} of ${what}`);
          samples.push([at, len]);
          at += len;
        }
      }
    }
    if (samples.length !== n) bad('malformed', `has chunks holding ${samples.length} of its ${n} pictures in ${what}`);
    /* times: every entry whole, a count and a duration, and the counts add up to the pictures */
    const stts = one(inStbl, 'stts', what)!, timed = r.u32(stts.body + 4, stts.end, what);
    if (timed > n || stts.end - stts.body !== 8 + 8 * timed) bad('malformed', `has a time table that doesn't add up in ${what}`);
    let total = 0;
    for (let i = 0; i < timed; i++) { total += r.u32(stts.body + 8 + 8 * i, stts.end, what); r.u32(stts.body + 12 + 8 * i, stts.end, what); }
    if (total !== n) bad('malformed', `times ${total} of its ${n} pictures in ${what}`);
    const stss = one(inStbl, 'stss', what, false);
    if (stss && stss.end - stss.body !== 8 + 4 * r.u32(stss.body + 4, stss.end, what)) bad('malformed', `has a sync table that doesn't add up in ${what}`);

    /* every sample: one shown frame, the first a key frame with the sequence header, and every
       sequence header the same, and what av1C and the boxes say */
    let seq: Sequence | null = null;
    samples.forEach(([at, len], i) => {
      const where = `picture ${i + 1} of ${what}`, u = units(r, at, at + len, where);
      if (!i && !u.seqs.length) bad('malformed', `has no AV1 sequence header in the first picture of ${what}`);
      onePicture(u, where, !i);
      for (const s of u.seqs) {
        if (s.width !== width || s.height !== height) bad('malformed', `says ${width} x ${height} but its pictures are ${s.width} x ${s.height} in ${what}`);
        if (s.bits !== 8) bad('avif-profile', `is ${s.bits} bits a channel in ${what}`);
        if (seq && !same(seq, s)) bad('malformed', `changes its sequence header partway, to ${said(s)}, in ${what}`);
        if (!fitsConfig(s, config)) bad('malformed', `has a decoder config that says other than its pictures (${said(s)}) in ${what}`);
        seq ??= s;
      }
    });
    if (kind === 'auxv' && !seq!.mono) bad('malformed', `has an alpha track in colour in ${what}`);
    return { id, kind, width, height, samples, auxOf, seq: seq! };
  });

  if (new Set(tracks.map(t => t.id)).size !== tracks.length) bad('malformed', 'has two tracks with one number');
  const colour = tracks.filter(t => t.kind === 'pict'), alpha = tracks.filter(t => t.kind === 'auxv');
  if (colour.length !== 1) bad('avif-profile', `has ${colour.length} colour tracks, not one`);
  const c = colour[0]!, a = alpha[0];
  if (c.auxOf.length) bad('malformed', 'has a colour track that says it belongs to another');
  if (a && (a.auxOf.length !== 1 || a.auxOf[0] !== c.id)) bad('malformed', 'has an alpha track that doesn\'t belong to its colour track');
  if (a && (a.width !== c.width || a.height !== c.height)) bad('malformed', `has a ${a.width} x ${a.height} alpha for a ${c.width} x ${c.height} picture`);
  if (a && a.samples.length !== c.samples.length) bad('malformed', `has ${a.samples.length} alpha pictures for ${c.samples.length}`);
  const frames = c.samples.length;
  if (c.width * c.height * frames > caps.pixels) bad('image-pixels', `is ${c.width} x ${c.height} px over ${frames} pictures, more than ${caps.pixels} px`);

  /* the still in front, which a viewer that doesn't play it shows: the same size, and inside the file */
  const meta = one(top, 'meta', 'the file', false);
  if (meta) stills(r, meta, [c, ...(a ? [a] : [])], inData, one);
  return { width: c.width, height: c.height, frames, alpha: !!a };
}

/* The still image items in `meta`: plain AV1 pictures (no grids or layers), each in one piece in the
   file and one shown key frame, each with its own decoder config (av1C) and its sequence headers agreeing
   with that config and with a track's, and every table once and walked whole: the item list, its
   locations, its properties and which item has which (ipma), and its references (iref, only auxl). */
function stills(r: Reader, meta: Box, tracks: Track[], inData: (at: number, len: number, what: string) => void, one: (list: Box[], type: string, where: string, need?: boolean) => Box | undefined) {
  const kids = r.boxes(meta.body + 4, meta.end, 1), c = tracks[0]!;
  for (const x of kids) if (!['hdlr', 'pitm', 'iloc', 'iinf', 'iref', 'iprp'].includes(x.type)) bad('avif-profile', `has a box ${x.type} in meta that this app doesn't take`);
  for (const k of ['hdlr', 'pitm', 'iloc', 'iinf', 'iref', 'iprp']) one(kids, k, 'meta', false);

  /* the items: their numbers, all plain AV1 pictures */
  const items: number[] = [];
  const iinf = kids.find(x => x.type === 'iinf');
  if (iinf) {
    const v = r.u8(iinf.body, iinf.end, 'the item list'), skip = v ? 8 : 6, count = v ? r.u32(iinf.body + 4, iinf.end, 'the item list') : r.u16(iinf.body + 4, iinf.end, 'the item list');
    const infes = r.boxes(iinf.body + skip, iinf.end, 2);
    if (infes.length !== count) bad('malformed', 'has an item list whose count doesn\'t match');
    for (const infe of infes) {
      if (infe.type !== 'infe') bad('malformed', `has a ${infe.type} in its item list`);
      const iv = r.u8(infe.body, infe.end, 'an item');
      if (iv < 2) bad('avif-profile', 'has an item of an old kind');
      const id = iv === 2 ? r.u16(infe.body + 4, infe.end, 'an item') : r.u32(infe.body + 4, infe.end, 'an item');
      const type = (r.need(infe.body + (iv === 2 ? 8 : 10), 4, infe.end, 'an item'), fourcc(r.b, infe.body + (iv === 2 ? 8 : 10)));
      if (type !== 'av01') bad('avif-profile', `has a ${type} item, not a plain AV1 picture`);
      if (items.includes(id)) bad('malformed', `has two items numbered ${id}`);
      items.push(id);
    }
  }
  const known = (id: number, what: string) => { if (!items.includes(id)) bad('malformed', `has ${what} naming item ${id}, which isn't there`); };

  /* references: auxl only, every item named there */
  const iref = kids.find(x => x.type === 'iref');
  if (iref) {
    const v = r.u8(iref.body, iref.end, 'the item references'), wide = v ? 4 : 2;
    for (const ref of r.boxes(iref.body + 4, iref.end, 2)) {
      if (ref.type !== 'auxl') bad('avif-profile', `has an item reference ${ref.type} that this app doesn't take`);
      let at = ref.body;
      known(wide === 4 ? r.u32(at, ref.end, 'a reference') : r.u16(at, ref.end, 'a reference'), 'a reference'); at += wide;
      const n = r.u16(at, ref.end, 'a reference'); at += 2;
      for (let k = 0; k < n; k++, at += wide) known(wide === 4 ? r.u32(at, ref.end, 'a reference') : r.u16(at, ref.end, 'a reference'), 'a reference');
      if (!n || at !== ref.end) bad('malformed', 'has an item reference that doesn\'t add up');
    }
  }

  /* properties, in order, and which items have which */
  const props: Box[] = [], configs = new Map<number, ReturnType<typeof configOf>>(), sized = new Set<number>(), pixis = new Map<number, Box>();
  const iprp = kids.find(x => x.type === 'iprp');
  if (iprp) {
    const inIprp = r.boxes(iprp.body, iprp.end, 2);
    for (const x of inIprp) if (x.type !== 'ipco' && x.type !== 'ipma') bad('avif-profile', `has a box ${x.type} in the item properties that this app doesn't take`);
    const ipco = one(inIprp, 'ipco', 'the item properties', false), ipma = one(inIprp, 'ipma', 'the item properties', false);
    if (ipco) for (const p of r.boxes(ipco.body, ipco.end, 3)) {
      if (!PROPS.has(p.type)) bad('avif-profile', `has an image property ${p.type} that this app doesn't take`);
      if (p.type === 'ispe') {
        const w = r.u32(p.body + 4, p.end, 'a still\'s size'), h = r.u32(p.body + 8, p.end, 'a still\'s size');
        if (w > r.caps.side || h > r.caps.side) bad('too-wide', `has a still of ${w} x ${h} px, more than ${r.caps.side} a side`);
        if (w !== c.width || h !== c.height) bad('malformed', `has a ${w} x ${h} still for ${c.width} x ${c.height} pictures`);
      }
      props.push(p);
    }
    if (ipma) {
      const e = ipma.end, what = 'the item properties', v = r.u8(ipma.body, e, what), flags = r.u8(ipma.body + 3, e, what);
      let at = ipma.body + 4;
      const count = r.u32(at, e, what); at += 4;
      for (let k = 0; k < count; k++) {
        r.segment();
        const id = v ? r.u32(at, e, what) : r.u16(at, e, what); at += v ? 4 : 2;
        known(id, what);
        const n = r.u8(at++, e, what);
        for (let j = 0; j < n; j++) {
          const index = flags & 1 ? r.u16(at, e, what) & 0x7fff : r.u8(at, e, what) & 0x7f; at += flags & 1 ? 2 : 1;
          if (index === 0) continue;
          const p = props[index - 1];
          if (!p) bad('malformed', `gives item ${id} a property that isn't there`);
          if (p!.type === 'av1C') { if (configs.has(id)) bad('malformed', `gives item ${id} two decoder configs`); configs.set(id, configOf(r, p!, `item ${id}`)); }
          else if (p!.type === 'ispe') sized.add(id);
          else if (p!.type === 'pixi') { if (pixis.has(id)) bad('malformed', `gives item ${id} two pixel layouts`); pixis.set(id, p!); }
        }
      }
      if (at !== e) bad('malformed', 'has item properties that don\'t add up');
    }
  }

  /* every item somewhere in the file, once: an item with no location would be a picture with no bytes */
  const located = new Set<number>();
  const unplaced = () => { for (const id of items) if (!located.has(id)) bad('malformed', `has item ${id} with no location`); };
  const iloc = kids.find(x => x.type === 'iloc');
  if (!iloc) return unplaced();
  const e = iloc.end, what = 'the item locations', v = r.u8(iloc.body, e, what);
  if (v > 2) bad('malformed', `has item locations of version ${v}`);
  const s1 = r.u8(iloc.body + 4, e, what), s2 = r.u8(iloc.body + 5, e, what);
  const offSize = s1 >> 4, lenSize = s1 & 15, baseSize = s2 >> 4, indexSize = v ? s2 & 15 : 0;
  for (const n of [offSize, lenSize, baseSize, indexSize]) if (n && n !== 4 && n !== 8) bad('malformed', `has a ${n}-byte field in ${what}`);
  let at = iloc.body + 6;
  const count = v < 2 ? r.u16(at, e, what) : r.u32(at, e, what);
  at += v < 2 ? 2 : 4;
  for (let i = 0; i < count; i++) {
    r.segment();
    const id = v < 2 ? r.u16(at, e, what) : r.u32(at, e, what);
    at += v < 2 ? 2 : 4;
    known(id, what);
    if (located.has(id)) bad('malformed', `has item ${id} in two places`);
    located.add(id);
    if (v && (r.u16(at, e, what) & 15)) bad('avif-profile', 'has an item that isn\'t stored as plain bytes');
    if (v) at += 2;
    if (r.u16(at, e, what)) bad('avif-profile', 'has an item stored outside the file');
    at += 2;
    const base = r.uN(at, baseSize, e, what); at += baseSize;
    const extents = r.u16(at, e, what); at += 2;
    if (extents !== 1) bad('avif-profile', `has an item in ${extents} pieces`);
    at += indexSize;
    const off = base + r.uN(at, offSize, e, what); at += offSize;
    const len = r.uN(at, lenSize, e, what); at += lenSize;
    if (!len) bad('avif-profile', 'has an item that runs to the end of the file');
    inData(off, len, `item ${id}`);
    const where = `item ${id}`, u = units(r, off, off + len, where), config = configs.get(id);
    onePicture(u, where, true);
    if (!config) bad('malformed', `has no decoder config for ${where}`);
    /* a still is a key frame a decoder starts from, so it carries its own sequence header (AVIF: an
       item's data is a sync sample's), which is then checked against av1C's, if any, and the tracks' */
    if (u.seqs.length !== 1) bad('malformed', `has ${u.seqs.length} AV1 sequence headers in ${where}, not one`);
    if (!sized.has(id)) bad('malformed', `has no size for ${where}`);
    const pixi = pixis.get(id);
    if (pixi) {
      const ch = r.u8(pixi.body + 4, pixi.end, `the pixel layout of ${where}`);
      if (pixi.end - pixi.body !== 5 + ch) bad('malformed', `has a pixel layout that doesn't add up for ${where}`);
      if (ch !== (config!.fixed.mono ? 1 : 3)) bad('malformed', `has ${ch} channels for ${where}, unlike its decoder config`);
      for (let k = 0; k < ch; k++) if (r.u8(pixi.body + 5 + k, pixi.end, where) !== config!.fixed.bits) bad('malformed', `has a pixel layout for ${where} that says other than its decoder config`);
    }
    for (const s of u.seqs) {
      if (!tracks.some(t => same(t.seq, s))) bad('malformed', `has a still that says ${said(s)}, unlike its tracks`);
      if (!fitsConfig(s, config!)) bad('malformed', `has a decoder config for ${where} that says other than its picture`);
    }
  }
  if (at !== e) bad('malformed', 'has item locations that don\'t add up');
  unplaced();
}
