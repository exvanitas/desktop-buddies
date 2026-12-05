import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/* The setup window's page (setup/ui), into dist/setup, which installer.py hands to the setup's build
   (apps/desktop/setup). Fonts stay files, never inlined, and their licences go beside them. */
const fonts = resolve(__dirname, '../../packages/peel/fonts');
const licences: Plugin = {
  name: 'font-licences',
  generateBundle() {
    for (const f of ['dynapuff-OFL.txt', 'lexend-OFL.txt']) this.emitFile({ type: 'asset', fileName: `fonts/${f}`, source: readFileSync(resolve(fonts, f)) });
  }
};

export default defineConfig({
  root: resolve(__dirname, 'setup/ui'),
  base: './',
  publicDir: false,
  plugins: [licences],
  build: {
    outDir: resolve(__dirname, 'dist/setup'),
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: false,
    target: 'es2022'
  }
});
