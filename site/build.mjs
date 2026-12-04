#!/usr/bin/env node
/* The site: the landing page, the gallery, the docs made from the repo's own Markdown, and the site's
   privacy page, as static files. No framework: this script, md.mjs for the Markdown, and Vite (already the repo's)
   for the one script that puts buddies on the pages.

     node site/build.mjs [--host <name>] [--art <dir>] [--no-rumi] [--out <dir>] [--version <x.y.z>]
                         [--wall <colour>] [--colour <name>=<colour> ...]

   --host     the host the site is served from, at its root (buddies.exvanitas.ai by default): canonical
              links, og:url, the sitemap, robots.txt and the .htaccess's https redirect follow it. The
              meta CSP names only 'self', so it follows too. (--origin https://host is the same.)
   --art      art that isn't in the repo, read at build time and never committed: `rumi.buddy` (the
              buddy on the pages, format 2 or 3) and `shots/*.webp` (the app's screenshots). Each is
              optional; the page leaves out what's missing. The gallery's buddies are there too, at the
              paths their records in gallery/buddies.json name: a record whose file is missing is left
              out, and a file that isn't the bytes its record pins (size and SHA-256) stops the build.
   --no-rumi  leave Rumi off the pages even when --art has her: no buddy on the page, no pictures of
              her poses, and no card for her in the gallery. The Rumi.buddy download link stays.
   --wall, --colour   try other colours for a review copy: any of the names at the top of pages/base.css
              (--wall is --colour wall=...). The repo's own values are the default.
   --out      site/dist by default
   --version  the release the download links point at; the repo's package.json by default
   SITE_PYTHON=...   a Python with Pillow 11.3 or later (python3 by default), to make stills of her poses
                     when they're animated AVIF (format 3): pose-stills.py.
   SITE_GA_ID=G-...  set by the deploy, never committed: adds Google Analytics with site-analytics.js
                     (European time zones are asked first), the footer line and the privacy page's
                     controls. Unset, the site makes no request off its own origin.

   Every page gets a meta Content-Security-Policy: scripts, styles, fonts, pictures and fetches from the
   site itself, plus Google's analytics hosts only with SITE_GA_ID. The .htaccess adds what a meta tag
   can't (frame-ancestors) and forces https on the one host. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, footer, links } from './content.mjs';
import { buddyPage, checkRecords, fileName, galleryIndex, reportLink } from './gallery.mjs';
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

/* ---------- Rumi, and any buddy file, as the site's files ---------- */

const MIME = { 'image/webp': '.webp', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/avif': '.avif' };
/* The reader's own rules, from packages/buddy-file and packages/validate-buddy, so the app, the
   validator, the build and the stage hold a buddy to one set of caps: LIMIT (what the reader takes),
   CAPS (what the validator checks), avifHeader (the walk in front of every AVIF decoder), validate. */
let rules = null;
export function fileRules() {
  rules ||= (async () => {
    const { load } = await import(path.join(REPO, 'packages/validate-buddy/bin/bundle.mjs'));
    const [bf, vb] = await Promise.all([load(path.join(REPO, 'packages/buddy-file/src/index.ts')), load(path.join(REPO, 'packages/validate-buddy/src/index.ts'))]);
    return { avifHeader: bf.avifHeader, AvifProblem: bf.AvifProblem, CAPS: bf.CAPS, LIMIT: bf.LIMIT, validate: vb.validate };
  })();
  return rules;
}
/* A .buddy the site will publish, through the app's own validator: every picture's header, every AVIF's
   walk, the pixel budget. `what` names it in the error. */
export function checkBuddy(r, bytes, what) {
  const report = r.validate(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  if (!report.ok) throw new Error(`${what} fails the buddy checks: ${report.problems.slice(0, 3).map(p => `${p.where ? p.where + ': ' : ''}${p.message}`).join('; ')}`);
}

/* Each picture once, named by its hash, in `dir` (served at `at`); her JSON points at them. Only pictures
   in a known type are taken, and the prompt kit is left out. Every picture is held to the reader's cap
   for one image, and every pose's animation to the AVIF walk a page does before it decodes: the size,
   the picture count it says, the pixel budget. All of it is checked before anything is written. */
export function unpackBuddy(text, dir, at, r) {
  if (!r) throw new Error('unpackBuddy needs the reader\'s rules: await fileRules()');
  if (text.length > r.CAPS.file) throw new Error(`a buddy file over ${r.CAPS.file} bytes`);
  const file = JSON.parse(text);
  if (file?.app !== 'desktop-buddies' || ![1, 2, 3].includes(file.version) || !file.buddy) throw new Error('not a Desktop Buddies file this build knows');
  const { kit, ...b } = file.buddy;
  const seen = new Map(), files = new Map();
  let bytes = 0;
  const put = (src, where, pictures) => {
    if (typeof src !== 'string' || src.length > r.LIMIT.image) throw new Error(`${where}: a picture bigger than ${r.LIMIT.image} bytes, the most one image may be`);
    const m = /^data:([a-z/]+);base64,([A-Za-z0-9+/=]+)$/.exec(src);
    if (!m || !MIME[m[1]]) throw new Error(`${where}: a picture that isn't a known image: ${src.slice(0, 40)}`);
    if (seen.has(src)) return seen.get(src);
    const buf = Buffer.from(m[2], 'base64');
    if (pictures !== undefined) {
      let h;
      try { h = r.avifHeader(new Uint8Array(buf.buffer, buf.byteOffset, buf.length)); }
      catch (e) { throw new Error(`${where}: not an animated AVIF the app can play: ${e instanceof Error ? e.message : e}`); }
      if (h.frames !== pictures) throw new Error(`${where}: says ${pictures} pictures but holds ${h.frames}`);
    }
    const name = createHash('sha256').update(buf).digest('hex').slice(0, 16) + MIME[m[1]];
    files.set(name, buf); bytes += buf.length;
    const url = `${at}/${name}`; seen.set(src, url); return url;
  };
  b.base = { ...b.base, src: put(b.base?.src, 'main image') };
  for (const [k, p] of Object.entries(b.poses || {})) {
    b.poses[k] = { ...p, frames: p.frames.map((f, i) => f.src === undefined || f.at !== undefined ? f : { ...f, src: put(f.src, `${k} frame ${i + 1}`) }), ...(p.anim ? { anim: { ...p.anim, src: put(p.anim.src, `${k} animation`, p.anim.n) } } : {}) };
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, buf] of files) fs.writeFileSync(path.join(dir, name), buf);
  fs.writeFileSync(path.join(dir, 'buddy.json'), JSON.stringify(b));
  return { buddy: b, pictures: seen.size, bytes };
}

/* ---------- what the build reads and writes ---------- */

/* A file in --art, by its path inside it, or null if it isn't there. Read only from inside --art: a
   link anywhere on the way, or a path that resolves outside it, stops the build before a byte is read. */
export function readArt(art, rel) {
  const root = fs.realpathSync(art);
  let at = root;
  for (const part of rel.split('/')) {
    if (!part || part === '.' || part === '..') throw new Error(`--art: ${rel} isn't a plain path inside it`);
    at = path.join(at, part);
    let st;
    try { st = fs.lstatSync(at); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; }
    if (st.isSymbolicLink()) throw new Error(`--art: ${path.relative(root, at)} is a link; the build reads only files inside --art`);
  }
  const real = fs.realpathSync(at);
  if (!real.startsWith(root + path.sep) || !fs.lstatSync(real).isFile()) throw new Error(`--art: ${rel} isn't a file inside --art`);
  return fs.readFileSync(real);
}
/* The names in a folder of --art, read the same way: [] if it isn't there. */
function listArt(art, rel) {
  const root = fs.realpathSync(art), at = path.join(root, rel);
  let st;
  try { st = fs.lstatSync(at); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  if (st.isSymbolicLink()) throw new Error(`--art: ${rel} is a link; the build reads only files inside --art`);
  return st.isDirectory() ? fs.readdirSync(at) : [];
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

/* ---------- her poses as still pictures, for the page ---------- */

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

/* One still per pose the page shows: its held frame. A frame that's a picture is used as it is; a frame in
   an animated AVIF (format 3) is taken out of it by pose-stills.py, cropped to her box, as WebP. Pillow
   reads AVIF from 11.3: `python` is a Python that has it (SITE_PYTHON, or python3). */
export function poseStills(buddy, keys, dir, at, python = process.env.SITE_PYTHON || 'python3') {
  const stills = {}, jobs = [];
  for (const key of keys) {
    const p = buddy.poses?.[key];
    const f = p?.frames?.length ? heldFrame(p.frames) : null;
    if (!f && key === 'stand') { stills[key] = { src: buddy.base.src }; continue; }
    if (!f) continue;
    if (f.src !== undefined && f.at === undefined) { stills[key] = { src: f.src }; continue; }
    if (!p.anim) continue;
    const local = path.join(dir, path.basename(p.anim.src));
    const name = `still-${createHash('sha256').update(JSON.stringify([p.anim.src, f.at, f.bb])).digest('hex').slice(0, 16)}.webp`;
    jobs.push({ key, job: { in: local, at: f.at || 0, bb: f.bb, out: path.join(dir, name) }, src: `${at}/${name}` });
  }
  if (jobs.length) {
    let res;
    try {
      res = execFileSync(python, [path.join(SITE, 'pose-stills.py')], { input: JSON.stringify({ jobs: jobs.map(j => j.job) }), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      throw new Error(`Rumi's poses ${jobs.map(j => j.key).join(', ')} are animated AVIF, and ${python} couldn't make stills of them (${String(e.stderr || e.message).trim().split('\n').pop()}). Set SITE_PYTHON to a Python with Pillow 11.3 or later, or build with --no-rumi.`);
    }
    const { sizes } = JSON.parse(res);
    jobs.forEach((j, i) => { stills[j.key] = { src: j.src, w: sizes[i][0], h: sizes[i][1] }; });
  }
  return stills;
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
  const shots = o.shots;
  const shot = (name, alt, cls = 'shot') => shots.has(name) ? `<img class="${cls}" src="/shots/${name}.webp" width="1600" height="900" alt="${esc(alt)}" loading="lazy" decoding="async">` : '';
  const pose = (key, alt) => {
    const st = o.stills?.[key];
    return st ? `<img class="pose pose-${key}" src="${st.src}"${st.w ? ` width="${st.w}" height="${st.h}"` : ''} alt="${esc(alt)}" loading="lazy" decoding="async">` : '';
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
    rumiData: o.buddy ? '/buddy/rumi/buddy.json' : ''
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

export async function buildSite(opt = {}) {
  if (opt.layout !== undefined) throw new Error('there is one layout now; --layout is gone');
  const out = path.resolve(opt.out || path.join(SITE, 'dist'));
  const origin = (opt.host ? `https://${opt.host}` : opt.origin || DEFAULT_ORIGIN).replace(/\/$/, '');
  if (!/^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(origin)) throw new Error(`--host must be a plain host name, like buddies.exvanitas.ai: ${origin}`);
  const version = opt.version || repoVersion();
  const ga = gaId(opt.ga);
  const art = opt.art ? path.resolve(opt.art) : null;
  if (art && !fs.statSync(art, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`--art: no folder at ${art}`);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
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

  const reader = art ? await fileRules() : null;
  let buddy = null;
  const rumi = art && opt.rumi !== false ? readArt(art, 'rumi.buddy') : null;
  if (rumi) {
    checkBuddy(reader, rumi, 'rumi.buddy');
    buddy = unpackBuddy(rumi.toString('utf8'), path.join(out, claim('buddy/rumi/', 'the landing page\'s Rumi')), '/buddy/rumi', reader).buddy;
  }
  const shots = new Set();
  if (art) for (const f of listArt(art, 'shots')) if (/^[\w-]+\.webp$/.test(f)) { write(`shots/${f}`, readArt(art, `shots/${f}`), 'the shots'); shots.add(f.slice(0, -5)); }
  const stills = buddy ? poseStills(buddy, poseSlots(fs.readFileSync(path.join(SITE, 'pages', 'landing.html'), 'utf8')), path.join(out, 'buddy/rumi'), '/buddy/rumi', opt.python) : {};
  const gallery = await galleryBuddies(opt, art, out, reader, claim, write);
  if ((buddy || gallery.length) && !opt.noStage) await stageScript(path.join(out, claim('stage.js', 'the stage')));

  const o = { origin, version, ga, buddy, shots, stills, wall: colourKnobs(baseCss).wall };
  const words = content({ version, rumi: Boolean(buddy) });
  const pages = { 'index.html': landing(o, words), 'gallery/index.html': documentOf(o, galleryIndex(gallery)), 'docs/index.html': docsHome(o), 'privacy/index.html': privacyPage(o), '404.html': notFound(o) };
  for (const b of gallery) pages[`gallery/${b.slug}/index.html`] = documentOf(o, buddyPage(b, reportLink(b)));
  for (const d of DOCS) pages[`docs/${d.slug}/index.html`] = docPage(o, d);
  for (const [f, html] of Object.entries(pages)) write(f, html, 'a page');
  const urls = Object.keys(pages).filter(f => f !== '404.html').map(f => `${origin}/${f.replace(/index\.html$/, '')}`);
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`, 'the site');
  write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, 'the site');
  write('.htaccess', htaccess(new URL(origin).host, ga), 'the site');
  return { out, pages, origin, buddy: Boolean(buddy), shots: [...shots], gallery: gallery.map(b => b.slug) };
}

/* ---------- the gallery's buddies ---------- */

/* The poses her own page shows under her, when she has them. */
const STRIP = ['sit', 'dance', 'eat', 'sleep'];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/* Each record whose file is in --art: read only from inside it, checked against the size and SHA-256 it
   pins, then by the app's own validator, then unpacked in her own folder, /gallery/<slug>/art/, which
   nothing else on the site writes to, with stills of her card's pose and her page's poses, and the file
   itself copied byte for byte to /gallery/<slug>/<Name>.buddy for the download.
   `opt.gallery` stands in for buddies.json (tests). */
export async function galleryBuddies(opt, art, out, reader, claim, write) {
  const records = checkRecords(opt.gallery ?? JSON.parse(fs.readFileSync(path.join(SITE, 'gallery', 'buddies.json'), 'utf8')));
  const list = [];
  for (const r of records) {
    if (!art || (r.slug === 'rumi' && opt.rumi === false)) continue;
    const bytes = readArt(art, r.file);
    if (!bytes) continue;
    if (bytes.length !== r.bytes || sha256(bytes) !== r.sha256) throw new Error(`gallery: ${r.file} isn't the file ${r.slug}'s record approves (${bytes.length} bytes, sha256 ${sha256(bytes)}). Update the record only for a file that's been checked.`);
    checkBuddy(reader, bytes, `gallery: ${r.file}`);
    const text = bytes.toString('utf8'), file = JSON.parse(text);
    if (file.buddy?.name !== r.name) throw new Error(`gallery: ${r.file} is ${JSON.stringify(file.buddy?.name)}, not ${r.name}`);
    const at = `/gallery/${r.slug}/art`, dir = path.join(out, claim(`gallery/${r.slug}/art/`, `${r.slug}'s pictures`));
    const { buddy: b } = unpackBuddy(text, dir, at, reader);
    const pose = r.pose || 'stand';
    const st = poseStills(b, [...new Set([pose, 'stand', ...STRIP])], dir, at, opt.python);
    const download = `/gallery/${r.slug}/${fileName(r.name)}`;
    write(download.slice(1), bytes, `${r.slug}'s download`);
    list.push({
      ...r, version: file.version, poses: Object.keys(b.poses || {}).length, data: `${at}/buddy.json`, download,
      still: st[pose] || st.stand, stills: STRIP.filter(k => k !== pose && st[k]).map(k => ({ key: k, still: st[k] }))
    });
  }
  return list;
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
