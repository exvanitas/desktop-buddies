/* What fixtures/ramp.avif holds, and a check of a decode of it in a real page: 8 pictures of 64 x 48,
   picture i filled with RAMP_COLOURS[i], alpha rising by column from 0 at the left to 255 at the right.
   Quality 90 and 4:2:0, so a decode lands within TOLERANCE of each. make-ramp.py makes the file. */
export const RAMP = { width: 64, height: 48, frames: 8 };
export const RAMP_COLOURS: [number, number, number][] = [[230, 40, 40], [40, 200, 60], [40, 80, 230], [240, 200, 30], [200, 40, 220], [30, 200, 210], [250, 130, 20], [128, 128, 128]];
export const TOLERANCE = 14;

/* Each picture read back through a canvas: its colour where it's opaque, and its alpha at both ends
   and the middle. `ok` only if all of them are within the tolerance. */
export function checkRamp(pics: CanvasImageSource[], size = (p: CanvasImageSource) => p as unknown as { width: number; height: number }) {
  const out: { i: number; rgb: number[]; alpha: number[] }[] = [];
  let ok = pics.length === RAMP.frames;
  pics.forEach((p, i) => {
    const { width, height } = size(p);
    const c = document.createElement('canvas'); c.width = RAMP.width; c.height = RAMP.height;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(p, 0, 0);
    const px = (col: number) => [...x.getImageData(col, 24, 1, 1).data];
    const right = px(63), alpha = [px(0)[3]!, px(32)[3]!, right[3]!];
    const want = RAMP_COLOURS[i]!, midAlpha = Math.round(32 * 255 / 63);
    const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE;
    ok &&= width === RAMP.width && height === RAMP.height && want.every((v, k) => near(right[k]!, v)) && near(alpha[0]!, 0) && near(alpha[1]!, midAlpha) && near(alpha[2]!, 255);
    out.push({ i, rgb: right.slice(0, 3), alpha });
  });
  return { ok, pictures: out };
}
