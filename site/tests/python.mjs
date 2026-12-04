/* The Python the build remakes pictures with (SITE_PYTHON, or python3), and what its Pillow can read.
   On a developer's machine, tests that make pictures skip without WebP, and those with animated AVIF
   without AVIF. With CI set they never skip: a Python that can't do both fails the run here. */
import { spawnSync } from 'node:child_process';
import { it } from 'vitest';

export const PYTHON = process.env.SITE_PYTHON || 'python3';
const has = feature => spawnSync(PYTHON, ['-c', `import sys\nfrom PIL import features\nsys.exit(0 if features.check('${feature}') else 1)`], { stdio: 'ignore' }).status === 0;
export const WEBP = has('webp');
export const AVIF = WEBP && has('avif');
export const STRICT = Boolean(process.env.CI);
if (STRICT && !AVIF) throw new Error(`CI: ${PYTHON} has no Pillow with ${WEBP ? 'AVIF' : 'WebP'}; the site's picture tests need both (SITE_PYTHON)`);

/* A test that remakes pictures takes seconds, more on a busy machine: it alone gets this long. */
export const REENCODE_MS = 120000;
export const withPictures = (name, fn) => it.skipIf(!WEBP && !STRICT)(name, fn, REENCODE_MS);
export const withAvif = (name, fn) => it.skipIf(!AVIF && !STRICT)(name, fn, REENCODE_MS);
/* one that runs the remaking process, whatever its Python can read */
export const runsPython = (name, fn) => it(name, fn, REENCODE_MS);
