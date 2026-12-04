/* The Python the build remakes pictures with (SITE_PYTHON, or python3), and what its Pillow can read.
   Tests that build a buddy's pictures skip without WebP; those with animated AVIF, without AVIF. */
import { spawnSync } from 'node:child_process';

export const PYTHON = process.env.SITE_PYTHON || 'python3';
const has = feature => spawnSync(PYTHON, ['-c', `import sys\nfrom PIL import features\nsys.exit(0 if features.check('${feature}') else 1)`], { stdio: 'ignore' }).status === 0;
export const WEBP = has('webp');
export const AVIF = WEBP && has('avif');
