/* .buddy.json: the one place a buddy file is read and written. Every import goes through read(),
 which throws on anything it doesn't know. A file is { app, version, buddy }. Version 2 added
 `character`, an id made once that stays with the character through export, import and copies.
 Version 3 added `anim`: a pose's pictures as one animated AVIF (see Anim in schema.ts). Version 4 added
 pose hints, the first `blink`: which of a pose's frames have her eyes shut (see Pose in schema.ts).

 A buddy is always written in the OLDEST version that holds her: 4 only when a pose has `blink`, 3 only
 when a pose has `anim`, so every other buddy is the same version 2 file as before, which older apps
 still open. Any new field or
 newly allowed value means a new version, so an older app says she's newer instead of half reading her. */
import { AvifProblem, avifHeader } from './avif';
import { CAPS } from './caps';
import { Bad, imageHeader } from './image';
import { LIFTS, POSE, SITUATIONS, type Anim, type Buddy, type ContentBox, type Frame, type ImageRef, type Kit, type Lift, type Pose, type PoseKey, type Signature } from './schema';

/* the newest version this app reads */
export const VERSION = 4;
/* The version a buddy is written in: the oldest that holds her. */
export const versionOf = (b: Pick<Buddy, 'poses'>) => { const ps = Object.values(b.poses); return ps.some(p => p && p.blink) ? 4 : ps.some(p => p && p.anim) ? 3 : 2; };
/* Each of `lift`'s values is a share of her size, either way: 60 px at the usual 120, as far as a pose's own Lift goes. */
/* `blink`: the most frames a pose's blink names. */
export const LIMIT = { file: 64e6, image: 8e6, frames: 120, name: 64, lines: 64, line: 300, kit: 4000, lift: .5, blink: 4 };
const IMAGE = /^data:image\/(png|webp|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const AVIF = /^data:image\/avif;base64,[A-Za-z0-9+/]+={0,2}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const KIT: Record<keyof Kit, readonly string[] | 0> = { mode: ['tags', 'text'], appearance: 0, personality: 0, quality: 0, styleTags: 0, styleText: 0 };

const bad = (why: string): never => { throw new Error(why); };
type Fields = Record<string, unknown>;
const isObject = (v: unknown): v is Fields => v !== null && typeof v === 'object' && !Array.isArray(v);
function only(o: unknown, names: readonly string[], what: string): Fields {
  if (!isObject(o)) return bad(what + ' must be an object');
  for (const k of Object.keys(o)) if (!names.includes(k)) bad(`unknown field in ${what}: ${k}`);
  return o;
}
function num(v: unknown, lo: number, hi: number, what: string): number { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return bad(what + ' is out of range'); return v; }
function str(v: unknown, max: number, what: string): string { if (typeof v !== 'string' || v.length > max) return bad(what + ' is not a short string'); return v; }
function image(v: unknown, what: string): string { if (typeof v !== 'string' || v.length > LIMIT.image || !IMAGE.test(v)) return bad(what + ' is not an image'); return v; }
/* Base64 that atob takes: padded only to a whole group of 4, and never one letter over a group. */
function decodes(v: string) { const b = v.slice(v.indexOf(',') + 1), pad = b.endsWith('='); return (!pad || b.length % 4 === 0) && b.replace(/=+$/, '').length % 4 !== 1; }
function avif(v: unknown, what: string): string { if (typeof v !== 'string' || v.length > LIMIT.image || !AVIF.test(v) || !decodes(v)) return bad(what + ' is not an animated AVIF'); return v; }

function bb(b: unknown, what: string): ContentBox {
  const f = only(b, ['x0', 'y0', 'x1', 'y1'], what);
  const o: ContentBox = { x0: num(f.x0, 0, 1, what), y0: num(f.y0, 0, 1, what), x1: num(f.x1, 0, 1, what), y1: num(f.y1, 0, 1, what) };
  if (o.x0 > o.x1 || o.y0 > o.y1) bad(what + ' is inside out');
  return o;
}
type ImageCheck = (v: unknown, what: string) => string;
/* What counts as a picture, and as a pose's animation: none before version 3. `blink`: allowed from version 4. */
interface Kinds { img: ImageCheck; anim: ImageCheck | null; blink: boolean }
function frame(v: unknown, what: string, img: ImageCheck): Frame { const f = only(v, ['src', 'bb'], what); return { src: img(f.src, what), bb: bb(f.bb, what + ' box') }; }
/* A frame of a pose with `anim`: which of its n pictures, and its own box. It has no picture of its
   own, so its src is '': the AVIF is held once, by the pose, and nothing copies it per frame. */
function animFrame(v: unknown, what: string, a: Anim): Frame {
  const f = only(v, ['at', 'bb'], what);
  if (!Number.isInteger(f.at)) return bad(what + ' is out of range');
  return { src: '', at: num(f.at, 0, a.n - 1, what), bb: bb(f.bb, what + ' box') };
}
function anim(v: unknown, what: string, check: ImageCheck): Anim {
  const a = only(v, ['src', 'n'], what);
  const src = check(a.src, what);
  if (!Number.isInteger(a.n)) return bad(what + ' is out of range');
  return { src, n: num(a.n, 1, LIMIT.frames, what) };
}
function ref(v: unknown): ImageRef {
  const r = only(v, ['ow', 'oh', 'w', 'h', 'cx', 'by', 'side'], 'ref');
  const n = (x: unknown) => num(x, -1e5, 1e5, 'ref'); /* a sticker's ow and oh are -1 */
  return { ow: n(r.ow), oh: n(r.oh), w: n(r.w), h: n(r.h), cx: n(r.cx), by: n(r.by), side: n(r.side) };
}
/* Frames of the pose, by index: 1 to LIMIT.blink of them, each once, in the order shown. */
function blink(v: unknown, frames: number, what: string): number[] {
  if (!Array.isArray(v) || !v.length || v.length > LIMIT.blink) return bad(what + ' names no frames or too many');
  const seen = new Set<number>();
  for (const i of v) {
    if (!Number.isInteger(i) || i < 0 || i >= frames) bad(what + ' names a frame the pose has not got');
    if (seen.has(i)) bad(what + ' names a frame twice');
    seen.add(i);
  }
  return [...v] as number[];
}
function pose(key: string, v: unknown, k: Kinds): Pose {
  if (!Object.prototype.hasOwnProperty.call(POSE, key)) bad('unknown pose: ' + key);
  const p = only(v, ['frames', 'fps', 'scale', ...(k.anim ? ['anim'] : []), ...(k.blink ? ['blink'] : [])], key);
  const o = shape(key, p, k);
  if (p.blink !== undefined) o.blink = blink(p.blink, o.frames.length, key + ' blink');
  return o;
}
function shape(key: string, p: Fields, k: Kinds): Pose {
  if (!Array.isArray(p.frames) || p.frames.length > LIMIT.frames) return bad(key + ' has too many frames');
  let o: Pose;
  if (p.anim !== undefined) {
    const a = anim(p.anim, key + ' animation', k.anim!);
    /* each frame a picture of the AVIF ({at, bb}) or one of its own ({src, bb}): the Maker adds its own
       beside an AVIF's without re-encoding anything */
    o = { frames: p.frames.map((f, i) => isObject(f) && 'at' in f ? animFrame(f, `${key} frame ${i + 1}`, a) : frame(f, `${key} frame ${i + 1}`, k.img)) };
    if (!o.frames.some(f => f.at !== undefined)) bad(key + ' has an animation no frame uses');
    if (p.fps !== undefined) o.fps = num(p.fps, .1, 60, key + ' speed');
    if (p.scale !== undefined) o.scale = num(p.scale, .05, 10, key + ' scale');
    o.anim = a;
    return o;
  }
  o = { frames: p.frames.map((f, i) => frame(f, `${key} frame ${i + 1}`, k.img)) };
  if (p.fps !== undefined) o.fps = num(p.fps, .1, 60, key + ' speed');
  if (p.scale !== undefined) o.scale = num(p.scale, .05, 10, key + ' scale');
  return o;
}
function lines(v: unknown): NonNullable<Buddy['lines']> {
  const l = only(v, Object.keys(SITUATIONS), 'lines');
  const o: Record<string, string[]> = {};
  for (const [k, list] of Object.entries(l)) {
    if (!Array.isArray(list) || list.length > LIMIT.lines) return bad(k + ' has too many lines');
    o[k] = list.map(s => str(s, LIMIT.line, k + ' line'));
  }
  return o;
}
/* The rule for a buddy's lines, for anything else that takes lines in: the Maker's reply box. */
export const checkLines = lines;

function kit(v: unknown): Kit {
  const k = only(v, Object.keys(KIT), 'kit');
  const o: Record<string, string> = {};
  for (const [key, value] of Object.entries(k)) {
    const known = KIT[key as keyof Kit];
    if (known && !known.includes(value as string)) bad('kit ' + key + ' is not known');
    o[key] = str(value, LIMIT.kit, 'kit ' + key);
  }
  return o;
}

/* Rebuilt in one order, whatever order the file had. A surface at 0 or -0 does nothing, so it goes,
   and so does a lift with nothing left. */
function lift(v: unknown): Lift | undefined {
  const l = only(v, LIFTS, 'lift'), o: Lift = {};
  for (const k of LIFTS) if (l[k] !== undefined) { const x = num(l[k], -LIMIT.lift, LIMIT.lift, `${k} lift`); if (x) o[k] = x; }
  return Object.keys(o).length ? o : undefined;
}

function signature(v: unknown): Signature {
  const f = only(v, ['weight', 'line'], 'signature'), o: Signature = {};
  if (f.weight !== undefined) o.weight = num(f.weight, 0, 5, 'signature weight');
  if (f.line !== undefined) o.line = str(f.line, LIMIT.line, 'signature line');
  return o;
}

/* Rebuilds a buddy field by field, so nothing unchecked survives. `img` is what counts as an image, and
   `anim` what counts as a pose's animation: null for a file of version 1 or 2, which can't have one.
   `blinks`: whether a pose may have `blink`, false for a file before version 4.
   `walk`: each AVIF data URL's header walked and its count held to its poses' (walked()); off only for
   the validator, which walks them itself and reports each by name. */
export function check(v: unknown, img: ImageCheck = image, animated: ImageCheck | null = avif, walk = animated === avif, blinks = animated !== null): Buddy {
  const k: Kinds = { img, anim: animated, blink: blinks };
  const b = only(v, ['character', 'name', 'size', 'lift', 'faces', 'base', 'ref', 'poses', 'lines', 'kit', 'signature'], 'buddy');
  const o: Buddy = { base: frame(b.base, 'main image', img), poses: {} };
  if (b.character !== undefined) { if (typeof b.character !== 'string' || !ID.test(b.character)) return bad('character is not an id'); o.character = b.character; }
  if (b.name !== undefined) o.name = str(b.name, LIMIT.name, 'name');
  if (b.size !== undefined) o.size = num(b.size, 16, 512, 'size');
  if (b.lift !== undefined) { const l = lift(b.lift); if (l) o.lift = l; }
  if (b.faces !== undefined) { if (b.faces !== 'left' && b.faces !== 'right') return bad('faces is not left or right'); o.faces = b.faces; }
  if (b.ref !== undefined) o.ref = ref(b.ref);
  if (b.poses !== undefined) {
    if (!isObject(b.poses)) return bad('poses must be an object');
    for (const [key, p] of Object.entries(b.poses)) o.poses[key as PoseKey] = pose(key, p, k);
  }
  if (b.lines !== undefined) o.lines = lines(b.lines);
  if (b.kit !== undefined) o.kit = kit(b.kit);
  if (b.signature !== undefined) o.signature = signature(b.signature);
  if (walk) walked(o);
  return o;
}
/* Each AVIF a file carries, walked as unpack() and the validator walk it, and holding as many pictures
   as every pose that uses it says: a frame can't point past what's there. Once per AVIF. */
function walked(b: Buddy) {
  const held = new Map<string, number>();
  for (const [key, p] of Object.entries(b.poses) as [PoseKey, Pose][]) {
    if (!p.anim) continue;
    const name = `${key} animation`;
    let n = held.get(p.anim.src);
    if (n === undefined) {
      try { n = avifHeader(toBytes(p.anim.src.slice(p.anim.src.indexOf(',') + 1))).frames; }
      catch (e) { if (e instanceof AvifProblem) return bad(`${name} is not an animated AVIF this app can play: ${e.message}`); throw e; }
      held.set(p.anim.src, n);
    }
    if (n !== p.anim.n) bad(`${name} is not an animated AVIF this app can play: it says ${p.anim.n} pictures but holds ${n}`);
  }
}

export const newCharacter = () => 'c' + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);

/* A whole version above this app's is a newer app's file, and says so: the person can update. */
function envelope(text: string): Fields & { version: 1 | 2 | 3 | 4 } {
  if (typeof text !== 'string' || text.length > LIMIT.file) bad('too big');
  /* who made it and which version first: a newer app's file may have fields this one doesn't know */
  const v: unknown = JSON.parse(text);
  if (!isObject(v)) return bad('file must be an object');
  if (v.app !== 'desktop-buddies') bad('not a buddy file');
  if (v.version !== 1 && v.version !== 2 && v.version !== 3 && v.version !== 4) bad(Number.isSafeInteger(v.version) && (v.version as number) > VERSION ? 'newer version' : 'unknown version');
  return only(v, ['app', 'version', 'buddy'], 'file') as Fields & { version: 1 | 2 | 3 | 4 };
}

/* A checked buddy from a file's text. Throws if it isn't one. Version 1 files upgrade here. */
export function read(text: string, o: { walk?: boolean } = {}): Buddy {
  const d = envelope(text);
  const buddy = check(d.buddy, image, d.version >= 3 ? avif : null, d.version >= 3 && o.walk !== false, d.version >= 4);
  if (!buddy.character) { if (d.version >= 2) bad('no character'); buddy.character = newCharacter(); }
  return buddy;
}
/* The buddy as a file holds her: a frame of the AVIF is only its `at` and box (a preview `src` a page
   gave it in memory is never written), and a frame of its own is its `src` and box. */
function filed(b: Buddy): Buddy {
  const poses: Buddy['poses'] = {};
  for (const [key, p] of Object.entries(b.poses) as [PoseKey, Pose][]) {
    if (!p.anim) { poses[key] = p; continue; }
    const a = p.anim;
    poses[key] = { ...p, frames: p.frames.map((f, i) => {
      if (f.at === undefined) return { src: f.src, bb: f.bb };
      if (!Number.isInteger(f.at) || f.at < 0 || f.at >= a.n) bad(`${key} frame ${i + 1} is not part of its animation`);
      return { at: f.at, bb: f.bb } as unknown as Frame;
    }) };
  }
  return { ...b, poses };
}
/* Her as a file has her, as a plain object: what a store keeps, and what's compared with the disk. */
export const forFile = (b: Buddy): Buddy => versionOf(b) < 3 ? b : filed(b);
export function write(pet: Buddy & { id?: string }): string {
  const { id, ...buddy } = pet;
  const version = versionOf(buddy);
  return JSON.stringify({ app: 'desktop-buddies', version, buddy: version < 3 ? buddy : filed(buddy) });
}

/* What a buddy is saved as. Windows reads the part after the last dot, so only `.buddy` can have
   its own double-click. Older `.buddy.json` files still read the same. */
export const EXTENSION = 'buddy';
export function saveName(name?: string): string {
  const clean = (name || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/[. ]+$/, '').trim();
  return `${clean || 'buddy'}.${EXTENSION}`;
}

/* A buddy on disk: the same file, with each image pulled out beside it and `src` holding its
   name. A .buddy file stays one portable file; unpack and pack go between the two. */
export const MANIFEST = 'buddy.json';
export interface ImageFile { name: string; bytes: Uint8Array }
export interface Unpacked { manifest: string; images: ImageFile[] }

declare function atob(s: string): string;
declare function btoa(s: string): string;
const EXT = { png: 'png', webp: 'webp', jpeg: 'jpg', gif: 'gif' };
const MIME: Record<string, string> = { png: 'png', webp: 'webp', jpg: 'jpeg', gif: 'gif', avif: 'avif' };
const IMAGE_FILE = /^[a-z0-9_-]{1,80}\.(png|webp|jpg|gif)$/;
const AVIF_FILE = /^[a-z0-9_-]{1,80}\.avif$/;

function imageFile(v: unknown, what: string): string { if (typeof v !== 'string' || !IMAGE_FILE.test(v)) return bad(what + ' is not an image file'); return v; }
function avifFile(v: unknown, what: string): string { if (typeof v !== 'string' || !AVIF_FILE.test(v)) return bad(what + ' is not an animated AVIF file'); return v; }
function toBytes(data: string): Uint8Array {
  const bin = atob(data), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toData(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
/* Every picture in a buddy, named for where it is: each frame, or a pose's one animation in place of
   its frames. */
type Picture = [string, { src: string }, 'image' | 'anim'];
function frames(b: Buddy): Picture[] {
  const out: Picture[] = [['base', b.base, 'image']];
  for (const [key, p] of Object.entries(b.poses)) {
    if (p.anim) out.push([`${key}-anim`.toLowerCase(), p.anim, 'anim']);
    p.frames.forEach((f, i) => { if (f.at === undefined) out.push([`${key}-${i}`.toLowerCase(), f, 'image']); });
  }
  return out;
}

const copy = (b: Buddy): Buddy => JSON.parse(JSON.stringify(b)) as Buddy;

/* The format the bytes are, whatever a file declared. The native shell only serves these four,
   by the same signatures: anything else served from the library could load as a page. */
function format(b: Uint8Array): keyof typeof EXT | null {
  const has = (sig: string | number[], at = 0) => [...sig].every((c, i) => b[at + i] === (typeof c === 'string' ? c.charCodeAt(0) : c));
  if (has([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (has([0xff, 0xd8, 0xff])) return 'jpeg';
  if (has('GIF87a') || has('GIF89a')) return 'gif';
  if (has('RIFF') && has('WEBP', 8)) return 'webp';
  return null;
}

/* Refuses an image whose bytes aren't one of the four, and names each file for what it really is:
   a `.png` that's really webp is a fair upload. The same image used twice is one file. An animation
   must pass the AVIF header walk, so one too big to decode never reaches the library, and every pose
   that uses it must say the count it holds. A buddy with an animation (format 3, new, so nothing
   older is refused) is held to the validator's caps whole: every picture's header walked, and all of
   them, stills and animations, within CAPS.totalPixels. */
export function unpack(buddy: Buddy): Unpacked {
  const b = copy(buddy), names = new Map<string, string>(), images: ImageFile[] = [], heads = new Map<string, number>();
  const animated = Object.values(b.poses).some(p => p.anim);
  let pixels = 0;
  for (const [name, f, kind] of frames(b)) {
    let file = names.get(f.src);
    if (!file) {
      const bytes = toBytes(f.src.slice(f.src.indexOf(',') + 1));
      if (kind === 'anim') {
        let h;
        try { h = avifHeader(bytes); } catch (e) { if (e instanceof AvifProblem) return bad(`${name} is not an animated AVIF this app can play: ${e.message}`); throw e; }
        heads.set(f.src, h.frames);
        pixels += h.width * h.height * h.frames;
        file = `${name}.avif`;
      } else {
        const type = format(bytes);
        if (!type) return bad(name + ' is not a png, webp, jpeg or gif');
        if (animated) {
          try { const h = imageHeader(bytes); pixels += h.width * h.height * h.frames; }
          catch (e) { if (e instanceof Bad) return bad(`${name} is not a picture this app can read: ${e.message}`); throw e; }
        }
        file = `${name}.${EXT[type]}`;
      }
      names.set(f.src, file);
      images.push({ name: file, bytes });
    }
    /* the same AVIF in two poses is one file, and each pose's count is checked against it */
    if (kind === 'anim' && heads.get(f.src) !== (f as Anim).n) return bad(`${name} is not an animated AVIF this app can play: it says ${(f as Anim).n} pictures but holds ${heads.get(f.src)}`);
    f.src = file;
  }
  if (pixels > CAPS.totalPixels) return bad('too many pixels');
  return { manifest: write(b), images };
}
/* A checked buddy from a manifest, with `src` still the file names. */
export function readManifest(text: string): Buddy {
  const d = envelope(text), buddy = check(d.buddy, imageFile, d.version >= 3 ? avifFile : null, false, d.version >= 4);
  if (!buddy.character) bad('no character');
  return buddy;
}
/* The buddy as one portable thing again, every byte as it was. Throws if an image is missing. */
export function pack(manifest: string, image: (name: string) => Uint8Array | undefined): Buddy {
  const b = readManifest(manifest);
  for (const [, f] of frames(b)) {
    const bytes = image(f.src);
    if (!bytes) return bad('missing image ' + f.src);
    f.src = `data:image/${MIME[f.src.split('.').pop()!]};base64,${toData(bytes)}`;
  }
  return check(filed(b));
}
/* The image files a manifest's buddy names, once each. */
export const imageNames = (buddy: Buddy) => [...new Set(frames(buddy).map(([, f]) => f.src))];
/* The buddy with each image's name turned into a URL. */
export function located(buddy: Buddy, url: (name: string) => string): Buddy {
  const b = copy(buddy);
  for (const [, f] of frames(b)) f.src = url(f.src);
  return b;
}
