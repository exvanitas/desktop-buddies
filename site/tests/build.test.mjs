import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildSite, colourKnobs, csp, docLink, DOCS, fileRules, gaId, heldFrame, poseSlots, publishBuddy, withColours } from '../build.mjs';
import { runsPython, withAvif, withPictures } from './python.mjs';
import { render, slug } from '../md.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-test-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);

describe('md', () => {
  it('reads what the docs use', () => {
    const html = render('# Title\n\nA **bold** and *soft* line with `code <b>` and [a link](x.md#y).\n\n- one\n- two\n  - under\n\n| A | B |\n|---|--:|\n| 1 | 2 |\n\n```\n<script>\n```\n');
    expect(html).toContain('<h1 id="title">Title</h1>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>soft</em>');
    expect(html).toContain('<code>code &lt;b&gt;</code>');
    expect(html).toContain('<a href="x.md#y">a link</a>');
    expect(html).toMatch(/<li>two\n<ul>\n<li>under<\/li>/);
    expect(html).toContain('<td class="right">2</td>');
    expect(html).toContain('<pre><code>&lt;script&gt;</code></pre>');
  });
  it('never passes HTML through, in text or in a link', () => {
    const html = render('<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y]("><script>)');
    expect(html).not.toMatch(/<img|<script/);
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('javascript:');
  });
  it('makes GitHub anchors, numbered when repeated', () => {
    expect(slug('Reply slots')).toBe('reply-slots');
    expect(slug('`list`, `act` and `say`!')).toBe('list-act-and-say');
    expect(render('## A\n## A')).toContain('id="a-1"');
  });
});

describe('links in docs', () => {
  it('go to the doc pages, the start, or GitHub', () => {
    expect(docLink('docs/install.md', 'local-api.md#limits')).toBe('/docs/local-api/#limits');
    expect(docLink('README.md', 'PRIVACY.md')).toBe('/docs/privacy/');
    expect(docLink('docs/maker.md', '../PRIVACY.md')).toBe('/docs/privacy/');
    expect(docLink('docs/local-api.md', '../tools/mcp/README.md')).toBe('https://github.com/exvanitas/desktop-buddies/blob/main/tools/mcp/README.md');
    expect(docLink('docs/local-api.md', '../tools/mcp')).toBe('https://github.com/exvanitas/desktop-buddies/tree/main/tools/mcp');
    expect(docLink('docs/install.md', 'https://example.com/a')).toBe('https://example.com/a');
    expect(docLink('docs/install.md', '#here')).toBe('#here');
  });
  it('every doc on the site is in the repo', () => {
    for (const d of DOCS) expect(fs.existsSync(path.join(import.meta.dirname, '..', '..', d.file)), d.file).toBe(true);
  });
});

describe('policy', () => {
  it('allows only the site itself without analytics', () => {
    const p = csp();
    expect(p).toContain("default-src 'none'");
    expect(p).not.toMatch(/https:|unsafe|data:|blob:/);
  });
  it('adds Google only with an ID, and refuses anything else', () => {
    expect(gaId('')).toBe('');
    expect(gaId('G-ABC1234')).toBe('G-ABC1234');
    expect(() => gaId('UA-1-1')).toThrow();
    expect(() => gaId("G-1234567'; alert(1)")).toThrow();
    expect(csp(['x'], true)).toContain('https://www.googletagmanager.com');
  });
});

describe('the build', () => {
  it('without art or analytics: every page, no request off the site, no dashes for pauses', async () => {
    const out = path.join(tmp, 'plain');
    const r = await buildSite({ out, version: '9.8.7', ga: '' });
    expect(r.buddy).toBe(false);
    const pages = walk(out).filter(f => f.endsWith('.html'));
    expect(pages.length).toBe(5 + DOCS.length);
    for (const f of pages) {
      const html = fs.readFileSync(f, 'utf8');
      expect(html, f).toContain('http-equiv="Content-Security-Policy"');
      expect(html, f).not.toMatch(/<script>|googletagmanager|style="/);
      expect(html, f).toContain('og:image');
      expect(html, f).not.toMatch(/\u2014|\u2013/);
      /* one look: the taskbar on every page, and no page asks for the reader's dark or light */
      expect(html, f).toContain('<nav class="taskbar"');
      expect(html, f).not.toMatch(/data-theme|data-palette/);
    }
    expect(read(out, 'base.css')).not.toMatch(/prefers-color-scheme/);
    expect(read(out, 'index.html')).toContain('<meta name="theme-color" content="#ecb89a">');
    /* the taskbar marks the docs as where you are on a docs page, and nothing on the landing page */
    expect(read(out, 'docs/install/index.html').match(/<nav class="taskbar"[\s\S]*?<\/nav>/)[0].match(/aria-current/g)).toHaveLength(1);
    expect(read(out, 'index.html').match(/<nav class="taskbar"[\s\S]*?<\/nav>/)[0]).not.toContain('aria-current');
    const index = read(out, 'index.html');
    expect(index).toContain('releases/download/v9.8.7/desktop-buddies-9.8.7-setup-x64.exe');
    /* the privacy line matches the README's: nothing on its own, and the one download is on a click */
    expect(index).toContain('sends nothing on its own. Its one download is an AVIF encoder, fetched only when you click Make smaller.');
    expect(read(out, 'privacy/index.html')).toContain('fetched only when you click Make smaller');
    /* Rumi is "by Eslezer"; "drawn by" is only for the logo, banner and tray icons */
    expect(index).not.toMatch(/Rumi<\/b> is the mascot, drawn by/);
    expect(index).not.toContain('stage.js');
    expect(read(out, 'privacy/index.html')).toContain('no analytics');
    expect(read(out, 'sitemap.xml')).toContain('<loc>https://buddies.exvanitas.ai/docs/local-api/</loc>');
    expect(read(out, 'robots.txt')).toContain('Sitemap: https://buddies.exvanitas.ai/sitemap.xml');
    expect(read(out, '.htaccess')).toContain('https://buddies.exvanitas.ai%{REQUEST_URI}');
    for (const f of ['og.png', 'favicon.ico', 'favicon-32.png', 'apple-touch-icon.png', 'fonts/lexend.woff2', 'fonts/lexend-OFL.txt']) expect(fs.existsSync(path.join(out, f)), f).toBe(true);
  });
  it('with an ID: the analytics script by hash, the footer line and the privacy controls', async () => {
    const out = path.join(tmp, 'ga');
    await buildSite({ out, version: '1.0.1', ga: 'G-TEST1234' });
    const index = read(out, 'index.html');
    expect(index).toContain("'G-TEST1234'");
    expect(index).toMatch(/script-src 'self' 'sha256-[^']+' https:\/\/www\.googletagmanager\.com/);
    expect(index).toContain('counts visits with Google Analytics');
    expect(read(out, 'privacy/index.html')).toContain('data-analytics="no"');
  });
  it('refuses an origin that is not https on a plain host', async () => {
    await expect(buildSite({ out: path.join(tmp, 'x'), origin: 'http://example.com' })).rejects.toThrow();
    await expect(buildSite({ out: path.join(tmp, 'x'), host: 'example.com/x' })).rejects.toThrow();
    await expect(buildSite({ out: path.join(tmp, 'x'), host: 'example.com:8080' })).rejects.toThrow();
  });
  it('has one layout, and refuses a --layout', async () => {
    await expect(buildSite({ out: path.join(tmp, 'x'), layout: 'b' })).rejects.toThrow(/one layout/);
  });
  it('follows its host: canonical links, og:url, the sitemap, robots.txt and the https redirect', async () => {
    const out = path.join(tmp, 'host');
    await buildSite({ out, host: 'desktopbuddies.exvanitas.ai', version: '1.0.1', ga: '' });
    const other = /(?<![a-z])buddies\.exvanitas\.ai/;
    for (const f of walk(out).filter(f => /\.(html|xml|txt)$|\.htaccess$/.test(f))) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(other);
    const doc = read(out, 'docs/install/index.html');
    expect(doc).toContain('<link rel="canonical" href="https://desktopbuddies.exvanitas.ai/docs/install/">');
    expect(doc).toContain('<meta property="og:url" content="https://desktopbuddies.exvanitas.ai/docs/install/">');
    expect(doc).toContain('<meta property="og:image" content="https://desktopbuddies.exvanitas.ai/og.png">');
    /* the CSP names no host of its own, so it follows the page's */
    expect(doc).toMatch(/script-src 'self';/);
    expect(read(out, 'sitemap.xml')).toContain('<loc>https://desktopbuddies.exvanitas.ai/</loc>');
    expect(read(out, 'robots.txt')).toContain('Sitemap: https://desktopbuddies.exvanitas.ai/sitemap.xml');
    expect(read(out, '.htaccess')).toContain('RewriteRule ^ https://desktopbuddies.exvanitas.ai%{REQUEST_URI}');
  });
});

describe('a buddy as the site\'s files', () => {
  const SAMPLE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'packages/test-support/fixtures/sample.json'), 'utf8'));
  const png = SAMPLE.buddy.base.src;
  withPictures('remakes each picture once, by hash, as WebP, and leaves the prompt kit out', async () => {
    const dir = path.join(tmp, 'buddy');
    const file = { app: 'desktop-buddies', version: 2, buddy: { name: 'T', kit: { appearance: 'x' }, base: { src: png, bb: {} }, poses: { walk: { frames: [{ src: png, bb: {} }, { src: png, bb: {} }] } } } };
    const r = publishBuddy(JSON.stringify(file), dir, '/buddy/t', await fileRules());
    expect(r.pictures).toBe(1);
    const json = JSON.parse(read(dir, 'buddy.json'));
    expect(json.kit).toBeUndefined();
    expect(json.base.src).toMatch(/^\/buddy\/t\/[0-9a-f]{16}\.webp$/);
    expect(json.poses.walk.frames[1].src).toBe(json.base.src);
    expect(fs.readFileSync(path.join(dir, path.basename(json.base.src))).subarray(8, 12).toString()).toBe('WEBP');
  });
  it('refuses a file that is not a buddy, or a picture that is not an image', async () => {
    const rules = await fileRules();
    expect(() => publishBuddy('{"app":"x"}', path.join(tmp, 'b2'), '/b', rules)).toThrow(/not a Desktop Buddies file/);
    const bad = { app: 'desktop-buddies', version: 2, buddy: { base: { src: 'data:image/svg+xml;base64,PHN2Zz4=' }, poses: {} } };
    expect(() => publishBuddy(JSON.stringify(bad), path.join(tmp, 'b3'), '/b', rules)).toThrow(/known image/);
    expect(() => publishBuddy(JSON.stringify(bad), path.join(tmp, 'b4'), '/b')).toThrow(/rules/);
  });
});

describe('the colours', () => {
  const css = fs.readFileSync(path.join(import.meta.dirname, '..', 'pages', 'base.css'), 'utf8');
  it('are named at the top of base.css', () => {
    const k = colourKnobs(css);
    for (const n of ['wall', 'wall-lines', 'window', 'window-bar', 'window-edge', 'taskbar', 'accent', 'ink', 'link']) expect(k[n], n).toBeTruthy();
    expect(k.wall).toBe('#ecb89a');
  });
  it('take other values for a review copy, and only colours', () => {
    const out = withColours(css, { wall: '#f26c24', 'window-shadow': '20, 10, 5', taskbar: 'rgba(0, 0, 0, .8)' });
    expect(colourKnobs(out)).toMatchObject({ wall: '#f26c24', 'window-shadow': '20, 10, 5', taskbar: 'rgba(0, 0, 0, .8)', window: '#fffaf2' });
    expect(out.length - css.length).toBeLessThan(10);
    expect(() => withColours(css, { walls: '#fff' })).toThrow(/no colour/);
    expect(() => withColours(css, { wall: 'red; } body { display: none' })).toThrow(/not a colour/);
    expect(() => withColours(css, { wall: 'url(https://x)' })).toThrow(/not a colour/);
  });
  it('reach the built CSS and the browser bar', async () => {
    const out = path.join(tmp, 'wall');
    await buildSite({ out, version: '1.0.1', ga: '', colours: { wall: '#f26c24' } });
    expect(colourKnobs(read(out, 'base.css')).wall).toBe('#f26c24');
    expect(read(out, 'docs/index.html')).toContain('<meta name="theme-color" content="#f26c24">');
  });
});

describe('Rumi on the page, or not', () => {
  /* a clean buddy, through the app's checks like any the site publishes: the repo's sample, as Rumi, with
     a gallery record that pins her, as the repo's own record pins the real one */
  const art = path.join(tmp, 'art');
  fs.mkdirSync(art, { recursive: true });
  const file = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'packages/test-support/fixtures/sample.json'), 'utf8'));
  file.buddy.name = 'Rumi';
  const bytes = Buffer.from(JSON.stringify(file));
  fs.writeFileSync(path.join(art, 'rumi.buddy'), bytes);
  const gallery = [{
    slug: 'rumi', name: 'Rumi', file: 'rumi.buddy', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    artist: { name: 'Someone' }, licence: 'all-rights-reserved', artNotMine: false, about: 'A test buddy.', pose: 'wave', added: '2026-12-04'
  }];
  withPictures('with her: her picture in her window and the stage script', async () => {
    const out = path.join(tmp, 'rumi');
    const r = await buildSite({ out, art, version: '1.0.1', ga: '', noStage: true, gallery });
    expect(r.buddy).toBe(true);
    const index = read(out, 'index.html');
    expect(index).toMatch(/<img class="pose pose-wave" src="\/gallery\/rumi\/art\/[0-9a-f]{16}\.webp" width="\d+" height="\d+" alt="Rumi waving"/);
    expect(index).toContain('data-buddy="/gallery/rumi/art/buddy.json"');
    expect(index).toContain('src="/stage.js"');
    /* the hero's top is the page's top: not ground, or she stands there half off the screen */
    expect(index).toMatch(/<article class="win hero" data-surface="hero" data-cut="top">/);
  });
  it('--no-rumi: no buddy, no pictures of her, and her download stays', async () => {
    const out = path.join(tmp, 'no-rumi');
    const r = await buildSite({ out, art, rumi: false, version: '1.0.1', ga: '', gallery });
    expect(r.buddy).toBe(false);
    expect(r.gallery).toEqual([]);
    expect(fs.existsSync(path.join(out, 'gallery/rumi'))).toBe(false);
    expect(fs.existsSync(path.join(out, 'stage.js'))).toBe(false);
    const index = read(out, 'index.html');
    expect(index).not.toMatch(/\/gallery\/rumi\/|class="pose"|stage\.js|landing\.js|the one on this page/);
    expect(index).toContain('data-buddy=""');
    expect(index).toContain('releases/download/v1.1.0/Rumi.buddy');
  });
});

describe('stills of her poses', () => {
  const avif = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'two.avif'));
  const png = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'packages/test-support/fixtures/sample.json'), 'utf8')).buddy.base.src;
  const file = { app: 'desktop-buddies', version: 3, buddy: { name: 'T', base: { src: png, bb: {} }, poses: {
    wave: { frames: [{ at: 1, bb: { x0: 0.5, y0: 0, x1: 1, y1: 1 } }], anim: { src: 'data:image/avif;base64,' + avif.toString('base64'), n: 2 } },
    run: { frames: [{ src: png, bb: {} }] }
  } } };
  it('picks the frame a pose holds, not the move into it', () => {
    const at = list => heldFrame(list.map(n => ({ at: n }))).at;
    expect(at([0, 1, 1, 1, 2, 3, 3, 0])).toBe(1);
    expect(at([0, 1, 2, 3, 4])).toBe(2);
    expect(heldFrame([{ src: 'a' }, { src: 'b' }, { src: 'b' }]).src).toBe('b');
  });
  it('reads the slots a page has', () => {
    expect(poseSlots('<p>{{pose:wave}}{{pose:sit}}{{pose:wave}}{{rumi}}</p>')).toEqual(['wave', 'sit']);
  });
  withPictures('a picture frame\'s still is that picture, made once, and a pose she lacks is left out', async () => {
    const plain = structuredClone(file); delete plain.buddy.poses.wave; plain.version = 2;
    const dir = path.join(tmp, 'stills-plain');
    const { buddy, stills } = publishBuddy(JSON.stringify(plain), dir, '/b', await fileRules(), { stills: ['run', 'sit', 'stand'] });
    expect(Object.keys(stills).sort()).toEqual(['run', 'stand']);
    expect(stills.run.src).toMatch(/^\/b\/[0-9a-f]{16}\.webp$/);
    /* no second download: the still is the frame the stage plays, and her main image */
    expect(stills.run.src).toBe(buddy.poses.run.frames[0].src);
    expect(stills.stand.src).toBe(buddy.base.src);
    expect(fs.readdirSync(dir).sort()).toEqual([path.basename(stills.run.src), 'buddy.json']);
  });
  runsPython('says how to fix it when this Python can\'t do it', async () => {
    expect(() => publishBuddy(JSON.stringify(file), path.join(tmp, 'stills-none'), '/b', null)).toThrow(/rules/);
    const rules = await fileRules();
    expect(() => publishBuddy(JSON.stringify(file), path.join(tmp, 'stills-none'), '/b', rules, { stills: ['wave'], python: 'false' })).toThrow(/SITE_PYTHON to a Python with Pillow 11\.3 or later/);
  });
  withAvif('takes frame `at` out of an animated AVIF, cropped to her box, and writes the animation again with only the frames she uses', async () => {
    const dir = path.join(tmp, 'stills-avif'), rules = await fileRules();
    const { buddy, stills } = publishBuddy(JSON.stringify(file), dir, '/b', rules, { stills: ['wave'] });
    expect(stills.wave).toMatchObject({ w: 10, h: 10 });
    expect(stills.wave.src).toMatch(/^\/b\/[0-9a-f]{16}\.webp$/);
    expect(fs.readFileSync(path.join(dir, path.basename(stills.wave.src))).subarray(8, 12).toString()).toBe('WEBP');
    /* her one wave frame was picture 1 of 2: now picture 0, in an AVIF the build wrote, twice over, since
       one picture alone would make a still AVIF the app doesn't play */
    expect(buddy.poses.wave.anim).toMatchObject({ src: expect.stringMatching(/^\/b\/[0-9a-f]{16}\.avif$/), n: 2 });
    expect(buddy.poses.wave.frames).toEqual([{ at: 0, bb: { x0: 0.5, y0: 0, x1: 1, y1: 1 } }]);
    const ours = fs.readFileSync(path.join(dir, path.basename(buddy.poses.wave.anim.src)));
    expect(ours.equals(avif)).toBe(false);
    expect(rules.avifHeader(new Uint8Array(ours.buffer, ours.byteOffset, ours.length))).toMatchObject({ frames: 2, alpha: true });
    expect(fs.readdirSync(dir).filter(f => !/\.(webp|avif)$/.test(f) && f !== 'buddy.json')).toEqual([]);
  });
});
