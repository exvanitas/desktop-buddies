/* The gallery: buddies to download, each with a card on /gallery/ and a page of her own.

   Who's in it is site/gallery/buddies.json, one record per buddy. Her .buddy file isn't in the repo: it's
   read from --art at build time, like Rumi on the landing page, and the record pins it by size and SHA-256,
   so the bytes that reach the site are the ones that were approved. A record whose file isn't in --art is
   left out. The build also runs the app's own checks on each file (packages/validate-buddy). */
import { DISCORD } from './content.mjs';
import { esc } from './md.mjs';

const REPO = 'https://github.com/exvanitas/desktop-buddies';
/* Where an artist writes to have their art taken down: an email address. The gallery and each buddy's
   page name it beside the report link; empty, they show the report link alone. */
export const TAKEDOWN = 'severian@exvanitas.ai';

/* The licences a buddy can have. `note` is what the licence lets you do, in a line. */
export const LICENCES = {
  'all-rights-reserved': { label: 'All rights reserved', note: 'Use her in Desktop Buddies. Copying or changing the art needs the artist\'s permission.' },
  'cc-by-4.0': { label: 'CC BY 4.0', link: 'https://creativecommons.org/licenses/by/4.0/', note: 'Share her and change her, crediting the artist.' },
  'cc-by-nc-4.0': { label: 'CC BY-NC 4.0', link: 'https://creativecommons.org/licenses/by-nc/4.0/', note: 'Share her and change her, crediting the artist, for non-commercial use only: nothing mainly meant for commercial advantage or money.' },
  cc0: { label: 'CC0', link: 'https://creativecommons.org/publicdomain/zero/1.0/', note: 'No rights kept: do anything with her.' },
  mit: { label: 'MIT', link: `${REPO}/blob/main/LICENSE`, note: 'Drawn in code, and under the same licence as the code.' }
};

const FIELDS = ['slug', 'name', 'file', 'bytes', 'sha256', 'artist', 'licence', 'artNotMine', 'permission', 'about', 'pose', 'added'];
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

/* The records, checked: a field it doesn't know is refused, like the file's own; the artist's link is
   https only; "art not mine" needs how the artist said yes. Throws on the first problem. */
export function checkRecords(list) {
  if (!Array.isArray(list)) throw new Error('gallery: buddies.json is not a list');
  const seen = new Set();
  return list.map((r, i) => {
    const where = `gallery: record ${i + 1}${r?.slug ? ` (${r.slug})` : ''}`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error(`${where}: not a record`);
    for (const k of Object.keys(r)) if (!FIELDS.includes(k)) throw new Error(`${where}: unknown field ${k}`);
    if (!SLUG.test(r.slug || '')) throw new Error(`${where}: slug is a-z 0-9 -, 1 to 48`);
    if (seen.has(r.slug)) throw new Error(`${where}: slug used twice`);
    seen.add(r.slug);
    if (typeof r.name !== 'string' || !r.name.trim() || r.name.length > 64) throw new Error(`${where}: name`);
    if (typeof r.file !== 'string' || !/^[\w-]+(\/[\w-]+)*\.buddy$/.test(r.file)) throw new Error(`${where}: file is a .buddy path inside --art`);
    if (!Number.isInteger(r.bytes) || r.bytes < 1) throw new Error(`${where}: bytes`);
    if (!/^[0-9a-f]{64}$/.test(r.sha256 || '')) throw new Error(`${where}: sha256`);
    const a = r.artist;
    if (!a || typeof a.name !== 'string' || !a.name.trim() || Object.keys(a).some(k => k !== 'name' && k !== 'link')) throw new Error(`${where}: artist is { name, link }`);
    if (a.link !== undefined && !/^https:\/\/[^\s"<>]+$/.test(a.link)) throw new Error(`${where}: the artist's link is https only`);
    if (typeof r.licence !== 'string' || !Object.hasOwn(LICENCES, r.licence)) throw new Error(`${where}: licence is one of ${Object.keys(LICENCES).join(', ')}`);
    if (typeof r.artNotMine !== 'boolean') throw new Error(`${where}: artNotMine is true or false`);
    if (r.artNotMine && (typeof r.permission !== 'string' || !r.permission.trim())) throw new Error(`${where}: art that isn't the uploader's needs a permission note`);
    if (typeof r.about !== 'string' || !r.about.trim() || r.about.length > 300) throw new Error(`${where}: about, up to 300 characters`);
    if (r.pose !== undefined && !/^[\w-]+$/.test(r.pose)) throw new Error(`${where}: pose`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.added || '')) throw new Error(`${where}: added is a date`);
    return r;
  });
}

/* ---------- the pages' pieces ---------- */

export const mb = bytes => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
/* The file name she downloads as: her name, kept to what every system takes. */
export const fileName = name => `${name.replace(/[^\w -]/g, '').trim().replace(/\s+/g, '-') || 'buddy'}.buddy`;
const artistLink = a => a.link ? `<a href="${esc(a.link)}">${esc(a.name)}</a>` : esc(a.name);
const licenceOf = r => { const l = LICENCES[r.licence]; return l.link ? `<a href="${esc(l.link)}">${esc(l.label)}</a>` : esc(l.label); };
/* words for a screen reader only, after what the control shows */
const vh = text => `<span class="vh">${esc(text)}</span>`;
/* a still's size, read by the build from the picture itself: whole numbers, or left out */
const still = (st, alt, cls) => st ? `<img class="${cls}" src="${esc(st.src)}"${Number.isInteger(st.w) && Number.isInteger(st.h) ? ` width="${st.w}" height="${st.h}"` : ''} alt="${esc(alt)}" loading="lazy" decoding="async">` : '';

/* `b`: a record with what the build read from her file: { ...record, poses, needs, data, still, stills, download } */
function card(b) {
  return `<li><article class="win g-card" data-surface="${esc(b.slug)}">
  <div class="tb"><span>${esc(fileName(b.name))}</span></div>
  <div class="g-floor">${still(b.still, b.name, 'pose')}</div>
  <div class="wb">
    <h2><a href="/gallery/${b.slug}/">${esc(b.name)}</a></h2>
    <p class="by">By ${artistLink(b.artist)}</p>
    <p>${esc(b.about)}</p>
    <p class="facts">${b.poses} poses · ${mb(b.bytes)} · ${esc(LICENCES[b.licence].label)}</p>
    <div class="cta"><a class="btn go sm" href="${b.download}" download data-download="${esc(fileName(b.name))}">Download${vh(` ${b.name}`)}</a><button class="btn sm" type="button" data-call="${b.data}" hidden>Let her out${vh(`: ${b.name}`)}</button></div>
  </div>
</article></li>`;
}

const takedownLine = () => TAKEDOWN ? ` Your art here without your say? Write to <a href="mailto:${esc(TAKEDOWN)}">${esc(TAKEDOWN)}</a> and we'll look into it.` : '';
const SHARE = () => `<article class="win g-share" id="share" data-surface="share">
  <div class="tb"><h2>Share your own</h2></div>
  <div class="wb">
    <p>Made a buddy? Show her in <a href="${DISCORD}">the Discord</a>, in #desktop-buddies: export her from the Manager and post the file.</p>
    <p>The gallery is picked by hand for now. If you drew her and you'd like her here, say so in the Discord. A buddy gets in when the art is yours, or its artist has said yes.</p>
    <p class="fine">Something here that shouldn't be? Every buddy's page has a report link.${takedownLine()}</p>
  </div>
</article>`;

export function galleryIndex(list) {
  const cards = list.length
    ? `<ul class="g-cards">\n${list.map(card).join('\n')}\n</ul>`
    : '<article class="win g-empty" data-surface="empty"><div class="tb"><span>Gallery</span></div><div class="wb"><p>No buddies here yet.</p></div></article>';
  return {
    path: '/gallery/', title: 'Gallery · Desktop Buddies', here: 'gallery',
    description: 'Buddies to download for Desktop Buddies: try each one on the page, then bring her home as one .buddy file.',
    styles: ['base.css', 'gallery.css'], scripts: list.length ? ['stage.js', 'gallery.js'] : [], bodyClass: 'gallery-page',
    body: `<div class="stage" id="stage" data-buddy="" aria-hidden="true"></div>
<main class="gallery">
<article class="win g-intro" data-surface="intro" data-cut="top">
  <div class="tb"><span>Gallery</span></div>
  <div class="wb">
    <h1>Buddies to bring home</h1>
    <p>Each one is a single <code>.buddy</code> file. Download her, then in the Manager choose Import, or drag her in.</p>
    <p class="g-try" hidden>Let one out to try her here first: she walks on these windows, and you can pick her up and throw her.</p>
    <p><button class="btn sm" type="button" id="home" hidden>Send them home</button></p>
  </div>
</article>
${cards}
${SHARE()}
</main>`
  };
}

/* The first release that opens each file version: 4 has pose hints (a blink, a seat line). */
const NEEDS = { 2: '1.0.0', 3: '1.0.1', 4: '1.1.0' };
export const needs = version => NEEDS[version] || '1.0.1';

export function buddyPage(b, report, takedown = TAKEDOWN) {
  if (takedown && !/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(takedown)) throw new Error(`gallery: the takedown address isn't an email address: ${takedown}`);
  const l = LICENCES[b.licence];
  const strip = (b.stills || []).map(s => still(s.still, `${b.name}: ${s.key}`, 'pose')).join('');
  return {
    path: `/gallery/${b.slug}/`, title: `${b.name} · Desktop Buddies gallery`, here: 'gallery',
    description: `${b.name}, a buddy for Desktop Buddies, by ${b.artist.name}. ${b.about}`.slice(0, 200),
    styles: ['base.css', 'gallery.css'], scripts: ['stage.js', 'gallery.js'], bodyClass: 'gallery-page',
    body: `<div class="stage" id="stage" data-buddy="${b.data}" aria-hidden="true"></div>
<main class="gallery one">
<article class="win g-her" data-surface="her" data-cut="top">
  <div class="tb"><span>${esc(fileName(b.name))}</span></div>
  <div class="wb g-her-body">
    <div class="g-portrait">${still(b.still, b.name, 'pose')}</div>
    <div>
      <p class="crumb"><a href="/gallery/">Gallery</a></p>
      <h1>${esc(b.name)}</h1>
      <p class="by">By ${artistLink(b.artist)}</p>
      <p>${esc(b.about)}</p>
      <div class="cta"><a class="btn go" href="${b.download}" download data-download="${esc(fileName(b.name))}">Download ${esc(b.name)}</a><button class="btn" type="button" data-call="${b.data}" hidden>Let another out${vh(`: ${b.name}`)}</button><button class="btn" type="button" id="home" hidden>Send them home</button></div>
      <p class="fine">${esc(fileName(b.name))}, ${mb(b.bytes)}, for Desktop Buddies ${needs(b.version)} or later. In the Manager, choose Import, or drag her in.</p>
    </div>
  </div>
  ${strip ? `<p class="poses">${strip}</p>` : ''}
</article>
<article class="win g-facts" data-surface="facts">
  <div class="tb"><h2>About this file</h2></div>
  <div class="wb">
    <dl>
      <dt>Art</dt><dd>${artistLink(b.artist)}</dd>
      <dt>Licence</dt><dd>${licenceOf(b)}. ${esc(l.note)}</dd>
      ${b.artNotMine ? `<dt>Permission</dt><dd>${esc(b.permission)}</dd>` : ''}
      <dt>Poses</dt><dd>${b.poses}</dd>
      <dt>Added</dt><dd>${esc(b.added)}</dd>
      <dt>SHA-256</dt><dd><code>${b.sha256}</code></dd>
    </dl>
    <p class="fine">${takedown
      ? `Is this your art, shared without your say? Write to <a href="mailto:${esc(takedown)}">${esc(takedown)}</a> and we'll look into it. Something else wrong with her? <a href="${esc(report)}">Report her</a>.`
      : `Is this your art, shared without your say? Or something else wrong with her? <a href="${esc(report)}">Report her</a>.`}</p>
  </div>
</article>
</main>`
  };
}

export const reportLink = b => `${REPO}/issues/new?title=${encodeURIComponent(`Gallery report: ${b.name} (${b.slug})`)}`;
