import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as words from '../setup/ui/words';
import { shownProgress, CAP } from '../setup/ui/progress';
import { readArtJson } from '../setup/ui/art';

describe('the setup window\'s words', () => {
  it('says installing or updating, with the version', () => {
    expect(words.installing('1.0.2', null)).toEqual({ title: 'Installing Desktop Buddies', sub: '1.0.2 · just for you, no admin prompt' });
    expect(words.installing('1.0.2', '1.0.1').title).toBe('Updating Desktop Buddies');
  });
  it('asks before closing a running copy, and says what stays', () => {
    const a = words.asking('1.0.2', '1.0.1');
    expect(a.title).toBe('Update Desktop Buddies?');
    expect(a.sub).toContain('updates to 1.0.2');
    expect(a.sub).toContain('Start with Windows');
    expect(words.asking('1.0.2', '1.0.2').sub).toContain('installs 1.0.2 again');
    expect([a.yes, a.no]).toEqual(['Update', 'Not now']);
  });
  it('has words for every ending outcome.rs names, and the code where it\'s unknown', () => {
    const states: words.Ending[] = ['done', 'installed', 'cancelled', 'stopped', 'bad-payload', 'no-temp', 'not-started',
      'busy', 'not-closed', 'files', 'not-registered', 'webview2', 'shortcut', 'folder', 'other'];
    const outcome = readFileSync(new URL('../setup/src/outcome.rs', import.meta.url), 'utf8');
    const keys = [...outcome.matchAll(/Outcome::\w+(?:\(_\))? => "([a-z0-9-]+)"/g)].map(m => m[1]);
    expect([...keys, 'installed'].sort()).toEqual([...states].sort());
    for (const s of states) {
      const l = words.ended(s, 7);
      expect(l.title.length).toBeGreaterThan(0);
      expect(l.sub.length).toBeGreaterThan(0);
    }
    expect(words.ended('done', 0)).toEqual(words.done);
    expect(words.ended('other', 1223).sub).toContain('1223');
    expect(words.ended('bad-payload', 10).sub).toContain('nothing was installed');
    expect(words.ended('busy', 21).sub).toContain('Another Desktop Buddies setup is running');
  });
  it('says where to open it when it installed but didn\'t open', () => {
    expect(words.ended('installed', 0)).toEqual({ title: 'Installed', sub: "Desktop Buddies didn't open by itself. Open it from the Start menu." });
  });
  it('never uses an em dash', () => {
    const all = JSON.stringify([words.installing('1', '0'), words.asking('1', '0'), words.done, words.close,
      ...(['installed', 'cancelled', 'stopped', 'bad-payload', 'no-temp', 'not-started', 'busy', 'not-closed', 'files', 'not-registered', 'webview2', 'shortcut', 'folder', 'other'] as const).map(s => words.ended(s, 3))]);
    expect(all).not.toMatch(/—/);
  });
});

describe('Rumi on the line', () => {
  it('keeps walking with no reports, but never past the cap', () => {
    let s = 0;
    for (let t = 0; t < 60_000; t += 16) s = shownProgress(s, 0, t, false);
    expect(s).toBeGreaterThan(0.5);
    expect(s).toBeLessThanOrEqual(CAP);
  });
  it('follows the reported share and never walks back', () => {
    let s = shownProgress(0, 0.9, 100, false);
    for (let i = 0; i < 200; i++) s = shownProgress(s, 0.9, 100, false);
    expect(s).toBeCloseTo(0.9, 2);
    expect(shownProgress(s, 0.1, 100, false)).toBe(s);
    expect(shownProgress(0, 5, 0, false)).toBeLessThanOrEqual(CAP);
  });
  it('reaches the end only once done', () => {
    let s = 0.5;
    let frames = 0;
    while (s < 1 && frames < 1000) { s = shownProgress(s, 0.5, 1000, true); frames++; }
    expect(s).toBe(1);
    expect(frames).toBeLessThan(60);
  });
});

describe('art.json', () => {
  const good = { name: 'Rumi', credit: 'Rumi by Eslezer', faces: 'left', poses: Object.fromEntries(['walk', 'wave', 'happy'].map(k => [k, { file: `${k}.webp`, still: `${k}-still.webp` }])) };
  it('reads what setup-art.py writes', () => {
    const a = readArtJson(good)!;
    expect(a.kind).toBe('rumi');
    expect(a.faces).toBe('left');
    expect(a.credit).toBe('Rumi by Eslezer');
    expect(a.poses.walk).toEqual({ frames: ['art/walk.webp'], fps: 0, still: 'art/walk-still.webp' });
  });
  it('takes only plain file names in art/', () => {
    for (const bad of ['../x.webp', 'https://x/y.webp', 'walk.png', 'a/b.webp', '']) {
      expect(readArtJson({ ...good, poses: { ...good.poses, walk: { file: bad, still: 'w.webp' } } })).toBeNull();
    }
    expect(readArtJson({ ...good, poses: { walk: good.poses.walk } })).toBeNull();
    expect(readArtJson(null)).toBeNull();
    expect(readArtJson({ ...good, credit: 'x'.repeat(81) })!.credit).toBeNull();
  });
});
