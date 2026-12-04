import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildSite } from '../build.mjs';
import { buddyPage, checkRecords, fileName, LICENCES, mb, needs, TAKEDOWN } from '../gallery.mjs';
import { WEBP } from './python.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-gallery-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const sha = b => createHash('sha256').update(b).digest('hex');

/* the repo's clean sample buddy, Olive (format 2), as a gallery file */
const SAMPLE = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'packages/test-support/fixtures/sample.json'));
const record = (over = {}) => ({
  slug: 'olive', name: 'Olive', file: 'gallery/olive.buddy', bytes: SAMPLE.length, sha256: sha(SAMPLE),
  artist: { name: 'Someone', link: 'https://example.com/someone' }, licence: 'cc-by-4.0', artNotMine: false,
  about: 'A test buddy.', pose: 'wave', added: '2026-12-04', ...over
});
const artWith = (name, files) => {
  const art = path.join(tmp, name);
  fs.mkdirSync(art, { recursive: true });
  for (const [f, bytes] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(art, f)), { recursive: true }); fs.writeFileSync(path.join(art, f), bytes); }
  return art;
};

describe('the records', () => {
  it('the repo\'s own pass: Rumi by Eslezer, Pip under MIT', () => {
    const list = checkRecords(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'gallery', 'buddies.json'), 'utf8')));
    expect(list.map(r => r.slug)).toEqual(['rumi', 'pip']);
    expect(list[0]).toMatchObject({ name: 'Rumi', artist: { name: 'Eslezer', link: 'https://github.com/Eslezer' }, artNotMine: true });
    expect(list[1]).toMatchObject({ name: 'Pip', licence: 'mit' });
    expect(fs.readFileSync(path.join(import.meta.dirname, '..', 'gallery', 'buddies.json'), 'utf8')).not.toMatch(/\u2014|\u2013/);
  });
  it('refuse what they don\'t know, and art not the uploader\'s without a permission note', () => {
    expect(() => checkRecords([record({ extra: 1 })])).toThrow(/unknown field extra/);
    expect(() => checkRecords([record({ artNotMine: true })])).toThrow(/permission note/);
    expect(checkRecords([record({ artNotMine: true, permission: 'The artist said yes on the pull request.' })])).toHaveLength(1);
    expect(() => checkRecords([record({ licence: 'cc-by-sa-4.0' })])).toThrow(/licence is one of/);
    expect(() => checkRecords([record({ artist: { name: 'X', link: 'http://example.com' } })])).toThrow(/https only/);
    expect(() => checkRecords([record({ artist: { name: 'X', link: 'javascript:alert(1)' } })])).toThrow(/https only/);
    expect(() => checkRecords([record({ artist: { name: 'X', email: 'a@b' } })])).toThrow(/artist is/);
    expect(() => checkRecords([record({ slug: 'Olive' })])).toThrow(/slug/);
    expect(() => checkRecords([record({ slug: '-o' })])).toThrow(/slug/);
    expect(() => checkRecords([record(), record()])).toThrow(/used twice/);
    expect(() => checkRecords([record({ file: '../olive.buddy' })])).toThrow(/file/);
    expect(() => checkRecords([record({ sha256: 'abc' })])).toThrow(/sha256/);
  });
  it('every licence says what it lets you do', () => {
    for (const [k, l] of Object.entries(LICENCES)) { expect(l.label, k).toBeTruthy(); expect(l.note, k).toBeTruthy(); if (l.link) expect(l.link, k).toMatch(/^https:\/\//); }
  });
  it('name the download, the size and the version she needs plainly', () => {
    expect(fileName('Rumi')).toBe('Rumi.buddy');
    expect(fileName('Big Pip!')).toBe('Big-Pip.buddy');
    expect(fileName('../..')).toBe('buddy.buddy');
    expect(mb(4749851)).toBe('4.7 MB');
    expect(mb(204)).toBe('1 KB');
    expect([needs(2), needs(3)]).toEqual(['1.0.0', '1.0.1']);
  });
});

describe('the takedown address', () => {
  const b = { ...record(), version: 2, poses: 18, data: '/gallery/olive/art/buddy.json', download: '/gallery/olive/0123abcd/Olive.buddy', still: null, stills: [] };
  /* the owner's decision is an address and a report link: no promise she comes down before anyone looks */
  it('is one constant, shown on her page as a plain mailto link', () => {
    expect(TAKEDOWN).toBe('severian@exvanitas.ai');
    expect(buddyPage(b, 'https://example.com/report').body).toContain('Write to <a href="mailto:severian@exvanitas.ai">severian@exvanitas.ai</a> and we\'ll look into it.');
  });
  it('left empty, her page has the report link alone', () => {
    const body = buddyPage(b, 'https://example.com/report', '').body;
    expect(body).toContain('<a href="https://example.com/report">Report her</a>.');
    expect(body).not.toContain('mailto:');
  });
  it('promises nothing it can\'t keep', () => {
    for (const t of [TAKEDOWN, '']) expect(buddyPage(b, 'https://example.com/report', t).body).not.toMatch(/comes down|taken down|removed/);
  });
  it('once set, is named beside the report link, and must be an email address', () => {
    const body = buddyPage(b, 'https://example.com/report', 'takedown@example.com').body;
    expect(body).toContain('Write to <a href="mailto:takedown@example.com">takedown@example.com</a> and we\'ll look into it.');
    expect(body).toContain('<a href="https://example.com/report">Report her</a>.');
    expect(() => buddyPage(b, 'x', 'not an address')).toThrow(/email/);
    expect(() => buddyPage(b, 'x', 'a@b.co"><script>')).toThrow(/email/);
  });
});

describe('the gallery in the build', () => {
  it.skipIf(!WEBP)('a card, her page, and the file byte for byte, all on the site', async () => {
    const out = path.join(tmp, 'one');
    const art = artWith('art-one', { 'gallery/olive.buddy': SAMPLE });
    const r = await buildSite({ out, art, version: '1.0.1', ga: '', noStage: true, gallery: [record()] });
    expect(r.gallery).toEqual(['olive']);
    const index = read(out, 'gallery/index.html');
    expect(index).toContain('<article class="win g-card" data-surface="olive">');
    const download = `/gallery/olive/${sha(SAMPLE).slice(0, 8)}/Olive.buddy`;
    expect(index).toContain(`href="${download}" download data-download="Olive.buddy"`);
    expect(index).toContain('data-call="/gallery/olive/art/buddy.json"');
    expect(index).toMatch(/<img class="pose" src="\/gallery\/olive\/art\/still-[0-9a-f]{16}\.webp"/);
    expect(index).toContain('src="/stage.js"');
    /* the first window's top is the page's top, not ground */
    expect(index).toContain('data-surface="intro" data-cut="top"');
    expect(fs.readFileSync(path.join(out, download)).equals(SAMPLE)).toBe(true);
    const page = read(out, 'gallery/olive/index.html');
    expect(page).toContain('data-buddy="/gallery/olive/art/buddy.json"');
    expect(page).toContain(`<code>${sha(SAMPLE)}</code>`);
    expect(page).toContain('<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>');
    expect(page).toContain('for Desktop Buddies 1.0.0 or later');
    expect(page).toContain('https://github.com/exvanitas/desktop-buddies/issues/new?title=Gallery%20report%3A%20Olive%20(olive)');
    expect(page).toContain('<link rel="canonical" href="https://buddies.exvanitas.ai/gallery/olive/">');
    expect(page).not.toContain('Permission');
    /* the takedown address, as a plain mailto link, on the gallery and on her page */
    for (const html of [index, page]) expect(html).toContain('<a href="mailto:severian@exvanitas.ai">severian@exvanitas.ai</a>');
    for (const f of ['gallery/index.html', 'gallery/olive/index.html']) {
      const html = read(out, f);
      expect(html, f).toContain('http-equiv="Content-Security-Policy"');
      expect(html, f).toContain('og:image');
      expect(html, f).not.toMatch(/<script>|googletagmanager|style="|\u2014|\u2013/);
      expect(html.match(/<nav class="taskbar"[\s\S]*?<\/nav>/)[0], f).toContain('<a href="/gallery/" aria-current="page">Gallery</a>');
    }
    expect(read(out, 'sitemap.xml')).toContain('<loc>https://buddies.exvanitas.ai/gallery/olive/</loc>');
    expect(read(out, '.htaccess')).toMatch(/AddType application\/octet-stream \.buddy[\s\S]*<FilesMatch "\\\.buddy\$">\s*Header set Content-Disposition "attachment"/);
  });
  it.skipIf(!WEBP)('a permission note shows on her page when the art isn\'t the uploader\'s', async () => {
    const out = path.join(tmp, 'perm');
    const art = artWith('art-perm', { 'gallery/olive.buddy': SAMPLE });
    await buildSite({ out, art, version: '1.0.1', ga: '', noStage: true, gallery: [record({ artNotMine: true, permission: 'The artist said yes, in writing.' })] });
    expect(read(out, 'gallery/olive/index.html')).toContain('<dt>Permission</dt><dd>The artist said yes, in writing.</dd>');
  });
  it('leaves out a buddy whose file is missing, and says the gallery is empty', async () => {
    const out = path.join(tmp, 'none');
    const r = await buildSite({ out, art: artWith('art-none', {}), version: '1.0.1', ga: '', noStage: true, gallery: [record()] });
    expect(r.gallery).toEqual([]);
    const index = read(out, 'gallery/index.html');
    expect(index).toContain('No buddies here yet.');
    expect(index).not.toMatch(/stage\.js|gallery\.js|data-call/);
    expect(fs.existsSync(path.join(out, 'gallery/olive'))).toBe(false);
  });
  it('stops on a file that isn\'t the one its record approves', async () => {
    const changed = Buffer.concat([SAMPLE.subarray(0, -1), Buffer.from(' ')]);
    const art = artWith('art-changed', { 'gallery/olive.buddy': changed });
    await expect(buildSite({ out: path.join(tmp, 'changed'), art, version: '1.0.1', ga: '', noStage: true, gallery: [record()] })).rejects.toThrow(/isn't the file olive's record approves/);
  });
  it('stops on a file that fails the app\'s checks, even when its record pins it', async () => {
    const bad = Buffer.from(JSON.stringify({ app: 'desktop-buddies', version: 2, buddy: { name: 'Olive', base: { src: 'data:image/png;base64,ZmFrZQ==' }, poses: {} } }));
    const art = artWith('art-bad', { 'gallery/olive.buddy': bad });
    await expect(buildSite({ out: path.join(tmp, 'bad'), art, version: '1.0.1', ga: '', noStage: true, gallery: [record({ bytes: bad.length, sha256: sha(bad) })] })).rejects.toThrow(/fails the buddy checks/);
  });
  it('stops on a file whose buddy isn\'t the one the record names', async () => {
    const art = artWith('art-name', { 'gallery/olive.buddy': SAMPLE });
    await expect(buildSite({ out: path.join(tmp, 'name'), art, version: '1.0.1', ga: '', noStage: true, gallery: [record({ name: 'Ivy' })] })).rejects.toThrow(/not Ivy/);
  });
  it('stops when --art isn\'t a folder', async () => {
    await expect(buildSite({ out: path.join(tmp, 'no-art'), art: path.join(tmp, 'not-there'), version: '1.0.1', ga: '', noStage: true, gallery: [record()] })).rejects.toThrow(/--art: no folder/);
  });
  it.skipIf(!WEBP)('--no-rumi leaves her card out too', async () => {
    const art = artWith('art-rumi', { 'gallery/olive.buddy': SAMPLE });
    const r = await buildSite({ out: path.join(tmp, 'no-rumi'), art, rumi: false, version: '1.0.1', ga: '', noStage: true, gallery: [record({ slug: 'rumi' }), record()] });
    expect(r.gallery).toEqual(['olive']);
  });
  it.skipIf(!WEBP)('shows a name, artist and about that hold markup as text, on the card and on her page', async () => {
    const name = '<i>Ol</i>ive & "Co"', f = JSON.parse(SAMPLE.toString('utf8'));
    f.buddy.name = name;
    const bytes = Buffer.from(JSON.stringify(f));
    const out = path.join(tmp, 'markup');
    const r = record({ name, bytes: bytes.length, sha256: sha(bytes), artist: { name: '<script>alert(1)</script>', link: 'https://example.com/a?x=1&y=2' }, about: '<img src=x onerror=alert(1)> & <b>bold</b>' });
    await buildSite({ out, art: artWith('art-markup', { 'gallery/olive.buddy': bytes }), version: '1.0.1', ga: '', noStage: true, gallery: [r] });
    for (const f of ['gallery/index.html', 'gallery/olive/index.html']) {
      const html = read(out, f);
      expect(html, f).toContain('&lt;i&gt;Ol&lt;/i&gt;ive &amp; &quot;Co&quot;');
      expect(html, f).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(html, f).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &lt;b&gt;bold&lt;/b&gt;');
      expect(html, f).toContain('href="https://example.com/a?x=1&amp;y=2"');
      expect(html, f).not.toMatch(/<i>Ol|<script>alert|<img src=x|<b>bold/);
    }
  });
});
