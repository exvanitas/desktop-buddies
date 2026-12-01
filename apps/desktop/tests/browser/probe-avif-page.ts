/* The format 3 decode in a real browser: probe-avif.mjs builds this into a page and runs each case.
   Our test animation, decoded by the browser's own ImageDecoder; a decode that fails what it should;
   one decode at a time; the view drawing its frames on a canvas, and saying which it couldn't; the
   cache's budget. The same decode check runs in WebView2
   on the Windows runner, in shell-check/manager-probe.ts. */
import type { Frame, Input, PetFrame } from '@buddies/engine';
import { createView } from '@buddies/view';
import { avifPictures, canDecodeAvif, createAvifCache, createDecoder, decodeAvif } from '@buddies/view/anim';
import { RAMP_COLOURS, checkRamp } from '@buddies/test-support/ramp';
import { avif as built } from '../../../../packages/buddy-file/tests/avif-make';

const ramp = async () => new Uint8Array(await (await fetch('/ramp.avif')).arrayBuffer());
const pet = (src: string): PetFrame => ({
  id: 'a', size: '64px', src, origin: '32px 64px', body: 'none', grab: false, off: false, stage: '1 walk walk 1', parts: null,
  box: { l: 0, t: 0, size: 64, ox: 32, oy: 64 }, tf: 'translate(0px,0px)',
  bubble: { text: '', hidden: true, pop: 0, below: false, tf: null, at: null }, tag: { text: '', hidden: true, tf: null }
} as PetFrame);
const frame = (src: string): Frame => ({ pets: [pet(src)], fx: [] });
/* a whole decode, its pictures let go: whether it played, and why not */
async function tries(bytes: Uint8Array, ms?: number, decode = decodeAvif) {
  try { const all = await decode(bytes, ms); for (const b of all) b.close(); return { ok: true }; }
  catch (e) { return { ok: false, why: e instanceof Error ? e.message : String(e) }; }
}
const until = async (f: () => boolean, ms = 3000) => { const t = performance.now(); while (!f() && performance.now() - t < ms) await new Promise(r => setTimeout(r, 10)); return f(); };

export const CASES: Record<string, () => Promise<unknown>> = {
  async supported() { return { ok: await canDecodeAvif() }; },
  async decode() {
    const t = performance.now(), pics = await decodeAvif(await ramp());
    const ms = performance.now() - t, r = checkRamp(pics);
    for (const p of pics) p.close();
    return { ...r, ms: Math.round(ms) };
  },
  async plays() { return tries(await ramp()); },
  /* the page's decoder: three at once, run one at a time, a failure between them stopping nothing,
     and nothing written to the page's storage */
  async one_at_a_time() {
    localStorage.clear();
    let now = 0, most = 0;
    const decode = createDecoder((async (b, ms, each, signal) => { most = Math.max(most, ++now); try { return await decodeAvif(b, ms, each, signal); } finally { now--; } }) as typeof decodeAvif);
    const b = await ramp();
    const r = await Promise.all([tries(b, undefined, decode), tries(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), undefined, decode), tries(b, undefined, decode)]);
    return { most, played: r.map(x => x.ok), stored: localStorage.length };
  },
  /* the Maker's previews: each picture as a WebP data URL, which loads back as the same picture */
  async maker_pictures() {
    const urls = await avifPictures(await ramp());
    const imgs = await Promise.all(urls.map(u => new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = u; })));
    return { ...checkRamp(imgs, i => ({ width: (i as HTMLImageElement).naturalWidth, height: (i as HTMLImageElement).naturalHeight })), webp: urls.every(u => u.startsWith('data:image/webp;base64,')) };
  },
  async refuses() {
    const b = await ramp();
    return {
      cut: await tries(b.subarray(0, b.length - 40)),
      wide: await tries(built({ width: 4096, height: 8, frames: 2 })),
      lying: await tries(built({ width: 64, height: 48, frames: 2 })), /* its boxes are right; its pictures are no AV1 at all */
      png: await tries(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
    };
  },
  async too_slow() { return tries(await ramp(), 0); },
  /* a pose the view can't draw: said once, by its name, and blank, not a wrong picture */
  async view_fails() {
    const root = document.createElement('div'); document.body.replaceChildren(root);
    const input = { down() {}, move() {}, up() {}, enter() {}, leave() {}, pointer() {} } as unknown as Input;
    const broken: string[] = [];
    const view = createView({ root, input, viewport: { x: 0, y: 0, scale: 1, w: 800, h: 600 }, avif: async () => built({ width: 64, height: 48, frames: 2 }), broken: src => { broken.push(src); } });
    view.apply(frame('bad.avif#0'));
    await until(() => broken.length > 0);
    view.apply(frame('bad.avif#1')); await new Promise(r => setTimeout(r, 50));
    return { broken, picture: !!view.picture('bad.avif#0') };
  },
  async view_draws() {
    const root = document.createElement('div'); document.body.replaceChildren(root);
    const input = { down() {}, move() {}, up() {}, enter() {}, leave() {}, pointer() {} } as unknown as Input;
    let loads = 0;
    const view = createView({ root, input, viewport: { x: 0, y: 0, scale: 1, w: 800, h: 600 }, avif: async () => { loads++; return ramp(); } });
    const out: { at: number; rgb: number[]; alpha: number }[] = [];
    for (const at of [3, 5, 0, 7]) {
      view.apply(frame(`r.avif#${at}`));
      await until(() => !!view.picture(`r.avif#${at}`));
      view.apply(frame(`r.avif#${at}`));
      const c = root.querySelector('canvas')!, d = c.getContext('2d')!.getImageData(63, 24, 1, 1).data;
      out.push({ at, rgb: [d[0]!, d[1]!, d[2]!], alpha: d[3]! });
    }
    const near = (a: number, b: number) => Math.abs(a - b) <= 14;
    const ok = loads === 1 && out.every(o => RAMP_COLOURS[o.at]!.every((v, k) => near(o.rgb[k]!, v)) && near(o.alpha, 255)) && root.querySelector('img')!.hidden;
    return { ok, loads, out };
  },
  async cache_budget() {
    /* one picture of the ramp is 64 x 48 x 4 bytes; a budget of 12 holds one pose and a half */
    const b = await ramp(), cache = createAvifCache(async () => b, { budget: 64 * 48 * 4 * 12 });
    cache.get('a.avif', 0); await until(() => !!cache.get('a.avif', 7));
    cache.pin(new Set(['a.avif']));
    cache.get('b.avif', 0); await until(() => !!cache.get('b.avif', 7));
    await new Promise(r => setTimeout(r, 50));
    /* b, done and off show, went the moment it was done; a stayed, on show */
    const one = [cache.has('a.avif'), cache.has('b.avif'), cache.bytes];
    cache.pin(new Set(['b.avif']));
    cache.get('b.avif', 0); await until(() => !!cache.get('b.avif', 7));
    await new Promise(r => setTimeout(r, 50));
    return { one, two: [cache.has('a.avif'), cache.has('b.avif'), cache.bytes] };
  }
};
