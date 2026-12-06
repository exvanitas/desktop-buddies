#!/usr/bin/env node
/* The site: the landing page, the gallery, the docs made from the repo's own Markdown, and the site's
   privacy page, as static files. No framework: this script, md.mjs for the Markdown, and Vite (already the repo's)
   for the one script that puts buddies on the pages.

     node site/build.mjs [--host <name>] [--art <dir>] [--no-rumi] [--out <dir>] [--version <x.y.z>]
                         [--wall <colour>] [--colour <name>=<colour> ...]

   --host     the host the site is served from, at its root (buddies.exvanitas.ai by default): canonical
              links, og:url, the sitemap, robots.txt and the .htaccess's https redirect follow it. The
              meta CSP names only 'self', so it follows too. (--origin https://host is the same.)
   --art      art that isn't in the repo, read at build time and never committed: the gallery's buddies,
              at the paths their records in gallery/buddies.json name, and `shots/*.webp` (the app's
              screenshots). Each is optional; the pages leave out what's missing. A file that isn't the
              bytes its record pins (size and SHA-256) stops the build. The landing page's Rumi is the
              gallery's `rumi`, from the same checked file.
   --no-rumi  leave Rumi off the pages even when --art has her: no buddy on the page, no pictures of
              her poses, and no card for her in the gallery. The Rumi.buddy download link stays.
   --wall, --colour   try other colours for a review copy: any of the names at the top of pages/base.css
              (--wall is --colour wall=...). The repo's own values are the default.
   --out      site/dist by default
   --version  the release the download links point at; the repo's package.json by default
   SITE_PYTHON=...   a Python with Pillow (python3 by default) for reencode.py, which makes every picture
                     the pages show of a buddy; Pillow 11.3 or later for a buddy with animated AVIF poses.
   SITE_GA_ID=G-...  set by the deploy, never committed: adds Google Analytics with site-analytics.js
                     (European time zones are asked first), the footer line and the privacy page's
                     controls. Unset, the site makes no request off its own origin.

   Every page gets a meta Content-Security-Policy: scripts, styles, fonts, pictures and fetches from the
   site itself, plus Google's analytics hosts only with SITE_GA_ID. The .htaccess adds what a meta tag
   can't (frame-ancestors) and forces https on the one host. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, footer, links } from './content.mjs';
import { buddyPage, checkRecords, fileName, galleryIndex, mb, needs, reportLink } from './gallery.mjs';
import { esc, render, titleOf } from './md.mjs';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(SITE);
const GITHUB = 'https://github.com/exvanitas/desktop-buddies';
export const DEFAULT_ORIGIN = 'https://buddies.exvanitas.ai';

/* The docs, in the sidebar's order. `slug` is its address under /docs/. */
export const DOCS = [
  { slug: 'install', file: 'docs/install.md', nav: 'Install' },
  { slug: 'manager', file: 'docs/manager.md', nav: 'The Manager' },
  { slug: 'maker', file: 'docs/maker.md', nav: 'The Maker' },
  { slug: 'buddy-files', file: 'docs/buddy-format-safety.md', nav: 'Buddy files' },
  { slug: 'local-api', file: 'docs/local-api.md', nav: 'Local API' },
  { slug: 'privacy', file: 'PRIVACY.md', nav: 'App privacy' },
  { slug: 'security', file: 'SECURITY.md', nav: 'Security' },
  { slug: 'changelog', file: 'CHANGELOG.md', nav: 'Changelog' }
];

/* ---------- the colours: the block at the top of pages/base.css ---------- */

const COLOUR = /^(#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)|\d{1,3},\s*\d{1,3},\s*\d{1,3})$/i;
/* The named colours and their values, read from base.css's first block. */
export function colourKnobs(css) {
  const block = /^:root \{([^}]*)\}/m.exec(css);
  if (!block) throw new Error('base.css lost its colours block');
  return Object.fromEntries([...block[1].matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
}
/* base.css with other values for some of its named colours. A name it doesn't have, or a value that
   isn't a plain colour, is refused, so nothing else can get into the CSS. */
export function withColours(css, colours = {}) {
  const knobs = colourKnobs(css);
  let out = css;
  for (const [name, value] of Object.entries(colours)) {
    if (!(name in knobs)) throw new Error(`no colour --${name} in base.css; there are: ${Object.keys(knobs).join(' ')}`);
    if (!COLOUR.test(String(value).trim())) throw new Error(`--${name}: not a colour: ${JSON.stringify(value)}`);
    out = out.replace(new RegExp(`^(\\s*--${name}:\\s*)[^;]+;`, 'm'), (_, a) => `${a}${String(value).trim()};`);
  }
  return out;
}

/* ---------- inputs ---------- */

export function gaId(value = process.env.SITE_GA_ID) {
  if (value === undefined || value === '') return '';
  if (!/^G-[A-Z0-9]{6,12}$/.test(value)) throw new Error(`SITE_GA_ID is not a GA4 measurement ID: ${JSON.stringify(value)}`);
  return value;
}
const flag = (argv, n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const repoVersion = () => JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;

/* ---------- a doc's links ---------- */

/* A link in a doc at `from` (repo-relative): to another doc's page, to the landing page for the README,
   or to the file on GitHub. Absolute links and anchors stay. */
export function docLink(from, href) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('//')) return href;
  const [file, hash = ''] = href.split('#');
  const to = path.posix.normalize(path.posix.join(path.posix.dirname(from), file));
  const doc = DOCS.find(d => d.file === to);
  if (doc) return `/docs/${doc.slug}/${hash ? `#${hash}` : ''}`;
  if (to === 'README.md') return '/';
  if (to.startsWith('..')) return href;
  const dir = !path.extname(to);
  return `${GITHUB}/${dir ? 'tree' : 'blob'}/main/${to}${hash ? `#${hash}` : ''}`;
}

/* ---------- the page shell ---------- */

const sha = text => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
/* Google's list for "Google Analytics without Ads features" (developers.google.com/tag-platform/security/guides/csp) */
export const GA_HOSTS = {
  script: ['https://www.googletagmanager.com'],
  img: ['https://www.googletagmanager.com', 'https://*.google-analytics.com'],
  connect: ['https://www.googletagmanager.com', 'https://*.google-analytics.com', 'https://*.google.com']
};

export function csp(inline = [], ga = false) {
  return [
    "default-src 'none'",
    `script-src 'self' ${[...inline.map(sha), ...(ga ? GA_HOSTS.script : [])].join(' ')}`.trim(),
    "style-src 'self'",
    "font-src 'self'",
    ["img-src 'self'", ...(ga ? GA_HOSTS.img : [])].join(' '),
    ["connect-src 'self'", ...(ga ? GA_HOSTS.connect : [])].join(' '),
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ');
}

export function analyticsScript(id) {
  const text = fs.readFileSync(path.join(SITE, 'site-analytics.js'), 'utf8');
  if (!text.includes("'__GA_ID__'")) throw new Error('site-analytics.js lost its __GA_ID__ placeholder');
  const out = text.replace(/^\/\*[\s\S]*?\*\/\n/, '').replace("'__GA_ID__'", () => `'${id}'`);
  if (out.includes('__GA_ID__') || out.includes('</script')) throw new Error('site-analytics.js: a second placeholder, or </script');
  return out;
}

function headMeta(o, page) {
  const url = o.origin + page.path, image = `${o.origin}/og.png`;
  const alt = 'Desktop Buddies in orange graffiti on a brick wall, with the mascot running past it and a mouse pointer flying after her.';
  const m = (k, v, key = 'name') => `<meta ${key}="${k}" content="${esc(v)}">`;
  return [
    `<title>${esc(page.title)}</title>`,
    m('description', page.description),
    `<link rel="canonical" href="${esc(url)}">`,
    m('og:type', 'website', 'property'), m('og:site_name', 'Desktop Buddies', 'property'), m('og:locale', 'en_US', 'property'),
    m('og:title', page.title, 'property'), m('og:description', page.description, 'property'), m('og:url', url, 'property'),
    m('og:image', image, 'property'), m('og:image:width', '1200', 'property'), m('og:image:height', '630', 'property'), m('og:image:alt', alt, 'property'),
    m('twitter:card', 'summary_large_image'), m('twitter:title', page.title), m('twitter:description', page.description),
    m('twitter:image', image), m('twitter:image:alt', alt),
    `<meta name="theme-color" content="${esc(o.wall)}">`,
    '<link rel="icon" href="/favicon.ico" sizes="16x16 32x32">',
    '<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">'
  ].join('\n');
}

/* Small line icons for the taskbar's off-site links, drawn here: on a narrow phone they stand in for
   the words, which stay for screen readers. */
const ICON = {
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M9 10.5h.01M12 10.5h.01M15 10.5h.01"/>'
};
const icon = name => `<svg class="ico" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`;

/* The taskbar, on every page: the site's links, and a clock in the tray. It fits a 320 px phone. */
function taskbar(o, here) {
  const l = links(o.version);
  const a = (href, text, key, ico) => `<a href="${href}"${key && key === here ? ' aria-current="page"' : ''}${ico ? ` class="iconic" title="${text}"` : ''}>${ico ? `${icon(ico)}<span class="lbl">${text}</span>` : text}</a>`;
  return `<nav class="taskbar" aria-label="Site">
  <a class="start" href="/"><img src="/mark-64.png" width="28" height="28" alt=""><span>Desktop Buddies</span></a>
  ${a('/#download', 'Download')}${a('/gallery/', 'Gallery', 'gallery')}${a('/docs/', 'Docs', 'docs')}${a(l.repo, 'GitHub', '', 'code')}${a(l.discord, 'Discord', '', 'chat')}
  <span class="tray"><img src="/favicon-32.png" width="16" height="16" alt=""><time id="clock"></time></span>
</nav>`;
}

function documentOf(o, page) {
  const inline = o.ga ? [analyticsScript(o.ga)] : [];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp(inline, Boolean(o.ga))}">
<meta name="referrer" content="strict-origin-when-cross-origin">
${headMeta(o, page)}
${inline.map(s => `<script>${s}</script>`).join('\n')}
${page.styles.map(s => `<link rel="stylesheet" href="/${s}">`).join('\n')}
${['desk.js', ...(page.scripts || [])].map(s => `<script defer src="/${s}"></script>`).join('\n')}
</head>
<body class="${page.bodyClass || ''}">
${page.body.trim()}
${footer({ version: o.version, ga: o.ga })}
${taskbar(o, page.here)}
</body>
</html>
`;
}

/* ---------- a buddy as the site's pictures ---------- */

const MIME = { 'image/webp': '.webp', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/avif': '.avif' };
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/* The reader's own rules, from packages/buddy-file and packages/validate-buddy, so the app, the
   validator, the build and the stage hold a buddy to one set of caps: LIMIT (what the reader takes),
   CAPS (what the validator checks), avifHeader (the walk in front of every AVIF decoder), imageHeader
   (the same for PNG, WebP, JPEG and GIF), validate, VERSION (the newest file version the app reads). */
let rules = null;
export function fileRules() {
  rules ||= (async () => {
    const { load } = await import(path.join(REPO, 'packages/validate-buddy/bin/bundle.mjs'));
    const [bf, vb] = await Promise.all([load(path.join(REPO, 'packages/buddy-file/src/index.ts')), load(path.join(REPO, 'packages/validate-buddy/src/index.ts'))]);
    return { avifHeader: bf.avifHeader, imageHeader: bf.imageHeader, CAPS: bf.CAPS, LIMIT: bf.LIMIT, validate: vb.validate, VERSION: bf.VERSION };
  })();
  return rules;
}
/* A .buddy the site will publish, through the app's own validator: every picture's header, every AVIF's
   walk, the pixel budget. `what` names it in the error. */
export function checkBuddy(r, bytes, what) {
  const report = r.validate(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  if (!report.ok) throw new Error(`${what} fails the buddy checks: ${report.problems.slice(0, 3).map(p => `${p.where ? p.where + ': ' : ''}${p.message}`).join('; ')}`);
}

/* The poses a page shows, by its {{pose:key}} slots. */
export const poseSlots = html => [...new Set([...html.matchAll(/\{\{pose:([\w-]+)\}\}/g)].map(m => m[1]))];

/* The frame that best stands for a pose: the picture it shows most often (a held pose repeats it), and of
   pictures shown as often, the one nearest the middle. A first frame is often the move into the pose. */
export function heldFrame(frames) {
  const key = f => f.at ?? f.src, count = new Map();
  for (const f of frames) count.set(key(f), (count.get(key(f)) || 0) + 1);
  const mid = (frames.length - 1) / 2;
  let best = 0;
  frames.forEach((f, i) => {
    const b = frames[best], c = count.get(key(f)), cb = count.get(key(b));
    if (c > cb || (c === cb && Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  });
  return frames[best];
}

/* The budget for remaking one buddy's pictures: CPU seconds (all its threads together), wall seconds,
   address space, and how many threads the AVIF decoder may use (the encoder always uses one, so the
   same frames make the same bytes). Rumi, the biggest so far (43 poses, 2.7 MB of animation), takes
   about 20 to 35 s of CPU, and up to 45 s of wall time on a busy machine: the CPU limit is over three
   times that, and the wall limit leaves room for a slow machine. */
export const REENCODE = { cpu: 120, wall: 300, memory: 3 * 1024 ** 3, threads: 2 };
/* how her animations are written again: AVIF quality and encoder speed (0 slowest, 10 fastest) */
export const AVIF_OUT = { quality: 70, speed: 6 };
/* how her pictures are written again, as WebP, and the screenshots: these come in as WebP already, so a
   little lower keeps them no heavier than they came */
export const WEBP_QUALITY = 90, SHOT_QUALITY = 85;

/* Runs reencode.py on `jobs`, under REENCODE (or `o.limits`), killed past its wall seconds. It writes
   files and nothing else: what it wrote is opened and checked by `emitted`. */
function reencode(jobs, r, o = {}) {
  const limits = { ...REENCODE, ...o.limits, side: r.CAPS.side, pixels: r.CAPS.side * r.CAPS.side };
  const python = o.python || process.env.SITE_PYTHON || 'python3';
  try {
    execFileSync(python, [path.join(SITE, 'reencode.py')], { input: JSON.stringify({ limits, jobs }), stdio: ['pipe', 'pipe', 'pipe'], timeout: limits.wall * 1000, killSignal: 'SIGKILL', maxBuffer: 1e6 });
  } catch (e) {
    const said = String(e.stderr || '').trim().split('\n').pop();
    /* SIGXCPU past its CPU seconds, SIGKILL past its wall seconds or its hard CPU limit */
    const why = e.signal ? `stopped by ${e.signal}, past ${limits.cpu} s of CPU or ${limits.wall} s of time` : said || e.code || `exit ${e.status}`;
    /* a Python that can't run it at all, or has no Pillow for what it's given */
    const fix = e.status === 3 || !said || e.code === 'ENOENT' ? ' Set SITE_PYTHON to a Python with Pillow 11.3 or later.' : '';
    throw new Error(`couldn't make the pictures with ${python} (${why}).${fix}`);
  }
}

/* A picture reencode.py wrote, opened and checked here before any page points at it: a regular file of at
   most the reader's cap for one image (the stage's own limit), a WebP through imageHeader, or an AVIF
   through avifHeader holding the `frames` her JSON will say. Its size comes from its own header, never
   from the worker, as whole numbers from 1 to the cap a side. Named by its bytes' hash, so a changed
   picture is a new address and identical ones are one file. */
export function emitted(file, kind, r, frames) {
  const what = `the picture maker's ${path.basename(file)}`;
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st || !st.isFile()) throw new Error(`${what}: not written`);
  if (st.size < 1 || st.size > r.LIMIT.image) throw new Error(`${what}: ${st.size} bytes, more than the ${r.LIMIT.image} a page takes`);
  const bytes = fs.readFileSync(file);
  const u8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  let h;
  try { h = kind === 'avif' ? r.avifHeader(u8) : r.imageHeader(u8); }
  catch (e) { throw new Error(`${what}: not a ${kind} the app reads: ${e instanceof Error ? e.message : e}`); }
  if (kind === 'webp' && h.format !== 'webp') throw new Error(`${what}: a ${h.format}, not a WebP`);
  if (kind === 'avif' && h.frames !== frames) throw new Error(`${what}: holds ${h.frames} pictures, not the ${frames} her poses use`);
  if (![h.width, h.height].every(n => Number.isInteger(n) && n >= 1 && n <= r.CAPS.side)) throw new Error(`${what}: ${h.width} x ${h.height}, not 1 to ${r.CAPS.side} a side`);
  return { name: `${sha256(bytes).slice(0, 16)}.${kind}`, bytes, w: h.width, h: h.height };
}

/* A checked buddy's pictures, made again by us for the pages: every picture the browser will load comes
   from reencode.py, which decodes her file's pictures within a time and memory budget and writes them
   again: a picture as WebP, an animation as an animated AVIF of only the frames her poses use (AVIF_OUT),
   with each frame's `at` renumbered to match. Her file's own picture bytes are never served; the file
   itself is only the download.

   Before anything is decoded, each picture is held to the reader's cap for one image and each pose's
   animated AVIF to the app's header walk (avifHeader), with the picture count the pose says. Once it's
   made, every file is checked (`emitted`) before any is written to `dir` or named in her JSON. `stills`
   are the poses the pages show as still pictures: each pose's held frame, cropped to her box when it
   came from an AVIF; 'stand' falls back to her main image. A still that needs no crop is the picture
   itself, so the page loads it once.

   Writes her pictures and buddy.json into `dir`, served at `at`. Returns { buddy, stills, pictures }. */
export function publishBuddy(text, dir, at, r, o = {}) {
  if (!r) throw new Error('publishBuddy needs the reader\'s rules: await fileRules()');
  if (text.length > r.CAPS.file) throw new Error(`a buddy file over ${r.CAPS.file} bytes`);
  const file = JSON.parse(text);
  /* the versions the app reads, by its reader's own VERSION, so a new one can't pass the validator and stop here */
  if (file?.app !== 'desktop-buddies' || !Number.isInteger(file.version) || file.version < 1 || file.version > r.VERSION || !file.buddy) throw new Error('not a Desktop Buddies file this build knows');
  const { kit, ...b } = file.buddy;

  /* every distinct picture, checked, by its source */
  const raw = new Map();
  const take = (src, where, pictures) => {
    if (typeof src !== 'string' || src.length > r.LIMIT.image) throw new Error(`${where}: a picture bigger than ${r.LIMIT.image} bytes, the most one image may be`);
    const m = /^data:([a-z/]+);base64,([A-Za-z0-9+/=]+)$/.exec(src);
    if (!m || !MIME[m[1]]) throw new Error(`${where}: a picture that isn't a known image: ${src.slice(0, 40)}`);
    if (raw.has(src)) return raw.get(src);
    const buf = Buffer.from(m[2], 'base64');
    if (pictures !== undefined) {
      if (m[1] !== 'image/avif') throw new Error(`${where}: an animation that isn't an AVIF`);
      let h;
      try { h = r.avifHeader(new Uint8Array(buf.buffer, buf.byteOffset, buf.length)); }
      catch (e) { throw new Error(`${where}: not an animated AVIF the app can play: ${e instanceof Error ? e.message : e}`); }
      if (h.frames !== pictures) throw new Error(`${where}: says ${pictures} pictures but holds ${h.frames}`);
    }
    const e = { id: raw.size, ext: MIME[m[1]], buf, pictures, at: new Set() };
    raw.set(src, e);
    return e;
  };
  const base = take(b.base?.src, 'main image');
  const poses = Object.entries(b.poses || {}).map(([k, p]) => {
    const anim = p.anim ? take(p.anim.src, `${k} animation`, p.anim.n) : null;
    const frames = p.frames.map((f, i) => {
      if (f.at !== undefined) {
        if (!anim || !Number.isInteger(f.at) || f.at < 0 || f.at >= p.anim.n) throw new Error(`${k} frame ${i + 1}: picture ${f.at} of an animation it doesn't have`);
        anim.at.add(f.at);
        return { f, pic: anim };
      }
      return { f, pic: take(f.src, `${k} frame ${i + 1}`) };
    });
    return { k, p, frames };
  });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-raw-'));
  const made = pic => path.join(tmp, `made-${pic.id}.${pic.pictures === undefined ? 'webp' : 'avif'}`);
  const held = (pic, n) => path.join(tmp, `held-${pic.id}-${n}.png`);
  try {
    /* the stills: each asked-for pose's held frame, by what it comes from */
    const wanted = [], cuts = new Map();
    for (const key of o.stills || []) {
      const pose = poses.find(x => x.k === key);
      if (pose && pose.frames.length) {
        const f = heldFrame(pose.p.frames), x = pose.frames[pose.p.frames.indexOf(f)];
        if (f.at === undefined) { wanted.push({ key, pic: x.pic }); continue; }
        (x.pic.held ||= new Set()).add(f.at);
        const cut = JSON.stringify([x.pic.id, f.at, f.bb || null]);
        if (!cuts.has(cut)) cuts.set(cut, { from: held(x.pic, f.at), bb: f.bb, out: path.join(tmp, `still-${cuts.size}.webp`) });
        wanted.push({ key, cut });
      } else if (key === 'stand') wanted.push({ key, pic: base });
    }

    const jobs = [];
    for (const e of raw.values()) {
      const input = path.join(tmp, `raw-${e.id}${e.ext}`);
      fs.writeFileSync(input, e.buf);
      if (e.pictures === undefined) { jobs.push({ kind: 'image', in: input, out: made(e), quality: WEBP_QUALITY }); continue; }
      e.keep = [...e.at].sort((x, y) => x - y);
      /* one picture would be written as a still AVIF, which isn't an animation the app plays: twice */
      if (e.keep.length === 1) e.keep.push(e.keep[0]);
      jobs.push({ kind: 'avif', in: input, frames: e.pictures, keep: e.keep, out: made(e), ...AVIF_OUT, held: [...(e.held || [])].sort((x, y) => x - y).map(n => [n, held(e, n)]) });
    }
    for (const c of cuts.values()) jobs.push({ kind: 'still', from: c.from, ...(c.bb ? { bb: c.bb } : {}), out: c.out });
    reencode(jobs, r, o);

    /* everything it made, checked, before anything is written or named */
    const files = new Map(), use = f => { files.set(f.name, f.bytes); return f; };
    for (const e of raw.values()) e.out = use(e.pictures === undefined ? emitted(made(e), 'webp', r) : emitted(made(e), 'avif', r, e.keep.length));
    for (const c of cuts.values()) c.made = use(emitted(c.out, 'webp', r));

    /* her JSON, pointing at our pictures only: an animation holds the frames she uses, renumbered */
    const src = pic => `${at}/${pic.out.name}`;
    b.base = { ...b.base, src: src(base) };
    for (const { k, p, frames } of poses) {
      const pic = p.anim ? raw.get(p.anim.src) : null;
      b.poses[k] = {
        ...p, ...(pic ? { anim: { ...p.anim, src: src(pic), n: pic.keep.length } } : {}),
        frames: frames.map(({ f, pic: x }) => f.at !== undefined ? { ...f, at: x.keep.indexOf(f.at) } : { ...f, src: src(x) })
      };
    }
    const stills = {};
    for (const w of wanted) {
      const m = w.pic ? w.pic.out : cuts.get(w.cut).made;
      stills[w.key] = { src: `${at}/${m.name}`, w: m.w, h: m.h };
    }
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, bytes] of files) fs.writeFileSync(path.join(dir, name), bytes);
    fs.writeFileSync(path.join(dir, 'buddy.json'), JSON.stringify(b));
    return { buddy: b, stills, pictures: files.size };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/* The landing page's screenshots, by name, made again like her pictures: each `shots/<name>.webp` in --art
   read from inside it (no bigger than one image may be), written again as WebP, and checked. Returns
   { name: { src, w, h, bytes } }, each to be served at /shots/<its hash>.webp. */
export function makeShots(arts, r, o = {}) {
  const names = arts.list('shots').filter(f => /^[\w-]+\.webp$/.test(f)).map(f => f.slice(0, -5)).sort();
  if (!names.length) return {};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-shots-'));
  try {
    const jobs = names.map(n => {
      const { bytes, size } = arts.read(`shots/${n}.webp`, r.LIMIT.image);
      if (!bytes) throw new Error(`--art: shots/${n}.webp is ${size} bytes, more than the ${r.LIMIT.image} one picture may be`);
      fs.writeFileSync(path.join(tmp, `${n}.in`), bytes);
      return { kind: 'image', in: path.join(tmp, `${n}.in`), out: path.join(tmp, `${n}.webp`), quality: SHOT_QUALITY };
    });
    reencode(jobs, r, o);
    return Object.fromEntries(names.map(n => {
      const m = emitted(path.join(tmp, `${n}.webp`), 'webp', r);
      return [n, { src: `/shots/${m.name}`, w: m.w, h: m.h, bytes: m.bytes }];
    }));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/* ---------- what the build reads and writes ---------- */

/* The art folder, for reading listed files from inside it. Against what a listed file holds (a pull
   request's file, one day), not against someone changing the folder while the build runs: that is out
   of scope. The folder is resolved once, and a link given as the folder itself is refused. Each read
   walks the path with lstat (a link anywhere stops the build), opens the file once without following a
   link, and checks that open file: a regular file, and no bigger than `max`. A file over `max` isn't
   read at all. Its bytes come from that same open file. */
export function artFolder(art) {
  const given = path.resolve(art);
  const st = fs.lstatSync(given, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) throw new Error(`--art: ${given} is a link; give the folder itself`);
  if (!st?.isDirectory()) throw new Error(`--art: no folder at ${given}`);
  const root = fs.realpathSync(given);
  /* the path inside, every part checked: null when a part isn't there */
  const walk = rel => {
    let at = root;
    for (const part of rel.split('/')) {
      if (!part || part === '.' || part === '..') throw new Error(`--art: ${rel} isn't a plain path inside it`);
      at = path.join(at, part);
      let s;
      try { s = fs.lstatSync(at); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; }
      if (s.isSymbolicLink()) throw new Error(`--art: ${path.relative(root, at)} is a link; the build reads only files inside --art`);
    }
    return at;
  };
  return {
    root,
    /* { bytes, size }; bytes is null when the file is over `max`. null when it isn't there. */
    read(rel, max) {
      const at = walk(rel);
      if (!at) return null;
      let fd;
      try { fd = fs.openSync(at, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
      catch (e) { if (e.code === 'ELOOP') throw new Error(`--art: ${rel} is a link; the build reads only files inside --art`); throw e; }
      try {
        const s = fs.fstatSync(fd);
        if (!s.isFile()) throw new Error(`--art: ${rel} isn't a file`);
        if (s.size > max) return { bytes: null, size: s.size };
        const bytes = Buffer.alloc(s.size);
        let got = 0;
        while (got < s.size) { const n = fs.readSync(fd, bytes, got, s.size - got, got); if (!n) break; got += n; }
        if (got !== s.size || fs.readSync(fd, Buffer.alloc(1), 0, 1, s.size) !== 0) throw new Error(`--art: ${rel} changed while it was read`);
        return { bytes, size: s.size };
      } finally { fs.closeSync(fd); }
    },
    /* the names in a folder inside, [] if it isn't there */
    list(rel) {
      const at = walk(rel);
      return at && fs.lstatSync(at).isDirectory() ? fs.readdirSync(at) : [];
    }
  };
}

/* Every path the build writes is claimed once, by what writes it: a file, or a folder ending in /. A path
   claimed twice, or a file inside a folder another part claimed, stops the build, so no part of the site
   can write over another's. */
export function claimer() {
  const held = new Map();
  return (rel, who) => {
    for (const [p, w] of held) {
      if (p === rel || (p.endsWith('/') && rel.startsWith(p)) || (rel.endsWith('/') && p.startsWith(rel))) throw new Error(`the build would write ${rel} for ${who}, over ${p} for ${w}`);
    }
    held.set(rel, who);
    return rel;
  };
}

/* The folder the site is built into: `.<name>-new-…` beside --out, swapped in for --out only once the
   whole build has worked, so a failed build leaves the last one as it was. --out's parent is resolved
   once, and --out must be a folder of its own, not a link. If the new build can't be moved in once the
   old one has been moved aside, the old one goes back, so the live site is never left empty. `rename` is
   fs.renameSync, swapped in tests to fail a step. */
export function staging(target, rename = fs.renameSync) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const parent = fs.realpathSync(path.dirname(target)), name = path.basename(target), final = path.join(parent, name);
  const st = fs.lstatSync(final, { throwIfNoEntry: false });
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new Error(`--out: ${final} is ${st.isSymbolicLink() ? 'a link' : 'not a folder'}`);
  const dir = fs.mkdtempSync(path.join(parent, `.${name}-new-`));
  fs.chmodSync(dir, 0o755);
  return {
    dir, final,
    done() {
      if (!fs.existsSync(final)) return rename(dir, final);
      const old = fs.mkdtempSync(path.join(parent, `.${name}-old-`)), aside = path.join(old, name);
      try { rename(final, aside); }
      catch (e) { fs.rmSync(old, { recursive: true, force: true }); throw e; }
      try { rename(dir, final); }
      catch (e) {
        rename(aside, final);
        fs.rmSync(old, { recursive: true, force: true });
        throw e;
      }
      fs.rmSync(old, { recursive: true, force: true });
    },
    failed() { fs.rmSync(dir, { recursive: true, force: true }); }
  };
}

/* ---------- pages ---------- */

function fill(template, words, where) {
  return template.replace(/\{\{([\w:-]+)\}\}/g, (_, k) => {
    if (!(k in words)) throw new Error(`${where}: no {{${k}}}`);
    return words[k];
  });
}

function landing(o, words) {
  const html = fs.readFileSync(path.join(SITE, 'pages', 'landing.html'), 'utf8');
  const shot = (name, alt, cls = 'shot') => {
    const st = o.shots[name];
    return st ? `<img class="${cls}" src="${st.src}" width="${st.w}" height="${st.h}" alt="${esc(alt)}" loading="lazy" decoding="async">` : '';
  };
  const pose = (key, alt) => {
    const st = o.stills?.[key];
    return st ? `<img class="pose pose-${key}" src="${st.src}" width="${st.w}" height="${st.h}" alt="${esc(alt)}" loading="lazy" decoding="async">` : '';
  };
  const extra = {
    'shot:manager': shot('manager', 'The Manager in the Mural theme, with Rumi at home, and Rumi asleep on a window beside it.'),
    'shot:manager-light': shot('manager-light', 'The Manager in Mural, light.'),
    'shot:maker': shot('maker', "The Maker on Rumi's Feelings sheet: her poses, and what she says when you click her or pet her."),
    'shot:maker-light': shot('maker-light', "The Maker in Mural, light, on All words: everything Rumi says."),
    'shot:desktop': shot('desktop', 'Three Rumis on a desktop: two on one window, one on another, saying a line.'),
    'shot:settings': shot('settings', 'Settings in the Manager: theme, mode, names, talking, windows and other apps.'),
    'pose:walk': pose('walk', 'Rumi walking'), 'pose:climb': pose('climb', 'Rumi climbing a wall'), 'pose:hang': pose('hang', 'Rumi hanging from a ceiling'),
    'pose:sleep': pose('sleep', 'Rumi asleep'), 'pose:thrown': pose('thrown', 'Rumi tumbling through the air'), 'pose:wave': pose('wave', 'Rumi waving'),
    'pose:stand': pose('stand', 'Rumi'), 'pose:sing': pose('sing', 'Rumi singing'), 'pose:dance': pose('dance', 'Rumi dancing'),
    'pose:sit': pose('sit', 'Rumi sitting'), 'pose:eat': pose('eat', 'Rumi eating a snack'),
    rumiData: o.buddy ? o.buddy.data : ''
  };
  const body = fill(html, { ...words, ...extra }, 'landing.html');
  return documentOf(o, {
    path: '/', title: 'Desktop Buddies: little characters for your Windows desktop',
    description: 'Little characters that live on your Windows desktop. They walk on your windows, climb, nap, chat and get thrown about. Make your own, or bring in a Shimeji. Free and open source.',
    styles: ['base.css', 'landing.css'], scripts: o.buddy ? ['stage.js', 'landing.js'] : [],
    bodyClass: 'landing', body
  });
}

/* A docs page: the docs list in a window down the side, and the page in its own window, titled. On a
   phone the list folds into the page's window as "Docs topics", naming the one you're on. */
function docShell(o, active, title, inner) {
  const list = DOCS.map(d => `<li><a href="/docs/${d.slug}/"${d.slug === active ? ' aria-current="page"' : ''}>${esc(d.nav)}</a></li>`).join('\n');
  const here = DOCS.find(d => d.slug === active);
  return `<main class="docs">
<nav class="win side" aria-label="Docs"><div class="tb"><span>Docs</span></div><ul>
${list}
</ul></nav>
<article class="win doc">
<div class="tb"><span>${esc(title)}</span></div>
<div class="wb">
<details class="topics"><summary>Docs topics${here ? `: <b>${esc(here.nav)}</b>` : ''}</summary><ul>
<li><a href="/docs/"${active === 'home' ? ' aria-current="page"' : ''}>All docs</a></li>
${list}
</ul></details>
${inner}
</div>
</article>
</main>`;
}

function docPage(o, d) {
  const md = fs.readFileSync(path.join(REPO, d.file), 'utf8');
  const title = titleOf(md) || d.nav;
  const heads = [];
  const html = render(md, { link: h => docLink(d.file, h), heading: (level, text, id) => { if (level === 2) heads.push({ text, id }); } });
  const toc = heads.length > 2 ? `<details class="toc"><summary>On this page</summary><ul>${heads.map(h => `<li><a href="#${esc(h.id)}">${esc(h.text.replace(/[`*]/g, ''))}</a></li>`).join('')}</ul></details>` : '';
  const first = (md.split('\n').find(l => l.trim() && !l.startsWith('#')) || '').replace(/[`*[\]]|\([^)]*\)/g, '').slice(0, 155);
  const inner = `${html.replace('</h1>', () => `</h1>\n${toc}`)}\n<p class="source"><a href="${GITHUB}/blob/main/${d.file}">This page on GitHub</a></p>`;
  return documentOf(o, { path: `/docs/${d.slug}/`, title: `${title} · Desktop Buddies`, description: first || title, styles: ['base.css', 'docs.css'], bodyClass: 'docs-page', here: 'docs', body: docShell(o, d.slug, d.nav, inner) });
}

function docsHome(o) {
  const cards = DOCS.map(d => {
    const md = fs.readFileSync(path.join(REPO, d.file), 'utf8');
    const lead = (md.split('\n').find(l => l.trim() && !l.startsWith('#') && !l.startsWith('-')) || '').replace(/[`*]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    const short = lead.length > 170 ? lead.slice(0, lead.lastIndexOf(' ', 165)) + '...' : lead;
    return `<li><a href="/docs/${d.slug}/"><b>${esc(titleOf(md) || d.nav)}</b><span>${esc(short)}</span></a></li>`;
  }).join('\n');
  const inner = `<h1>Docs</h1>\n<p>How to install Desktop Buddies, use the Manager and the Maker, and what the app reads, keeps and sends. These pages are made from the Markdown in <a href="${GITHUB}">the repository</a>, so they change with the code.</p>\n<ul class="cards">\n${cards}\n</ul>`;
  return documentOf(o, { path: '/docs/', title: 'Docs · Desktop Buddies', description: 'Installing Desktop Buddies, the Manager, the Maker, buddy files, the local API, privacy and security.', styles: ['base.css', 'docs.css'], bodyClass: 'docs-page', here: 'docs', body: docShell(o, 'home', 'Docs', inner) });
}

function privacyPage(o) {
  const ga = o.ga ? `<p>We count visits with Google Analytics: the page, the site that sent you, your browser, screen size and rough location. It sets a cookie to tell a return visit from a new one. Google's own page says <a href="https://policies.google.com/technologies/partner-sites">how Google uses this information</a>.</p>
<p>If your device is set to a European time zone, we ask first, and nothing goes to Google until you say yes. Elsewhere visits are counted unless you turn it off below.</p>
<p>No ads, no ad tracking, and Google's signals for ads are off.</p>
<div class="choice">
  <p data-analytics-state>Your choice is kept in this browser.</p>
  <button type="button" class="btn go" data-analytics="yes">Count my visits</button>
  <button type="button" class="btn" data-analytics="no">Don't count my visits</button>
</div>` : '<p>This site has no analytics and sets no cookies. Its pages load only from this site.</p>';
  const inner = `<h1>Website privacy</h1>
<p>What this website collects. The app is another matter: see <a href="/docs/privacy/">App privacy</a>.</p>
${ga}
<p>Like any web server, this one keeps access logs: your IP address, the page and the time.</p>
<p>The buddy on these pages runs in your browser. Picking her up or throwing her stays there.</p>
<p>The download links go to GitHub, which has <a href="https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement">its own privacy statement</a>.</p>
<h2>The app</h2>
<p>The app has no accounts, ads, analytics, update checks or telemetry, and sends nothing on its own. Its one download is an AVIF encoder, fetched only when you click Make smaller. <a href="/docs/privacy/">App privacy</a> has the rest.</p>`;
  return documentOf(o, { path: '/privacy/', title: 'Website privacy · Desktop Buddies', description: 'What this site counts, and how to turn it off. The app itself sends nothing on its own.', styles: ['base.css', 'docs.css'], bodyClass: 'docs-page', body: docShell(o, '', 'Website privacy', inner) });
}

function notFound(o) {
  return documentOf(o, { path: '/404.html', title: 'Not here · Desktop Buddies', description: 'This page is not here.', styles: ['base.css', 'docs.css'], bodyClass: 'docs-page', body: docShell(o, '', 'Not here', '<h1>Not here</h1><p>She looked everywhere. Try <a href="/">the start</a> or <a href="/docs/">the docs</a>.</p>') });
}

const htaccess = (host, ga) => `# ${host}: static pages that make no request off this site${ga ? ' except to Google Analytics' : ''}.
<IfModule mod_rewrite.c>
  RewriteEngine On
  RewriteCond %{HTTPS} !=on
  RewriteCond %{REQUEST_URI} !^/\\.well-known/
  RewriteRule ^ https://${host}%{REQUEST_URI} [R=301,L]
</IfModule>
ErrorDocument 404 /404.html
AddType image/avif .avif
AddType image/webp .webp
# a buddy file is data to save, never a page to open
AddType application/octet-stream .buddy
<IfModule mod_headers.c>
  <FilesMatch "\\.buddy$">
    Header set Content-Disposition "attachment"
  </FilesMatch>
  Header always set Content-Security-Policy "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
  Header always set X-Content-Type-Options "nosniff"
  Header always set Referrer-Policy "strict-origin-when-cross-origin"
  Header always set Strict-Transport-Security "max-age=31536000"
  <FilesMatch "\\.(woff2|webp|avif|png|ico)$">
    Header set Cache-Control "public, max-age=604800"
  </FilesMatch>
</IfModule>
`;

/* ---------- the build ---------- */

/* A release's version as the download links name it: 1.0.1, or 1.1.0-beta.2 */
export const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/;

export async function buildSite(opt = {}) {
  if (opt.layout !== undefined) throw new Error('there is one layout now; --layout is gone');
  const origin = (opt.host ? `https://${opt.host}` : opt.origin || DEFAULT_ORIGIN).replace(/\/$/, '');
  if (!/^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(origin)) throw new Error(`--host must be a plain host name, like buddies.exvanitas.ai: ${origin}`);
  const version = opt.version || repoVersion();
  if (typeof version !== 'string' || !VERSION.test(version)) throw new Error(`--version must be a release's version, like 1.0.1: ${JSON.stringify(version)}`);
  const ga = gaId(opt.ga);
  const arts = opt.art ? artFolder(opt.art) : null;
  const reader = arts ? await fileRules() : null;
  /* every gallery file read once and pinned, then checked, all before anything decodes any of them;
     the landing page's Rumi is the gallery's, from the same checked bytes */
  const checked = verifyGallery(opt, arts, reader);

  const stage = staging(path.resolve(opt.out || path.join(SITE, 'dist')));
  const out = stage.dir;
  try {
    const claim = claimer();
    const write = (rel, data, who) => { claim(rel, who); fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true }); fs.writeFileSync(path.join(out, rel), data); };
    const copy = (from, to) => write(to, fs.readFileSync(from), 'the site');

    for (const f of fs.readdirSync(path.join(SITE, 'assets'))) copy(path.join(SITE, 'assets', f), f);
    for (const f of ['dynapuff.woff2', 'lexend.woff2', 'dynapuff-OFL.txt', 'lexend-OFL.txt']) copy(path.join(REPO, 'packages/peel/fonts', f), `fonts/${f}`);
    for (const f of ['nunito.woff2', 'nunito-OFL.txt']) if (fs.existsSync(path.join(REPO, 'apps/maker/src/fonts', f))) copy(path.join(REPO, 'apps/maker/src/fonts', f), `fonts/${f}`);
    for (const f of ['docs.css', 'landing.css', 'landing.js', 'desk.js', 'gallery.css', 'gallery.js']) copy(path.join(SITE, 'pages', f), f);
    const baseCss = withColours(fs.readFileSync(path.join(SITE, 'pages', 'base.css'), 'utf8'), opt.colours);
    /* the view's own rules for buddies, without its page-wide ones */
    const viewCss = fs.readFileSync(path.join(REPO, 'packages/view/src/view.css'), 'utf8');
    const cut = viewCss.indexOf('/* ---------- buddies');
    if (cut < 0) throw new Error("view.css lost its buddies marker");
    write('base.css', `${baseCss}\n/* packages/view/src/view.css, its buddies */\n${viewCss.slice(cut)}`, 'the site');

    /* the screenshots, made again like every other picture */
    const shots = arts ? makeShots(arts, reader, opt) : {};
    if (Object.keys(shots).length) {
      claim('shots/', 'the shots');
      fs.mkdirSync(path.join(out, 'shots'));
      for (const s of Object.values(shots)) fs.writeFileSync(path.join(out, s.src.slice(1)), s.bytes);
    }
    const gallery = publishGallery(checked, opt, out, reader, claim, write, poseSlots(fs.readFileSync(path.join(SITE, 'pages', 'landing.html'), 'utf8')));
    const buddy = gallery.find(b => b.slug === LANDING) || null, stills = buddy ? buddy.all : {};
    if ((buddy || gallery.length) && !opt.noStage) await stageScript(path.join(out, claim('stage.js', 'the stage')));

    const o = { origin, version, ga, buddy, shots, stills, wall: colourKnobs(baseCss).wall };
    /* her download on the landing page: the gallery's verified file when the build has her, the release's otherwise */
    const words = content({ version, rumi: buddy && { href: buddy.download, size: mb(buddy.bytes), needs: needs(buddy.version) } });
    const pages = { 'index.html': landing(o, words), 'gallery/index.html': documentOf(o, galleryIndex(gallery)), 'docs/index.html': docsHome(o), 'privacy/index.html': privacyPage(o), '404.html': notFound(o) };
    for (const b of gallery) pages[`gallery/${b.slug}/index.html`] = documentOf(o, buddyPage(b, reportLink(b)));
    for (const d of DOCS) pages[`docs/${d.slug}/index.html`] = docPage(o, d);
    for (const [f, html] of Object.entries(pages)) write(f, html, 'a page');
    const urls = Object.keys(pages).filter(f => f !== '404.html').map(f => `${origin}/${f.replace(/index\.html$/, '')}`);
    write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`, 'the site');
    write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, 'the site');
    write('.htaccess', htaccess(new URL(origin).host, ga), 'the site');
    stage.done();
    return { out: stage.final, pages, origin, buddy: Boolean(buddy), shots: Object.keys(shots), gallery: gallery.map(b => b.slug) };
  } catch (e) { stage.failed(); throw e; }
}

/* ---------- the gallery's buddies ---------- */

/* The gallery buddy the landing page shows, from her record's checked file. */
export const LANDING = 'rumi';
/* The poses her own page shows under her, when she has them. */
const STRIP = ['sit', 'dance', 'eat', 'sleep'];

/* Each record whose file is in --art, read once from inside it, and checked in two passes. First every
   file against its pin: the size its record gives (a bigger file isn't read at all) and its SHA-256.
   Only when every pin holds does anything look inside one: the app's own validator, then her name. So a
   file that isn't the approved one never reaches the validator, the parser, the unpacker or Pillow.
   `opt.gallery` stands in for buddies.json (tests). */
export function verifyGallery(opt, arts, reader) {
  const records = checkRecords(opt.gallery ?? JSON.parse(fs.readFileSync(path.join(SITE, 'gallery', 'buddies.json'), 'utf8')));
  if (!arts) return [];
  const pinned = [];
  for (const r of records) {
    if (r.slug === LANDING && opt.rumi === false) continue;
    const got = arts.read(r.file, Math.min(r.bytes, reader.CAPS.file));
    if (!got) continue;
    const { bytes, size } = got;
    if (!bytes || size !== r.bytes || sha256(bytes) !== r.sha256) throw new Error(`gallery: ${r.file} isn't the file ${r.slug}'s record approves (${size} bytes${bytes ? `, sha256 ${sha256(bytes)}` : ''}). Update the record only for a file that's been checked.`);
    pinned.push({ r, bytes });
  }
  return pinned.map(({ r, bytes }) => {
    checkBuddy(reader, bytes, `gallery: ${r.file}`);
    const file = JSON.parse(bytes.toString('utf8'));
    if (file.buddy?.name !== r.name) throw new Error(`gallery: ${r.file} is ${JSON.stringify(file.buddy?.name)}, not ${r.name}`);
    return { r, bytes, version: file.version };
  });
}

/* Each checked buddy on the site, under /gallery/<slug>/, which nothing else writes to: her pictures,
   made again by us, and stills in art/, and her file byte for byte at <sha256>/<Name>.buddy, so a page
   always downloads the bytes whose SHA-256 it shows. `slots`: the landing page's poses. */
export function publishGallery(checked, opt, out, reader, claim, write, slots = []) {
  return checked.map(({ r, bytes, version }) => {
    const at = `/gallery/${r.slug}/art`, dir = path.join(out, claim(`gallery/${r.slug}/art/`, `${r.slug}'s pictures`));
    const pose = r.pose || 'stand';
    const keys = [...new Set([pose, 'stand', ...STRIP, ...(r.slug === LANDING ? slots : [])])];
    const { buddy: b, stills: st } = publishBuddy(bytes.toString('utf8'), dir, at, reader, { stills: keys, python: opt.python, limits: opt.limits });
    const download = `/gallery/${r.slug}/${r.sha256}/${fileName(r.name)}`;
    write(download.slice(1), bytes, `${r.slug}'s download`);
    return {
      ...r, version, poses: Object.keys(b.poses || {}).length, data: `${at}/buddy.json`, download, all: st,
      still: st[pose] || st.stand, stills: STRIP.filter(k => k !== pose && st[k]).map(k => ({ key: k, still: st[k] }))
    };
  });
}

async function stageScript(to) {
  const { build } = await import('vite');
  const res = await build({
    root: SITE, configFile: false, logLevel: 'warn', publicDir: false,
    build: { write: false, minify: true, lib: { entry: path.join(SITE, 'stage/stage.ts'), formats: ['iife'], name: 'BuddyStage', fileName: () => 'stage.js' } }
  });
  const [r] = Array.isArray(res) ? res : [res];
  fs.writeFileSync(to, r.output[0].code);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv;
  const colours = {};
  if (flag(a, 'wall') !== undefined) colours.wall = flag(a, 'wall');
  a.forEach((x, i) => {
    if (x !== '--colour') return;
    const m = /^([\w-]+)=(.+)$/.exec(a[i + 1] || '');
    if (!m) throw new Error(`--colour takes name=value: ${a[i + 1]}`);
    colours[m[1]] = m[2];
  });
  const r = await buildSite({ host: flag(a, 'host'), origin: flag(a, 'origin'), art: flag(a, 'art'), rumi: !a.includes('--no-rumi'), out: flag(a, 'out'), version: flag(a, 'version'), colours, layout: flag(a, 'layout') });
  console.log(`built ${r.out} for ${r.origin}: ${Object.keys(r.pages).length} pages, ${r.buddy ? 'with' : 'no'} buddy, shots: ${r.shots.join(' ') || 'none'}${Object.keys(colours).length ? `, colours ${JSON.stringify(colours)}` : ''}`);
}
