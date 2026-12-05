/* setup-art.py: the setup window's poses from a .buddy, on stand-in buddies drawn here with Pillow.
   Skips on a machine without Pillow, never on CI (site/tests/python.mjs). */
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe } from 'vitest';
import { PYTHON, withAvif, withPictures } from '../../../site/tests/python.mjs';

const SCRIPT = fileURLToPath(new URL('../../../apps/desktop/setup/setup-art.py', import.meta.url));

/* A stand-in buddy: walk, wave and happy, each `n` frames of a coloured box on a clear 200x300 picture,
   as PNG frames, or with `avif` as one animated AVIF the frames point into. */
function buddy(dir, { avif = false, faces = 'left', drop = null } = {}) {
  const code = `
import base64, io, json, sys
from PIL import Image
def pic(i, w=200, h=300):
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    im.paste((200, 40 * i % 255, 30, 255), (40 + i, 60, 140 + i, 290))
    return im
def url(im, kind):
    b = io.BytesIO(); im.save(b, kind); return f"data:image/{kind.lower()};base64," + base64.b64encode(b.getvalue()).decode()
poses = {}
for name, n in (("walk", 4), ("wave", 3), ("happy", 2)):
    if name == ${JSON.stringify(drop ?? "")}: continue
    bb = {"x0": 0.2, "y0": 0.2, "x1": 0.72, "y1": 0.97}
    if ${avif ? 'True' : 'False'}:
        ims = [pic(i) for i in range(n)]
        b = io.BytesIO(); ims[0].save(b, "AVIF", save_all=True, append_images=ims[1:], duration=100)
        poses[name] = {"fps": 10, "anim": {"src": "data:image/avif;base64," + base64.b64encode(b.getvalue()).decode(), "n": n},
                       "frames": [{"src": "", "bb": bb, "at": i} for i in [*range(n), 0]]}
    else:
        poses[name] = {"fps": 8, "frames": [{"src": url(pic(i), "PNG"), "bb": bb} for i in range(n)]}
doc = {"app": "desktop-buddies", "version": 3, "buddy": {"name": "Stand-in", "faces": ${JSON.stringify(faces)}, "base": {"src": "", "bb": {"x0": 0, "y0": 0, "x1": 1, "y1": 1}}, "poses": poses}}
open(sys.argv[1], "w").write(json.dumps(doc))
`;
  const file = path.join(dir, 'in.buddy');
  execFileSync(PYTHON, ['-c', code, file]);
  return file;
}
const run = (file, out, credit = 'A by B') => spawnSync(PYTHON, ['-I', SCRIPT, '--buddy', file, '--credit', credit, '--out', out], { encoding: 'utf8' });
const frames = (file) => Number(execFileSync(PYTHON, ['-c', 'import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1]); print(getattr(im, "n_frames", 1), im.size[0], im.size[1])', file], { encoding: 'utf8' }).trim().split(' ')[0]);
const size = (file) => execFileSync(PYTHON, ['-c', 'import sys\nfrom PIL import Image\nprint(*Image.open(sys.argv[1]).size)', file], { encoding: 'utf8' }).trim().split(' ').map(Number);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'setup-art-'));

describe('setup-art.py', () => {
  withPictures('writes walk, wave and happy as animated WebP and stills, cut to her box at 256 high, and art.json', () => {
    const dir = tmp();
    try {
      const out = path.join(dir, 'art');
      const r = run(buddy(dir), out);
      assert.equal(r.status, 0, r.stderr);
      const art = JSON.parse(fs.readFileSync(path.join(out, 'art.json'), 'utf8'));
      assert.deepEqual(art, { name: 'Stand-in', credit: 'A by B', faces: 'left', poses: {
        walk: { file: 'walk.webp', still: 'walk-still.webp' }, wave: { file: 'wave.webp', still: 'wave-still.webp' }, happy: { file: 'happy.webp', still: 'happy-still.webp' } } });
      assert.deepEqual(fs.readdirSync(out).sort(), ['art.json', 'happy-still.webp', 'happy.webp', 'walk-still.webp', 'walk.webp', 'wave-still.webp', 'wave.webp']);
      assert.equal(frames(path.join(out, 'walk.webp')), 4);
      assert.equal(frames(path.join(out, 'happy.webp')), 2);
      /* her box is 0.2..0.72 of 200 wide, 0.2..0.97 of 300 high: 104x231, scaled to 256 high */
      assert.deepEqual(size(path.join(out, 'walk.webp')), [115, 256]);
      assert.deepEqual(size(path.join(out, 'wave-still.webp')), [115, 256]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  withAvif('reads a pose\'s animated AVIF through its frames\' `at`', () => {
    const dir = tmp();
    try {
      const out = path.join(dir, 'art');
      const r = run(buddy(dir, { avif: true, faces: 'right' }), out);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(frames(path.join(out, 'walk.webp')), 5, 'every frame, the first one twice');
      assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'art.json'), 'utf8')).faces, 'right');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  withPictures('refuses a buddy without one of the poses, a file that isn\'t one, and a long credit', () => {
    const dir = tmp();
    try {
      let r = run(buddy(dir, { drop: 'wave' }), path.join(dir, 'a'));
      assert.notEqual(r.status, 0); assert.match(r.stderr, /has no wave pose/);
      fs.writeFileSync(path.join(dir, 'x.buddy'), JSON.stringify({ app: 'something else', buddy: {} }));
      r = run(path.join(dir, 'x.buddy'), path.join(dir, 'b'));
      assert.notEqual(r.status, 0); assert.match(r.stderr, /isn't a Desktop Buddies file/);
      r = run(buddy(dir), path.join(dir, 'c'), 'x'.repeat(81));
      assert.notEqual(r.status, 0); assert.match(r.stderr, /one short line/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
