/* What a .buddy may weigh, on top of the reader's own LIMIT: what validate-buddy checks of every
   picture, and what unpack() checks of a buddy with an AVIF pose. */
import { AVIF_CAPS } from './avif';

export const CAPS = {
  /* bytes on disk, checked before anything is parsed */
  file: 64e6, /* LIMIT.file */
  /* JSON nesting; a real file goes 6 deep */
  depth: 16,
  /* decoded width or height of any image */
  side: 2048,
  /* frames in one animated GIF, WebP, APNG or AVIF */
  animFrames: 120,
  /* width x height x frames of one image */
  imagePixels: 2048 * 2048 * 4,
  /* the same for a pose's animated AVIF (format 3), which is decoded whole when the pose plays */
  avifPixels: AVIF_CAPS.pixels,
  /* the same, summed over every distinct image in the file */
  totalPixels: 2048 * 2048 * 128,
  /* chunks, markers or blocks walked in one image */
  segments: 65536
};
export type Caps = typeof CAPS;
