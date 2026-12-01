/* Stands in for maker.js in the browser check: the real page logic and the real page environment,
   with the Maker put where the check can reach it. A check may name its own encoder for Make smaller
   (window.__ENCODER_SPEC__), pinned to its own files, in place of the app's; and it can read a picture
   as Make smaller reads it (window.__pixels). */
import { pageIO } from '../../src/maker-env';
import { mountMaker } from '../../src/maker-page';
import { createEncoder, type EncoderSpec, type Pool } from '../../src/encoder';
import { encoderIO, smallerDeps } from '../../src/smaller-env';
import { createMakerView } from '@buddies/maker-view';
import { createDecoder } from '@buddies/view/anim';

const io = pageIO(createMakerView), spec = (window as { __ENCODER_SPEC__?: EncoderSpec }).__ENCODER_SPEC__;
if (spec && io.smaller) io.smaller = { ...io.smaller, encoder: createEncoder(encoderIO(io.shell), spec) };
Object.assign(window, {
  M: mountMaker(io),
  __pixels: async (src: string) => { const p = await smallerDeps({} as Pool, createDecoder()).pixels(src, new AbortController().signal); return { width: p.width, height: p.height, data: [...p.data] }; }
});
