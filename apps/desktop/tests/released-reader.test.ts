/* A format 4 buddy (one with a blink) in the last release: 1.0.1's own reader and its own words, taken
   from the release's tag, say she was made with a newer Desktop Buddies, rather than crashing or half
   reading her. Needs the git history with tags (CI checks out with fetch-depth 0); without it, skipped. */
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { read, write, type Buddy } from '@buddies/buddy-file';
import { afterAll, test } from 'vitest';

const RELEASE = 'v1.0.1';
const ROOT = new URL('../../../', import.meta.url).pathname;
const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const tagged = (() => { try { git('rev-parse', '--verify', '--quiet', `${RELEASE}^{commit}`); return true; } catch { return false; } })();

/* the release's reader and its failure words, as files outside the repo; its words import the reader */
const dir = tagged ? fs.mkdtempSync(path.join(os.tmpdir(), 'released-reader-')) : '';
afterAll(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
function released() {
  const files = git('ls-tree', '--name-only', RELEASE, 'packages/buddy-file/src/').trim().split('\n');
  fs.mkdirSync(path.join(dir, 'buddy-file'));
  for (const f of files) fs.writeFileSync(path.join(dir, 'buddy-file', path.basename(f)), git('show', `${RELEASE}:${f}`));
  const words = git('show', `${RELEASE}:apps/desktop/src/failures.ts`);
  assert.ok(words.includes("from '@buddies/buddy-file'"));
  fs.writeFileSync(path.join(dir, 'failures.ts'), words.replace("from '@buddies/buddy-file'", "from './buddy-file/index'"));
  return { reader: path.join(dir, 'buddy-file', 'index.ts'), failures: path.join(dir, 'failures.ts') };
}

const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=';
const box = { x0: 0, y0: 0, x1: 1, y1: 1 };
const blinking: Buddy = { character: 'c4', name: 'Rumi', base: { src: IMG, bb: box }, poses: { watch_cursor: { frames: [{ src: IMG, bb: box }, { src: IMG, bb: box }], fps: 10, blink: [1] } } };

test.skipIf(!tagged)(`${RELEASE} opening a buddy with a blink says she was made with a newer Desktop Buddies`, async () => {
  const text = write(blinking);
  assert.strictEqual(JSON.parse(text).version, 4);
  assert.deepStrictEqual(read(text).poses.watch_cursor!.blink, [1], 'this version reads her');
  const at = released();
  const old = await import(at.reader), words = await import(at.failures);
  assert.strictEqual(old.VERSION, 3, `${RELEASE}'s reader`);
  let why = '';
  try { old.read(text); } catch (e) { why = words.reason(e); }
  assert.strictEqual(why, 'newer version');
  const said = words.badFile('Rumi.buddy', why);
  assert.deepStrictEqual([said.why, said.fix], ['She was made with a newer Desktop Buddies.', 'Update Desktop Buddies to open her.']);
  /* the same buddy written without her blink is a version 2 file that release opens */
  const plain = write({ ...blinking, poses: { watch_cursor: { ...blinking.poses.watch_cursor!, blink: undefined } } });
  assert.strictEqual(JSON.parse(plain).version, 2);
  assert.strictEqual(old.read(plain).name, 'Rumi');
});
