/* Builds animated AVIF files from their parts, for the header walk's tests: the boxes an encoder
   writes, with any one of them changed. Nothing here decodes; the pictures' AV1 data is a sequence
   header followed by a stand-in frame, which is all the walk reads. Put together here, apart from the
   code under test. */

export interface AvifSpec {
  width: number; height: number; frames: number;
  alpha?: boolean;
  /* what each part says, when a test wants them to disagree */
  tkhd?: [number, number]; entry?: [number, number]; seq?: [number, number]; alphaSize?: [number, number];
  alphaFrames?: number; bits?: 8 | 10; alphaInColour?: boolean;
  brand?: string; meta?: boolean; still?: [number, number];
  /* boxes added: at the top, or in the sample table */
  extraTop?: Uint8Array; extraStbl?: Uint8Array;
  externalData?: boolean; noSequenceHeader?: boolean; stszCount?: number; after?: number[];
  sampleBytes?: number;
  /* what's inside a picture: a frame header's first byte for picture i, OBUs added to it, an OBU
     extension header, a second frame */
  frameByte?: (i: number) => number; extraObu?: number[]; extension?: boolean; twoFrames?: boolean;
  /* the decoder config: its fixed bytes, and a sequence header inside it */
  config?: number[]; configSeq?: [number, number];
  /* the track header's version, or bytes added at its end; the alpha's reference; times */
  tkhdVersion?: 0 | 1; tkhdPad?: number; auxl?: number; sttsCut?: boolean; edtsJunk?: boolean; secondIloc?: boolean;
  /* the still's tables: its own decoder config, its property list cut short, a reference */
  stillConfig?: number[]; ipmaCut?: boolean; iref?: { type: string; from: number; to: number };
  /* no item locations; the still's sequence header moved into its av1C (or a copy there, of this
     size); its pixel layout, bits per channel */
  noIloc?: boolean; stillSeqInConfig?: boolean; stillConfigSeq?: [number, number]; pixi?: number[];
}

const ascii = (s: string) => [...s].map(c => c.charCodeAt(0));
const u16 = (n: number) => [n >>> 8 & 255, n & 255];
const u32 = (n: number) => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255];
export function cat(...parts: (Uint8Array | number[])[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
export const box = (type: string, ...parts: (Uint8Array | number[])[]) => { const body = cat(...parts); return cat(u32(body.length + 8), ascii(type), body); };
const full = (type: string, version: number, flags: number, ...parts: (Uint8Array | number[])[]) => box(type, [version, flags >> 16 & 255, flags >> 8 & 255, flags & 255], ...parts);

/* AV1 sequence header OBU: profile 0, not reduced, one operating point, 16-bit size fields. */
export function sequenceHeader(w: number, h: number, bits = 8, mono = false) {
  const out: number[] = [];
  let acc = 0, n = 0;
  const put = (v: number, len: number) => { for (let i = len - 1; i >= 0; i--) { acc = acc << 1 | (Math.floor(v / 2 ** i) & 1); if (++n === 8) { out.push(acc); acc = 0; n = 0; } } };
  put(0, 3); put(0, 1); put(0, 1); /* profile, still, reduced */
  put(0, 1); put(0, 1); put(0, 5); /* timing, initial delay, one operating point */
  put(0, 12); put(8, 5); put(0, 1); /* idc, level 4.0, tier */
  put(15, 4); put(15, 4); put(w - 1, 16); put(h - 1, 16);
  put(0, 1); put(0, 3); put(0, 4); /* frame ids; 128 superblocks, filter intra, edge; interintra, masked, warped, dual */
  put(0, 1); put(0, 1); put(0, 1); /* order hint; choose screen content; force it */
  put(0, 3); /* superres, cdef, restoration */
  put(bits > 8 ? 1 : 0, 1); put(mono ? 1 : 0, 1);
  /* colour description absent, colour range, chroma sample position 0, separate uv delta q: then padding */
  put(0, 1); put(0, 1); if (!mono) { put(0, 2); put(0, 1); }
  put(0, 8 - n || 8);
  return [0x0a, out.length, ...out];
}
/* a frame OBU: its first byte is show_existing_frame, frame_type (2 bits), show_frame, then filler */
const frameObu = (bytes: number, first: number, ext = false) => ext ? [0x36, 0, bytes, first, ...new Array(bytes - 1).fill(0x5a)] : [0x32, bytes, first, ...new Array(bytes - 1).fill(0x5a)];

function track(id: number, kind: 'pict' | 'auxv', s: AvifSpec, w: number, h: number, n: number, sizes: number[], offset: number, mono: boolean) {
  const [tw, th] = kind === 'pict' ? s.tkhd ?? [w, h] : s.alphaSize ?? [w, h];
  const [ew, eh] = kind === 'pict' ? s.entry ?? [tw, th] : [tw, th];
  const tkhd = (s.tkhdVersion ?? 0) === 1
    ? full('tkhd', 1, 1, new Array(16).fill(0), u32(id), u32(0), new Array(8).fill(0), new Array(52).fill(0), u32(tw * 65536), u32(th * 65536), new Array(s.tkhdPad ?? 0).fill(0))
    : full('tkhd', 0, 1, u32(0), u32(0), u32(id), u32(0), u32(0), new Array(52).fill(0), u32(tw * 65536), u32(th * 65536), new Array(s.tkhdPad ?? 0).fill(0));
  const [cw, ch] = s.configSeq ?? [w, h];
  const av1C = box('av1C', s.config ?? [0x81, 0x08, (s.bits ?? 8) > 8 ? 0x4c : mono ? 0x1c : 0x0c, 0], s.configSeq ? sequenceHeader(cw, ch, 8, mono) : []);
  const entry = box('av01', new Array(6).fill(0), u16(1), new Array(16).fill(0), u16(ew), u16(eh), new Array(50).fill(0), av1C);
  const stsd = full('stsd', 0, 0, u32(1), entry);
  const stts = s.sttsCut ? full('stts', 0, 0, u32(1), u32(n)) : full('stts', 0, 0, u32(1), u32(n), u32(100));
  const stsc = full('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1));
  const stsz = full('stsz', 0, 0, u32(0), u32(s.stszCount ?? n), ...sizes.map(u32));
  const stco = full('stco', 0, 0, u32(1), u32(offset));
  const stbl = box('stbl', stsd, stts, stsc, stsz, stco, s.extraStbl ?? []);
  const dref = full('dref', 0, 0, u32(1), full('url ', 0, s.externalData ? 0 : 1));
  const minf = box('minf', full('vmhd', 0, 1, new Array(8).fill(0)), box('dinf', dref), stbl);
  const mdia = box('mdia', full('mdhd', 0, 0, new Array(20).fill(0)), full('hdlr', 0, 0, u32(0), ascii(kind), new Array(13).fill(0)), minf);
  const tref = kind === 'auxv' ? [box('tref', box('auxl', u32(s.auxl ?? 1)))] : [];
  const edts = box('edts', s.edtsJunk ? box('free', [1, 2]) : full('elst', 0, 0, u32(1), u32(0), u32(0), u32(0x10000)));
  return box('trak', tkhd, ...tref, edts, mdia);
}

export function avif(s: AvifSpec): Uint8Array {
  const { width: w, height: h, frames: n } = s, an = s.alphaFrames ?? n;
  const [sw, sh] = s.seq ?? [w, h];
  const byte = s.frameByte ?? ((i: number) => i ? 0x30 : 0x10);
  const sample = (i: number, mono: boolean) => cat([0x12, 0], !i && !s.noSequenceHeader ? sequenceHeader(sw, sh, s.bits ?? 8, mono) : [], frameObu(s.sampleBytes ?? 4, byte(i), s.extension), s.twoFrames ? frameObu(4, 0x30) : [], s.extraObu ?? []);
  const colour = Array.from({ length: n }, (_, i) => sample(i, !!s.alphaInColour));
  const alpha = s.alpha ? Array.from({ length: an }, (_, i) => sample(i, !s.alphaInColour)) : [];
  const ftyp = box('ftyp', ascii(s.brand ?? 'avis'), u32(0), ascii('avif'), ascii(s.brand ?? 'avis'), ascii('mif1'), ascii('miaf'));
  const build = (dataAt: number) => {
    const colourAt = dataAt, alphaAt = dataAt + colour.reduce((t, x) => t + x.length, 0);
    const [iw, ih] = s.still ?? [w, h];
    /* the still is the first colour picture, or the part of it after its sequence header */
    const seqLen = s.stillSeqInConfig && !s.noSequenceHeader ? sequenceHeader(sw, sh, s.bits ?? 8, !!s.alphaInColour).length : 0;
    const stillAt = colourAt + (seqLen ? 2 + seqLen : 0), stillLen = colour[0]!.length - (seqLen ? 2 + seqLen : 0);
    const configSeq = s.stillSeqInConfig ? sequenceHeader(sw, sh, s.bits ?? 8, !!s.alphaInColour) : s.stillConfigSeq ? sequenceHeader(...s.stillConfigSeq, s.bits ?? 8, !!s.alphaInColour) : [];
    const pixi = s.pixi ? [full('pixi', 0, 0, [s.pixi.length], s.pixi)] : [];
    const meta = s.meta === false ? [] : [full('meta', 0, 0,
      full('hdlr', 0, 0, u32(0), ascii('pict'), new Array(13).fill(0)),
      full('pitm', 0, 0, u16(1)),
      ...(s.noIloc ? [] : [full('iloc', 0, 0, [0x44, 0x00], u16(1), u16(1), u16(0), u16(1), u32(stillAt), u32(stillLen))]),
      ...(s.secondIloc ? [full('iloc', 0, 0, [0x44, 0x00], u16(1), u16(1), u16(0), u16(1), u32(0), u32(999999))] : []),
      full('iinf', 0, 0, u16(1), full('infe', 2, 0, u16(1), u16(0), ascii('av01'), [0])),
      ...(s.iref ? [full('iref', 0, 0, box(s.iref.type, u16(s.iref.from), u16(1), u16(s.iref.to)))] : []),
      box('iprp', box('ipco', full('ispe', 0, 0, u32(iw), u32(ih)), box('av1C', s.stillConfig ?? [0x81, 0x08, 0x0c, 0], configSeq), ...pixi),
        full('ipma', 0, 0, u32(1), u16(1), s.ipmaCut ? [2, 0x81] : pixi.length ? [3, 0x81, 0x02, 0x03] : [2, 0x81, 0x02])))];
    const moov = box('moov', full('mvhd', 0, 0, new Array(96).fill(0)),
      track(1, 'pict', s, w, h, n, colour.map(x => x.length), colourAt, !!s.alphaInColour),
      ...(s.alpha ? [track(2, 'auxv', s, w, h, an, alpha.map(x => x.length), alphaAt, !s.alphaInColour)] : []));
    return [ftyp, ...meta, moov, s.extraTop ?? new Uint8Array(0)];
  };
  const head = build(0).reduce((t, x) => t + x.length, 0) + 8;
  return cat(...build(head), box('mdat', ...colour, ...alpha), s.after ?? []);
}
